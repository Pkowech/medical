// src/modules/learning/services/learning.service.ts
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import {
  EnrollmentStatus,
  ProgressStatus,
  PrerequisiteType,
} from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LearningRecommendation } from '#common/dto/learning.dto';
import { PrerequisiteCheck } from '#common/dto/prerequisites.dto';
import {
  UserLearningStatus,
  UserCourseProgress,
  UserLearningPathProgress,
  ValidatedCourse,
  ValidatedLearningPath,
  ProgressResponse,
  ProgressUpdateData,
  ProgressUpdateDto,
} from '#common/dto/progress.dto';
import { ProgressService } from './progress.service';
import { LearningPathProgressService } from './learning-path-progress.service';
import { getErrorMessage, getErrorStack } from '#common/utils/error.utils';
import { LearningAnalyticsService } from '../../../ai-analytics/services/learning-analytics.service';
import { StudyAnalyticsService } from '../../../ai-analytics/services/study-analytics.service';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';
import { LearningPathIntegrationService } from './learning-path-integration.service';
import { PrerequisiteType as PrerequisiteRequirementType } from '#common/dto/prerequisites.dto';

@Injectable()
export class LearningService {
  protected readonly logger = new Logger(LearningService.name);

  constructor(
    protected readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly progressService: ProgressService,
    private readonly learningPathProgressService: LearningPathProgressService,
    private readonly learningAnalyticsService: LearningAnalyticsService,
    private readonly studyAnalyticsService: StudyAnalyticsService,
    private readonly learningPathIntegrationService: LearningPathIntegrationService,
  ) {}

  async enrollInCourse(userId: string, courseId: string): Promise<void> {
    try {
      await this.validateCourseAvailability(courseId);

      const prerequisiteCheck = await this.checkPrerequisites(
        userId,
        courseId,
        'COURSE',
      );
      if (!prerequisiteCheck.satisfied) {
        throw new BadRequestException(
          `Prerequisites not satisfied. Missing: ${prerequisiteCheck.missingPrerequisites
            ?.map((p) => p.title)
            .join(', ')}`,
        );
      }

      await this.prisma.$transaction(async (transaction) => {
        const existingEnrollment =
          await transaction.courseEnrollment.findUnique({
            where: { userId_courseId: { userId, courseId } },
          });
        if (
          existingEnrollment &&
          existingEnrollment.status !== EnrollmentStatus.active
        ) {
          throw new BadRequestException(
            'A completed or withdrawn course enrollment cannot be reactivated.',
          );
        }
        if (
          existingEnrollment?.status === EnrollmentStatus.active
        ) {
          return;
        }
        await transaction.courseEnrollment.upsert({
          where: { userId_courseId: { userId, courseId } },
          create: {
            userId,
            courseId,
            status: EnrollmentStatus.active,
            progressPercentage: 0,
          },
          update: { status: EnrollmentStatus.active },
        });

        const existingProgress = await transaction.progress.findFirst({
          where: { userId, courseId, topicId: null, materialId: null },
        });
        if (existingProgress) {
          this.logger.warn(
            `User ${userId} already enrolled in course ${courseId}`,
          );
          return;
        }

        const enrolledAt = new Date();
        await transaction.progress.create({
          data: {
            userId,
            courseId,
            progressPercentage: 0,
            timeSpent: 0,
            status: ProgressStatus.notStarted,
            lastAccessedAt: enrolledAt,
          },
        });
        await writeApplicationOutboxEvent(transaction, {
          eventType: 'course.enrolled',
          aggregateId: courseId,
          dedupeKey: `course-enrolled:${userId}:${courseId}`,
          payload: {
            userId,
            courseId,
            enrollmentData: { timestamp: enrolledAt.toISOString() },
          },
        });
      });

      this.logger.log(
        `User ${userId} successfully enrolled in course ${courseId}`,
      );
    } catch (error) {
      this.logger.error(
        `Error enrolling user ${userId} in course ${courseId}`,
        {
          error: getErrorMessage(error),
          stack: getErrorStack(error),
        },
      );
      throw error;
    }
  }

  async enrollInLearningPath(userId: string, pathId: string): Promise<void> {
    try {
      await this.validateLearningPathAvailability(pathId);

      const prerequisiteCheck = await this.checkPrerequisites(
        userId,
        pathId,
        'LEARNING_PATH',
      );
      if (!prerequisiteCheck.satisfied) {
        throw new BadRequestException(
          `Prerequisites not satisfied. Missing: ${prerequisiteCheck.missingPrerequisites
            ?.map((p) => p.title)
            .join(', ')}`,
        );
      }

      await this.learningPathProgressService.startLearningPath(userId, {
        learningPathId: pathId,
      });

      this.logger.log(
        `User ${userId} successfully enrolled in learning path ${pathId}`,
      );
    } catch (error) {
      this.logger.error(
        `Error enrolling user ${userId} in learning path ${pathId}`,
        {
          error: getErrorMessage(error),
          stack: getErrorStack(error),
        },
      );
      throw error;
    }
  }

  async updateProgress(
    userId: string,
    data: ProgressUpdateData,
  ): Promise<ProgressResponse> {
    const { courseId, learningPathId, progressData } = data;
    const progress = progressData?.percentage ?? 0;

    if (progress < 0 || progress > 100) {
      throw new BadRequestException('Progress must be between 0 and 100');
    }

    try {
      let result: ProgressResponse | undefined;

      if (courseId) {
        if (
          (!data.topicId && !data.materialId) ||
          !data.idempotencyKey ||
          data.expectedRevision === undefined ||
          data.clientTimestamp === undefined
        ) {
          throw new BadRequestException(
            'Content progress updates require a topic or material, idempotency key, expected revision, and client timestamp.',
          );
        }

        const progressUpdateDto: ProgressUpdateDto = {
          courseId,
          unitId: data.unitId,
          materialId: data.materialId,
          topicId: data.topicId,
          status: data.status,
          progressPercentage: progress,
          timeSpent: progressData.timeSpent || 0,
          clientTimestamp: data.clientTimestamp,
          idempotencyKey: data.idempotencyKey,
          expectedRevision: data.expectedRevision,
        };

        const courseProgress =
          await this.progressService.updateUnitMaterialTopicProgress(
            userId,
            progressUpdateDto,
          );

        if (courseProgress) {
          result = {
            type: 'course',
            currentValue: courseProgress.progressPercentage,
            targetValue: 100,
            percentageComplete: courseProgress.progressPercentage,
            data: courseProgress,
          };
        }
      } else if (learningPathId) {
        result = await this.updateLearningPathProgress(
          userId,
          learningPathId,
          data,
        );
      } else {
        throw new BadRequestException(
          'Either courseId or learningPathId must be provided',
        );
      }

      return result!;
    } catch (error) {
      this.logger.error(`Error updating progress for user ${userId}`, {
        error: getErrorMessage(error),
        courseId,
        learningPathId,
        stack: getErrorStack(error),
      });
      throw error;
    }
  }

  async getUserLearningStatus(userId: string): Promise<UserLearningStatus> {
    try {
      const [courseProgress, pathProgress] = await Promise.all([
        this.getCourseProgressForUser(userId),
        this.getLearningPathProgressForUser(userId),
      ]);

      return {
        userId,
        courses: courseProgress,
        learningPaths: pathProgress,
        lastUpdated: new Date().toISOString(),
      };
    } catch (error) {
      this.logger.error(`Error getting learning status for user ${userId}`, {
        error: getErrorMessage(error),
        stack: getErrorStack(error),
      });
      throw error;
    }
  }

  async getRecommendedNextSteps(
    userId: string,
    limit: number = 5,
  ): Promise<LearningRecommendation[]> {
    try {
      const status = await this.getUserLearningStatus(userId);
      const recommendations: LearningRecommendation[] = [];

      const inProgressCourses = status.courses
        .filter(
          (course) =>
            course.status === ProgressStatus.inProgress &&
            course.progress < 100,
        )
        .map((course: UserCourseProgress): LearningRecommendation => ({
          type: 'course',
          id: course.courseId,
          title: course.title || '',
          action: 'Continue course',
          progress: course.progress,
          priority: this.calculateCoursePriority(course),
          reason: `${Math.round(100 - course.progress)}% remaining`,
        }));

      recommendations.push(...inProgressCourses);

      const inProgressPaths = status.learningPaths
        .filter(
          (path) =>
            path.status === ProgressStatus.inProgress && path.progress < 100,
        )
        .map((path: UserLearningPathProgress): LearningRecommendation => ({
          type: 'learningPath' as const,
          id: path.pathId,
          title: path.title || '',
          action: 'Continue learning path',
          progress: path.progress,
          priority: this.calculatePathPriority(path),
          reason: `${Math.round(100 - path.progress)}% remaining`,
        }));

      recommendations.push(...inProgressPaths);

      return recommendations
        .sort((a, b) => (b.priority || 0) - (a.priority || 0))
        .slice(0, limit);
    } catch (error) {
      this.logger.error(
        `Error getting recommended next steps for user ${userId}`,
        {
          error: getErrorMessage(error),
          stack: getErrorStack(error),
        },
      );
      throw error;
    }
  }

  private async validateCourseAvailability(
    courseId: string,
  ): Promise<ValidatedCourse> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        name: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!course) {
      throw new NotFoundException('Course not found');
    }

    if (course.status !== 'published') {
      throw new BadRequestException('Course is not available for enrollment');
    }

    return course;
  }

  private async validateLearningPathAvailability(
    pathId: string,
  ): Promise<ValidatedLearningPath> {
    const path = await this.prisma.learningPath.findUnique({
      where: { id: pathId },
      select: {
        id: true,
        title: true,
        difficulty: true,
        estimatedHours: true,
        estimatedDurationWeeks: true,
      },
    });

    if (!path) {
      throw new NotFoundException('Learning path not found');
    }

    return path;
  }

  private async updateLearningPathProgress(
    userId: string,
    learningPathId: string,
    data: ProgressUpdateData,
  ): Promise<ProgressResponse> {
    const moduleId = data.moduleId;
    if (!moduleId) {
      throw new BadRequestException(
        'moduleId is required when updating learning-path progress; path progress is derived from its modules',
      );
    }
    if (!data.idempotencyKey || data.clientTimestamp === undefined) {
      throw new BadRequestException(
        'Learning-path progress updates require an idempotency key and client timestamp.',
      );
    }

    const pathProgress = await this.learningPathProgressService.updateProgress(
      userId,
      learningPathId,
      {
        moduleId,
        phaseId: data.phaseId,
        moduleStatus:
          data.completed || data.progressData.percentage === 100
            ? 'completed'
            : 'inProgress',
        progressPercentage: data.progressData.percentage,
        timeSpentMinutes:
          data.progressData.timeSpentMinutes ?? data.progressData.timeSpent,
        score: data.progressData.score,
        idempotencyKey: data.idempotencyKey,
        clientTimestamp: data.clientTimestamp,
        expectedRevision: data.expectedRevision,
      },
    );

    return {
      type: 'learningPath',
      currentValue: pathProgress.overallProgressPercentage,
      targetValue: 100,
      percentageComplete: pathProgress.overallProgressPercentage,
      data: pathProgress,
    };
  }

  private async getCourseProgressForUser(
    userId: string,
  ): Promise<UserCourseProgress[]> {
    const courseProgress = await this.prisma.progress.findMany({
      where: {
        userId,
        courseId: { not: null },
        materialId: null,
        topicId: null,
      },
      include: {
        course: {
          select: {
            name: true,
            description: true,
            difficulty: true,
          },
        },
      },
      orderBy: { lastAccessedAt: 'desc' },
    });

    return courseProgress.map((p: any) => ({
      courseId: p.courseId!,
      title: p.course?.name || undefined,
      description: p.course?.description,
      difficulty: p.course?.difficulty || undefined,
      progress: p.progressPercentage,
      status: p.status,
      timeSpent: p.timeSpent,
      completedAt: p.completedAt,
      lastAccessedAt: p.lastAccessedAt,
    }));
  }

  private async getLearningPathProgressForUser(
    userId: string,
  ): Promise<UserLearningPathProgress[]> {
    const pathProgress = await this.prisma.learningPathProgress.findMany({
      where: { userId },
      include: {
        learningPath: {
          select: {
            title: true,
            description: true,
            difficulty: true,
            estimatedDurationWeeks: true,
          },
        },
      },
      orderBy: { lastAccessedAt: 'desc' },
    });

    return pathProgress.map((p) => ({
      pathId: p.learningPathId,
      title: p.learningPath?.title || undefined,
      description: p.learningPath?.description,
      difficulty: p.learningPath?.difficulty || undefined,
      progress: p.overallProgressPercentage,
      status: p.status,
      timeSpent: p.totalTimeSpentMinutes,
      completedAt: p.completedAt,
      lastAccessedAt: p.lastAccessedAt,
      estimatedDuration: p.learningPath?.estimatedDurationWeeks,
      streakDays: p.streakDays,
      milestonesAchieved: p.milestonesAchieved,
    }));
  }

  private calculateCoursePriority(course: UserCourseProgress): number {
    let priority = 50;

    priority += course.progress * 0.3;

    const daysSinceAccess = Math.floor(
      (Date.now() - new Date(course.lastAccessedAt).getTime()) /
        (1000 * 60 * 60 * 24),
    );
    priority += Math.max(0, 10 - daysSinceAccess);

    return Math.round(priority);
  }

  private calculatePathPriority(path: UserLearningPathProgress): number {
    let priority = 60;

    priority += path.progress * 0.4;
    priority += Math.min(path.streakDays || 0, 20);

    const daysSinceAccess = path.lastAccessedAt
      ? Math.floor(
          (Date.now() - new Date(path.lastAccessedAt).getTime()) /
            (1000 * 60 * 60 * 24),
        )
      : 0;
    priority += Math.max(0, 15 - daysSinceAccess);

    return Math.round(priority);
  }

  protected async checkPrerequisites(
    _userId: string,
    itemId: string,
    type: 'COURSE' | 'LEARNING_PATH',
  ): Promise<PrerequisiteCheck> {
    try {
      if (type === 'COURSE') {
        const course = await this.prisma.course.findUnique({
          where: { id: itemId },
          include: {
            prerequisites: {
              include: {
                prerequisite: {
                  select: { id: true, title: true },
                },
              },
            },
          },
        });
        const required =
          course?.prerequisites.filter(
            (prerequisite) => prerequisite.type === PrerequisiteType.required,
          ) ?? [];
        if (required.length === 0) {
          return {
            satisfied: true,
            missingPrerequisites: [],
            completedPrerequisites: [],
          };
        }
        const enrollments =
          await this.prisma.courseEnrollment.findMany({
            where: {
              userId: _userId,
              courseId: {
                in: required.map(
                  (prerequisite) => prerequisite.prerequisite.id,
                ),
              },
              status: EnrollmentStatus.completed,
            },
            select: { courseId: true },
          });
        const completedIds = new Set(
          enrollments.map((enrollment) => enrollment.courseId),
        );
        const missing = required
          .filter(
            (prerequisite) =>
              !completedIds.has(prerequisite.prerequisite.id),
          )
          .map((prerequisite) => prerequisite.prerequisite);
        return {
          satisfied: missing.length === 0,
          missingPrerequisites: missing.map((item) => ({
            id: item.id,
            title: item.title ?? '',
            type: PrerequisiteRequirementType.required,
            required: true,
          })),
          completedPrerequisites: required
            .filter((prerequisite) =>
              completedIds.has(prerequisite.prerequisite.id),
            )
            .map((prerequisite) => ({
              id: prerequisite.prerequisite.id,
              title: prerequisite.prerequisite.title ?? '',
              type: PrerequisiteRequirementType.required,
              required: true,
            })),
        };
      }
      const result: PrerequisiteCheck = {
        satisfied: true,
        missingPrerequisites: [],
        completedPrerequisites: [],
      };
      return result;
    } catch (error) {
      this.logger.error(`Error checking prerequisites for ${type} ${itemId}`, {
        error: getErrorMessage(error),
        stack: getErrorStack(error),
      });
      throw error;
    }
  }

  /**
   * Get user's learning analytics including study patterns, engagement metrics
   * Delegates to learning-analytics service for gRPC-based insights
   */
  async getLearningAnalytics(userId: string) {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    const [engagement, studyPatterns] = await Promise.all([
      this.learningAnalyticsService.getUserEngagement(userId),
      this.learningAnalyticsService.analyzeStudyPatterns(userId),
    ]);

    return {
      userId,
      engagement,
      studyPatterns,
      generatedAt: new Date(),
    };
  }

  /**
   * Get predictions for user success in courses/paths
   * Uses learning-analytics service for ML-based predictions
   */
  async getPredictions(userId: string) {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    const attempts = await this.prisma.quizAttempt.findMany({
      where: { userId, completedAt: { not: null } },
      select: { score: true, percentage: true },
      orderBy: { completedAt: 'desc' },
      take: 10,
    });
    const scores = attempts.map((attempt) =>
      Math.max(
        0,
        Math.min(
          1,
          (attempt.percentage > 0 ? attempt.percentage : attempt.score) / 100,
        ),
      ),
    );
    const probability =
      scores.length > 0
        ? scores.reduce((sum, score) => sum + score, 0) / scores.length
        : null;

    return {
      userId,
      prediction:
        probability === null
          ? null
          : {
              probability,
              predictedSuccessRate: probability,
              sampleSize: scores.length,
              method: 'mean_of_recent_completed_quiz_scores',
              factors: [
                `Based on ${scores.length} completed quiz attempt${scores.length === 1 ? '' : 's'}`,
              ],
            },
      generatedAt: new Date(),
    };
  }

  async getBktPredictions(userId: string) {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }
    return this.learningAnalyticsService.getBktPredictions(userId);
  }

  /**
   * Get study focus recommendations
   * Delegates to study-analytics service for material-specific insights
   */
  async getStudyFocusRecommendations(userId: string) {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    try {
      const focusRecs =
        await this.studyAnalyticsService.getFocusRecommendations(userId);
      const dueCards = await this.studyAnalyticsService.getDueCards(userId);

      return {
        userId,
        focusRecommendations: focusRecs,
        dueReviewCards: dueCards,
        generatedAt: new Date(),
      };
    } catch (error) {
      this.logger.warn(`Error getting study focus for user ${userId}:`, error);
      return {
        userId,
        focusRecommendations: [],
        dueReviewCards: [],
        generatedAt: new Date(),
      };
    }
  }
}
