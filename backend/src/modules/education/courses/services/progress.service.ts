import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  Prisma,
  Progress,
  UserActivity,
  ProgressStatus,
  UserActivityType,
  EnrollmentStatus,
  CourseStatus,
  MemberStatus,
  RoleName,
  StudyGroupStatus,
} from '@prisma/client';
import { handleServiceError, getErrorMessage } from '#common/utils/error.utils';
import { cacheKeys } from '#common/constants/cache-keys';
import { ProgressUpdateDto } from '#common/dto/progress.dto';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { RedisService } from '#infrastructure/redis/redis.service';
import { AiAnalyticsService } from '#modules/ai-analytics/services/ai-analytics.service';
import { CourseAnalyticsService } from '#modules/ai-analytics/services/course-analytics.service';
import { LearningAnalyticsService } from '#modules/ai-analytics/services/learning-analytics.service';
import { calculateLearningStreaks } from '../utils/learning-streak';
import { getReadinessSignal } from '../types/mastery.types';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';
import {
  UserProgressDetails,
  OverallProgress,
  CourseProgress,
  UserStats,
} from '#common/dto';
import type { UserEnrollment } from '#common/dto/progress.dto';

function getProgressStatus(percentage: number): ProgressStatus {
  const roundedPercentage = Math.round(percentage);
  if (roundedPercentage >= 100) return ProgressStatus.completed;
  if (roundedPercentage <= 0) return ProgressStatus.notStarted;
  return ProgressStatus.inProgress;
}

type CourseProgressUnitRow = {
  id: string;
  courseId?: string;
  topics: Array<{ id: string; isMandatory: boolean }>;
};

type CourseProgressStateRow = {
  courseId?: string | null;
  topicId?: string | null;
  unitId?: string | null;
  materialId?: string | null;
  progressPercentage: number;
  isCompleted: boolean;
  status: ProgressStatus;
};

type CourseProgressMaterialRow = {
  id: string;
  unitId: string | null;
};

type CourseProgressSummary = {
  percentage: number;
  completedUnits: number;
  totalUnits: number;
  completedTopics: number;
  totalTopics: number;
};

type ActivityContext = {
  courseId?: string;
  unitId?: string;
  topicId?: string;
  materialId?: string;
};

type AttributedUserActivity = UserActivity & ActivityContext;

type CourseActivityResult = {
  activities: AttributedUserActivity[];
  isPartial: boolean;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const recordString = (
  value: Record<string, unknown> | null,
  key: string,
): string | undefined =>
  typeof value?.[key] === 'string' ? value[key] : undefined;

const uniqueContextValue = (
  candidates: Array<Record<string, unknown>>,
  key: keyof ActivityContext,
): string | undefined => {
  const values = new Set(
    candidates
      .map((candidate) => candidate[key])
      .filter((value): value is string => typeof value === 'string'),
  );
  return values.size === 1 ? values.values().next().value : undefined;
};

function calculateCourseProgressFromRows(
  units: CourseProgressUnitRow[],
  topicProgressRows: CourseProgressStateRow[],
  unitProgressRows: CourseProgressStateRow[],
  materials: CourseProgressMaterialRow[],
  materialProgressRows: CourseProgressStateRow[],
): CourseProgressSummary {
  const topicProgressById = new Map<string, number>();
  for (const progress of topicProgressRows) {
    if (!progress.topicId) continue;
    const percentage =
      progress.status === ProgressStatus.completed ||
      progress.isCompleted ||
      progress.progressPercentage >= 100
        ? 100
        : Math.min(100, Math.max(0, progress.progressPercentage));
    topicProgressById.set(
      progress.topicId,
      Math.max(topicProgressById.get(progress.topicId) ?? 0, percentage),
    );
  }

  const unitProgressById = new Map<
    string,
    { percentage: number; completed: boolean }
  >();
  for (const progress of unitProgressRows) {
    if (!progress.unitId) continue;
    const previous = unitProgressById.get(progress.unitId);
    unitProgressById.set(progress.unitId, {
      percentage: Math.max(
        previous?.percentage ?? 0,
        Math.min(100, Math.max(0, progress.progressPercentage)),
      ),
      completed:
        previous?.completed === true ||
        progress.isCompleted ||
        progress.status === ProgressStatus.completed,
    });
  }

  const completedMaterialIds = new Set(
    materialProgressRows
      .filter(
        progress =>
          progress.isCompleted ||
          progress.status === ProgressStatus.completed ||
          progress.progressPercentage >= 100,
      )
      .map(progress => progress.materialId)
      .filter((materialId): materialId is string => Boolean(materialId)),
  );

  let totalUnitPercentage = 0;
  let completedUnits = 0;
  let totalTopics = 0;
  let completedTopics = 0;
  for (const unit of units) {
    const unitProgress = unitProgressById.get(unit.id);
    const mandatoryTopics = unit.topics.filter(topic => topic.isMandatory);
    const topicsToAggregate =
      mandatoryTopics.length > 0 ? mandatoryTopics : unit.topics;
    totalTopics += unit.topics.length;
    completedTopics += unit.topics.filter(
      topic => (topicProgressById.get(topic.id) ?? 0) >= 100,
    ).length;
    const topicPercentages = topicsToAggregate.map(
      topic => topicProgressById.get(topic.id) ?? 0,
    );
    const topicPercentage = topicPercentages.length
      ? topicPercentages.reduce((sum, percentage) => sum + percentage, 0) /
        topicPercentages.length
      : 0;
    const unitMaterials = materials.filter(material => material.unitId === unit.id);
    const completedMaterials = unitMaterials.filter(material =>
      completedMaterialIds.has(material.id),
    ).length;
    const materialPercentage = unitMaterials.length
      ? (completedMaterials / unitMaterials.length) * 100
      : 0;
    const isCompleted = topicPercentages.length
      ? topicPercentages.every(value => value === 100)
      : unitMaterials.length
        ? completedMaterials === unitMaterials.length
        : Boolean(unitProgress?.completed);
    const unitPercentage = topicPercentages.length
      ? topicPercentage
      : unitMaterials.length
        ? materialPercentage
        : isCompleted
          ? 100
          : (unitProgress?.percentage ?? 0);

    totalUnitPercentage += unitPercentage;
    if (isCompleted) completedUnits += 1;
  }

  return {
    percentage: units.length
      ? Math.round(totalUnitPercentage / units.length)
      : 0,
    completedUnits,
    totalUnits: units.length,
    completedTopics,
    totalTopics,
  };
}

@Injectable()
export class ProgressService {
  private readonly logger = new Logger(ProgressService.name);
  private readonly CACHE_TTL = 3600; // seconds

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly events: EventEmitter2,
    private readonly aiAnalyticsService: AiAnalyticsService,
    private readonly courseAnalyticsService: CourseAnalyticsService,
    private readonly learningAnalyticsService: LearningAnalyticsService,
  ) {}

  private async clearCache(userId: string, courseId?: string): Promise<void> {
    try {
      const keys = [cacheKeys.progressByUser(userId)];
      if (courseId) {
        keys.push(cacheKeys.progressByUserCourse(userId, courseId));
      }
      keys.push(cacheKeys.progressOverall(userId));
      await Promise.all(keys.map((k) => this.redisService.del(k)));
    } catch (error: any) {
      this.logger.error('Error clearing cache:', {
        userId,
        courseId,
        error: getErrorMessage(error),
      });
    }
  }

  private async getLatestCourseAccess(
    userId: string,
    courseIds: string[],
  ): Promise<{ timestamps: Map<string, Date>; available: boolean }> {
    if (courseIds.length === 0) {
      return { timestamps: new Map(), available: true };
    }

    try {
      const progressRows = await this.prisma.progress.findMany({
        where: {
          userId,
          courseId: { in: courseIds },
        },
        select: { courseId: true, lastAccessedAt: true },
        orderBy: { lastAccessedAt: 'desc' },
      });
      const timestamps = new Map<string, Date>();
      for (const row of progressRows) {
        if (
          row.courseId &&
          row.lastAccessedAt instanceof Date &&
          Number.isFinite(row.lastAccessedAt.getTime()) &&
          !timestamps.has(row.courseId)
        ) {
          timestamps.set(row.courseId, row.lastAccessedAt);
        }
      }
      return { timestamps, available: true };
    } catch (error) {
      this.logger.warn('Course access timestamps are unavailable', {
        error: getErrorMessage(error),
      });
      return { timestamps: new Map(), available: false };
    }
  }

  private getOccurrenceTime(clientTimestamp?: number | bigint): Date {
    if (clientTimestamp === undefined) return new Date();

    const milliseconds = Number(clientTimestamp);
    const occurredAt = new Date(milliseconds);
    if (
      !Number.isSafeInteger(milliseconds) ||
      Number.isNaN(occurredAt.getTime())
    ) {
      throw new BadRequestException(
        'Client timestamp must be valid milliseconds.',
      );
    }
    if (milliseconds > Date.now() + 5 * 60 * 1000) {
      throw new BadRequestException(
        'Client timestamp cannot be more than five minutes in the future.',
      );
    }
    return occurredAt;
  }

  async invalidateUserProgressCache(userId: string): Promise<void> {
    await this.clearCache(userId);
  }

  private async authorizeMaterialProgress(
    userId: string,
    materialId: string,
    associations: { courseId?: string; unitId?: string; topicId?: string },
  ): Promise<void> {
    const material = await this.prisma.material.findUnique({
      where: { id: materialId },
      select: {
        id: true,
        userId: true,
        courseId: true,
        unitId: true,
        topicId: true,
        metadata: true,
        unit: { select: { courseId: true } },
      },
    });
    if (!material) {
      throw new NotFoundException(`Material with ID ${materialId} not found`);
    }

    const materialCourseId =
      material.courseId ?? material.unit?.courseId ?? undefined;
    if (
      (associations.courseId && associations.courseId !== materialCourseId) ||
      (associations.unitId && associations.unitId !== material.unitId) ||
      (associations.topicId && associations.topicId !== material.topicId)
    ) {
      throw new ForbiddenException(
        'Progress associations do not match the selected material.',
      );
    }

    if (material.userId === userId) return;

    const directShare = await this.prisma.materialShare.findUnique({
      where: { materialId_userId: { materialId, userId } },
      select: { id: true },
    });
    if (directShare) return;

    const metadata =
      material.metadata &&
      typeof material.metadata === 'object' &&
      !Array.isArray(material.metadata)
        ? (material.metadata as Record<string, unknown>)
        : {};
    if (metadata.shareWithCourse === false || !materialCourseId) {
      throw new ForbiddenException(
        'This material has not been shared with you.',
      );
    }

    const [course, instructorAssignment, enrollment, groupMemberships, roles] =
      await Promise.all([
        this.prisma.course.findUnique({
          where: { id: materialCourseId },
          select: { createdById: true },
        }),
        this.prisma.courseInstructor.findUnique({
          where: {
            courseId_userId: { courseId: materialCourseId, userId },
          },
          select: { id: true },
        }),
        this.prisma.courseEnrollment.findUnique({
          where: {
            userId_courseId: { userId, courseId: materialCourseId },
          },
          select: { status: true },
        }),
        this.prisma.studyGroupMember.findMany({
          where: {
            userId,
            status: MemberStatus.active,
            studyGroup: { is: { status: StudyGroupStatus.active } },
          },
          select: { studyGroup: { select: { metadata: true } } },
        }),
        this.prisma.userRole.findMany({
          where: { userId },
          select: { role: { select: { name: true } } },
        }),
      ]);

    const isAdmin = roles.some(({ role }) => role.name === RoleName.admin);
    const isInstructor =
      course?.createdById === userId || Boolean(instructorAssignment);
    const isEnrolled =
      enrollment?.status === EnrollmentStatus.active ||
      enrollment?.status === EnrollmentStatus.completed;
    const isCourseGroupMember = groupMemberships.some(({ studyGroup }) => {
      const groupMetadata = studyGroup.metadata;
      return (
        groupMetadata !== null &&
        typeof groupMetadata === 'object' &&
        !Array.isArray(groupMetadata) &&
        (groupMetadata as Record<string, unknown>).courseId === materialCourseId
      );
    });

    if (!isAdmin && !isInstructor && !(isEnrolled || isCourseGroupMember)) {
      throw new ForbiddenException(
        'Enroll in this course to access its materials.',
      );
    }
  }

  async updateUnitMaterialTopicProgress(
    userId: string,
    updateDto: ProgressUpdateDto,
  ): Promise<any> {
    try {
      const {
        courseId,
        unitId,
        materialId,
        topicId,
        status,
        progressPercentage,
        timeSpent,
        clientTimestamp,
        idempotencyKey,
        expectedRevision,
      } = updateDto;
      const progressValue = Number.isFinite(progressPercentage)
        ? Math.max(0, Math.min(100, Math.floor(progressPercentage ?? 0)))
        : 0;
      const timeSpentDelta = Number.isFinite(timeSpent)
        ? Math.max(0, Math.min(1440, Math.floor(timeSpent ?? 0)))
        : 0;
      const occurredAt = this.getOccurrenceTime(clientTimestamp);

      if (
        typeof idempotencyKey !== 'string' ||
        idempotencyKey.trim().length === 0 ||
        idempotencyKey.length > 200
      ) {
        throw new BadRequestException(
          'An idempotency key of at most 200 characters is required for content progress updates.',
        );
      }

      if (materialId) {
        await this.authorizeMaterialProgress(userId, materialId, {
          courseId,
          unitId,
          topicId,
        });
      } else if (courseId) {
        const enrollment = await this.prisma.courseEnrollment.findUnique({
          where: { userId_courseId: { userId, courseId } },
        });

        if (
          !enrollment ||
          (enrollment.status !== EnrollmentStatus.active &&
            enrollment.status !== EnrollmentStatus.completed)
        ) {
          throw new ForbiddenException(
            'An active course enrollment is required to update progress.',
          );
        }
      }

      if (topicId) {
        const topic = await this.prisma.topic.findUnique({
          where: { id: topicId },
          select: {
            unitId: true,
            unit: { select: { courseId: true } },
          },
        });
        if (!topic) {
          throw new NotFoundException(`Topic with ID ${topicId} not found`);
        }
        if (
          (unitId && topic.unitId !== unitId) ||
          (courseId && topic.unit?.courseId !== courseId)
        ) {
          throw new ForbiddenException(
            'Progress associations do not match the selected topic.',
          );
        }
      } else if (unitId && courseId && !materialId) {
        const unit = await this.prisma.unit.findUnique({
          where: { id: unitId },
          select: { courseId: true },
        });
        if (!unit) {
          throw new NotFoundException(`Unit with ID ${unitId} not found`);
        }
        if (unit.courseId !== courseId) {
          throw new ForbiddenException(
            'Progress associations do not match the selected unit.',
          );
        }
      }

      let updatedCourseProgress: any = null;
      let duplicateRequest = false;
      const sourceKey = `progress-sync:${userId}:${idempotencyKey}`;
      const sourceFingerprint = JSON.stringify({
        courseId: courseId ?? null,
        unitId: unitId ?? null,
        materialId: materialId ?? null,
        topicId: topicId ?? null,
        status: status ?? null,
        progressPercentage: progressValue,
        timeSpentMinutes: timeSpentDelta,
        expectedRevision: expectedRevision ?? null,
        occurredAt: occurredAt.toISOString(),
      });

      await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const activity = await tx.userActivity.createMany({
          data: [
            {
              userId,
              sourceKey,
              type: UserActivityType.LEARNING,
              description: 'Synced learning progress',
              details: {
                sourceType: 'progress_sync',
                sourceId: idempotencyKey,
                courseId,
                unitId,
                materialId,
                topicId,
                timeSpentMinutes: timeSpentDelta,
                occurredAt: occurredAt.toISOString(),
                sourceFingerprint,
              },
              createdAt: occurredAt,
            },
          ],
          skipDuplicates: true,
        });
        if (activity.count === 0) {
          const previousActivity = await tx.userActivity.findUnique({
            where: { sourceKey },
            select: { details: true },
          });
          const previousDetails = previousActivity?.details;
          if (
            !previousDetails ||
            typeof previousDetails !== 'object' ||
            !('sourceFingerprint' in previousDetails) ||
            previousDetails.sourceFingerprint !== sourceFingerprint
          ) {
            throw new ConflictException(
              'The idempotency key was already used for a different progress update.',
            );
          }
          duplicateRequest = true;
          return;
        }

        const canonicalProgressWhere = {
          userId,
          materialId: materialId ?? null,
          topicId: topicId ?? null,
          unitId: unitId ?? null,
          courseId: courseId ?? null,
        };
        const existingProgress =
          topicId || materialId
            ? await tx.progress.findFirst({ where: canonicalProgressWhere })
            : null;
        const currentRevision = existingProgress?.revision ?? 0;
        if (
          expectedRevision !== undefined &&
          expectedRevision !== currentRevision
        ) {
          throw new ConflictException({
            message:
              'Progress changed on another device. Refresh before retrying.',
            expectedRevision,
            currentRevision,
          });
        }
        if (
          topicId &&
          status !== ProgressStatus.notStarted &&
          (status === ProgressStatus.completed || progressValue >= 100)
        ) {
          const quizScores = existingProgress?.quizScores;
          const masteryUnlocked =
            quizScores !== null &&
            typeof quizScores === 'object' &&
            !Array.isArray(quizScores) &&
            quizScores.masteryUnlocked === true;
          if (!masteryUnlocked) {
            throw new ForbiddenException(
              'A topic can only be completed by passing its assessment.',
            );
          }
        }
        const nextRevision = currentRevision + 1;
        if (nextRevision > 2_147_483_647) {
          throw new ConflictException(
            'Progress revision limit reached. Contact support.',
          );
        }

        // Unit progress - NOT PERSISTED ANYMORE.
        // We will return a mock or derived value if needed, but the plan is to remove the table.

        // Topic/Material progress - THE SSOT
        // Only create if we have at least topic or material, and validate they exist
        if (topicId || materialId) {
          const now = new Date();
          const currentTimestamp = BigInt(occurredAt.getTime());

          // Validate that referenced entities exist
          const validationPromises = [];
          if (topicId) {
            validationPromises.push(
              tx.topic
                .findUnique({ where: { id: topicId } })
                .then((t) => ({ topic: t })),
            );
          }
          if (materialId) {
            validationPromises.push(
              tx.material
                .findUnique({ where: { id: materialId } })
                .then((m) => ({ material: m })),
            );
          }
          if (unitId) {
            validationPromises.push(
              tx.unit
                .findUnique({ where: { id: unitId } })
                .then((u) => ({ unit: u })),
            );
          }
          if (courseId) {
            validationPromises.push(
              tx.course
                .findUnique({ where: { id: courseId } })
                .then((c) => ({ course: c })),
            );
          }

          const validationResults = await Promise.all(validationPromises);

          // Check if all required entities exist
          const hasErrors = validationResults.some((result) => {
            const key = Object.keys(result)[0];
            const entity = result[key as keyof typeof result];
            return entity === null;
          });

          if (hasErrors) {
            throw new NotFoundException(
              'Progress references a missing course, unit, topic, or material.',
            );
          }

          // Use findFirst + update/create instead of upsert because upsert doesn't
          // support null values in composite unique constraint lookups
          // NOTE: `timeSpent` is intentionally NOT included in this shared object.
          // Prisma's `{ increment: N }` write operator is only valid inside
          // update()/upsert().update — passing it to create() throws a
          // PrismaClientValidationError ("Expected Int, provided Object"),
          // since create() has no existing row to increment from.
          const preserveCompletion =
            Boolean(existingProgress?.isCompleted) &&
            status !== ProgressStatus.notStarted;
          const isCompleted =
            status === ProgressStatus.completed || preserveCompletion;
          const effectiveStatus = isCompleted
            ? ProgressStatus.completed
            : (status ?? ProgressStatus.inProgress);
          const effectiveProgressPercentage = isCompleted
            ? 100
            : status === ProgressStatus.notStarted
              ? 0
              : Math.max(
                  existingProgress?.progressPercentage ?? 0,
                  progressValue,
                );
          const baseData = {
            progressPercentage: effectiveProgressPercentage,
            completionPercentage: effectiveProgressPercentage,
            isCompleted,
            lastAccessedAt: now,
            lastUpdated: currentTimestamp,
            status: effectiveStatus,
            completedAt: isCompleted
              ? (existingProgress?.completedAt ?? now)
              : null,
            revision: nextRevision,
          };

          if (existingProgress) {
            await tx.progress.update({
              where: { id: existingProgress.id },
              data: {
                ...baseData,
                timeSpent: { increment: timeSpentDelta },
              },
            });
          } else {
            await tx.progress.create({
              data: {
                ...canonicalProgressWhere,
                ...baseData,
                timeSpent: timeSpentDelta,
              },
            });
          }
        }

        // Course rollup - NOT PERSISTED IN CourseProgress ANYMORE.
        // We calculate it on-the-fly when requested.
        if (courseId) {
          const courseProgress = await this.calculateCourseProgress(
            userId,
            courseId,
            tx,
          );
          if (courseProgress) {
            updatedCourseProgress = {
              id: 'derived',
              userId,
              courseId,
              progressPercentage: Math.round(courseProgress.percentage),
              progressRevision: nextRevision,
              completedUnits: courseProgress.completedUnits,
              status: getProgressStatus(courseProgress.percentage),
              timeSpent: 0,
              lastAccessedAt: new Date(),
            };
            const progressData = {
              progressPercentage: updatedCourseProgress.progressPercentage,
              timeSpentMinutes: timeSpentDelta,
              status: updatedCourseProgress.status,
              completed:
                updatedCourseProgress.status === ProgressStatus.completed,
              timestamp: occurredAt.toISOString(),
              sourceId: idempotencyKey,
            };
            await writeApplicationOutboxEvent(tx, {
              eventType: progressData.completed
                ? 'course.completed'
                : 'course.progress.updated',
              aggregateId: `${userId}:${courseId}`,
              dedupeKey: `course-progress:sync:${userId}:${courseId}:${idempotencyKey}`,
              payload: progressData.completed
                ? { userId, courseId, completionData: progressData }
                : { userId, courseId, progressData },
            });
          }
        }

      });

      if (duplicateRequest) return updatedCourseProgress;

      await this.clearCache(userId, courseId);
      this.logger.log('Progress updated successfully', {
        userId,
        courseId,
        unitId,
        materialId,
        topicId,
      });

      // Track analytics event (fire and forget)
      this.aiAnalyticsService
        .trackEvent(
          userId,
          'progress_updated',
          {
            courseId,
            unitId,
            materialId,
            topicId,
            status,
            progressPercentage,
            timeSpent,
          },
          new Date().toISOString(),
        )
        .catch((err: any) => {
          this.logger.error('Failed to track progress event', {
            userId,
            error: getErrorMessage(err),
          });
        });

      return updatedCourseProgress;
    } catch (error: any) {
      if (error?.code === 'P2034') {
        throw new ConflictException(
          'Progress changed concurrently. Refresh before retrying.',
        );
      }
      handleServiceError(error, this.logger, 'updateProgress');
      return null;
    }
  }

  async markMaterialAsRead(
    userId: string,
    materialId: string,
    clientTimestamp?: bigint,
    idempotencyKey?: string,
    expectedRevision?: number,
  ): Promise<Progress | undefined> {
    try {
      if (
        typeof idempotencyKey !== 'string' ||
        idempotencyKey.trim().length === 0 ||
        idempotencyKey.length > 200
      ) {
        throw new BadRequestException(
          'An idempotency key of at most 200 characters is required for material progress updates.',
        );
      }
      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
        select: { id: true, unitId: true, topicId: true },
      });
      if (!material || !material.unitId) {
        throw new NotFoundException(
          `Material with ID ${materialId} not found or not associated with a unit`,
        );
      }

      const unit = await this.prisma.unit.findUnique({
        where: { id: material.unitId },
        select: { id: true, courseId: true },
      });
      if (!unit) {
        throw new NotFoundException(
          `Unit not found for material ID ${materialId}`,
        );
      }

      const courseId = unit.courseId;
      const topicId = material.topicId ?? undefined;
      await this.authorizeMaterialProgress(userId, materialId, {
        courseId,
        unitId: material.unitId ?? undefined,
        topicId: topicId ?? undefined,
      });
      if (clientTimestamp === undefined) {
        throw new BadRequestException(
          'A client timestamp is required for material progress updates.',
        );
      }
      const occurredAt = this.getOccurrenceTime(clientTimestamp);
      const sourceFingerprint = JSON.stringify({
        materialId,
        occurredAt: occurredAt.toISOString(),
        expectedRevision: expectedRevision ?? null,
      });

      let materialProgress: Progress | undefined;
      let duplicateRequest = false;
      await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        const activityData = {
          userId,
          sourceKey: `material-read:${userId}:${idempotencyKey}`,
          type: UserActivityType.LEARNING,
          description: `Marked material as read: ${materialId}`,
          details: {
            sourceType: 'material_read',
            sourceId: idempotencyKey,
            sourceFingerprint,
            occurredAt: occurredAt.toISOString(),
            materialId,
            unitId: material.unitId,
            topicId: material.topicId,
            courseId,
          },
          createdAt: occurredAt,
        };
        const activity = await tx.userActivity.createMany({
          data: [activityData],
          skipDuplicates: true,
        });
        if (activity.count === 0) {
          const previousActivity = await tx.userActivity.findUnique({
            where: { sourceKey: activityData.sourceKey },
            select: { details: true },
          });
          const previousDetails = previousActivity?.details;
          if (
            !previousDetails ||
            typeof previousDetails !== 'object' ||
            !('sourceFingerprint' in previousDetails) ||
            previousDetails.sourceFingerprint !== sourceFingerprint
          ) {
            throw new ConflictException(
              'The idempotency key was already used for a different material update.',
            );
          }
          duplicateRequest = true;
          materialProgress =
            (await tx.progress.findFirst({
              where: {
                userId,
                materialId,
                topicId: topicId ?? null,
                unitId: material.unitId,
                courseId: courseId ?? null,
              },
            })) ?? undefined;
          return;
        }

        const whereData = {
          userId,
          materialId,
          topicId: topicId ?? null,
          unitId: material.unitId,
          courseId: courseId ?? null,
        };
        const existingProgress = await tx.progress.findFirst({
          where: whereData,
        });

        if (
          expectedRevision !== undefined &&
          expectedRevision !== (existingProgress?.revision ?? 0)
        ) {
          throw new ConflictException({
            message:
              'Progress changed on another device. Refresh before retrying.',
            expectedRevision,
            currentRevision: existingProgress?.revision ?? 0,
          });
        }

        const nextRevision = (existingProgress?.revision ?? 0) + 1;
        if (nextRevision > 2_147_483_647) {
          throw new ConflictException(
            'Progress revision limit reached. Contact support.',
          );
        }
        const now = new Date();

        const progressData = {
          isCompleted: true,
          completedAt: now,
          status: ProgressStatus.completed,
          progressPercentage: 100,
          completionPercentage: 100,
          lastAccessedAt: now,
          lastUpdated: BigInt(occurredAt.getTime()),
          revision: nextRevision,
        };

        materialProgress = existingProgress
          ? await tx.progress.update({
              where: { id: existingProgress.id },
              data: progressData,
            })
          : await tx.progress.create({
              data: {
                ...whereData,
                ...progressData,
              },
            });

        const courseProgress = await this.calculateCourseProgress(
          userId,
          courseId,
          tx,
        );
        if (courseProgress) {
          const progressData = {
            progressPercentage: Math.round(courseProgress.percentage),
            timeSpentMinutes: 0,
            status: getProgressStatus(courseProgress.percentage),
            completed:
              getProgressStatus(courseProgress.percentage) ===
              ProgressStatus.completed,
            timestamp: occurredAt.toISOString(),
            sourceId: idempotencyKey,
          };
          await writeApplicationOutboxEvent(tx, {
            eventType: progressData.completed
              ? 'course.completed'
              : 'course.progress.updated',
            aggregateId: `${userId}:${courseId}`,
            dedupeKey: `course-progress:material-read:${userId}:${courseId}:${idempotencyKey}`,
            payload: progressData.completed
              ? { userId, courseId, completionData: progressData }
              : { userId, courseId, progressData },
          });
        }

      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

      if (duplicateRequest) return materialProgress;
      this.events.emit('progress.updated', {
        userId,
        materialId,
        unitId: material.unitId,
        topicId: material.topicId,
        courseId,
        status: ProgressStatus.completed,
        progressPercentage: 100,
        occurredAt,
      });
      await this.clearCache(userId, courseId);
      this.logger.log('Material marked as read successfully', {
        userId,
        materialId,
      });

      return materialProgress;
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2034'
      ) {
        throw new ConflictException(
          'Progress changed concurrently. Refresh before retrying.',
        );
      }
      handleServiceError(error, this.logger, 'markMaterialAsRead');
      return undefined;
    }
  }

  async getProgressByUser(userId: string): Promise<Progress[] | undefined> {
    const cacheKey = cacheKeys.progressByUser(userId);
    const cached = await this.redisService.get<Progress[]>(cacheKey);
    if (cached) {
      this.logger.log('User progress fetched from cache', { userId });
      return cached;
    }

    try {
      const progress = await this.prisma.progress.findMany({
        where: { userId },
        include: {
          material: {
            include: {
              unit: {
                include: { course: { select: { id: true, title: true } } },
              },
            },
          },
          topic: true,
        },
      });

      await this.redisService.set(cacheKey, progress, this.CACHE_TTL);
      this.logger.log('User progress fetched from database', { userId });
      return progress;
    } catch (error) {
      handleServiceError(error, this.logger, 'getProgressByUser');
      return undefined;
    }
  }

  async getUserProgress(
    userId: string,
    courseId: string,
  ): Promise<UserProgressDetails | null> {
    const cacheKey = cacheKeys.progressByUserCourse(userId, courseId);

    try {
      const cached = await this.redisService.get<UserProgressDetails>(cacheKey);
      if (cached) {
        this.logger.log('Course progress fetched from cache', {
          userId,
          courseId,
        });
        return cached;
      }
    } catch (cacheError) {
      this.logger.warn('Failed to fetch from cache, proceeding with DB', {
        userId,
        courseId,
        error: getErrorMessage(cacheError),
      });
    }

    try {
      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
        select: { id: true },
      });

      if (!course) {
        this.logger.warn('Course not found for progress lookup', { courseId });
        return null;
      }

      // Authoritative analytics from Rust service
      const analytics = await this.calculateCourseProgress(userId, courseId);

      // Optimize: Fetch all relevant progress records for this user and course in one go
      // Then we can filter/map them in memory instead of deep nested JOINS if those are buggy
      const [allProgress, units, allMaterials] = await Promise.all([
        this.prisma.progress.findMany({
          where: { userId, courseId },
          orderBy: { updatedAt: 'desc' },
          include: { topic: true },
        }),
        this.prisma.unit.findMany({
          where: { courseId },
          orderBy: { order: 'asc' },
          select: {
            id: true,
            title: true,
            order: true,
            topics: {
              where: { status: 'published' },
              select: { id: true, isMandatory: true },
            },
          },
        }),
        this.prisma.material.findMany({
          where: { unit: { courseId } },
          select: { id: true, unitId: true },
        }),
      ]);

      const contentPercentageByTopicId = new Map<string, number>();
      for (const progress of allProgress) {
        if (!progress.topicId || progress.materialId !== null) continue;
        const percentage = progress.isCompleted ||
          progress.status === ProgressStatus.completed ||
          progress.progressPercentage >= 100
            ? 100
            : Math.min(100, Math.max(0, progress.progressPercentage));
        contentPercentageByTopicId.set(
          progress.topicId,
          Math.max(contentPercentageByTopicId.get(progress.topicId) ?? 0, percentage),
        );
      }

      // Calculate unit progress efficiently using the fetched data
      const unitProgress = units.map((unit) => {
        if (unit.topics.length > 0) {
          const mandatoryTopics = unit.topics.filter((topic: any) => topic.isMandatory);
          const topicsToAggregate =
            mandatoryTopics.length > 0 ? mandatoryTopics : unit.topics;
          const percentage = Math.round(
            topicsToAggregate.length
              ? topicsToAggregate.reduce(
                  (sum, topic) =>
                    sum + (contentPercentageByTopicId.get(topic.id) ?? 0),
                  0,
                ) / topicsToAggregate.length
              : 0,
          );
          return {
            id: unit.id,
            userId,
            unitId: unit.id,
            status: getProgressStatus(percentage),
            progressPercentage: percentage,
            timeSpent: 0,
            lastAccessedAt: new Date(),
            unit: {
              id: unit.id,
              title: unit.title ?? '',
              order: unit.order,
            },
          };
        }

        const unitMaterials = allMaterials.filter((m) => m.unitId === unit.id);
        const materialIds = unitMaterials.map((m) => m.id);

        const completedMaterialsInUnit = allProgress.filter(
          (p) =>
            p.materialId &&
            materialIds.includes(p.materialId) &&
            p.isCompleted === true,
        );

        const materialCount = unitMaterials.length;
        const completedCount = completedMaterialsInUnit.length;
        const percentage =
          materialCount > 0 ? (completedCount / materialCount) * 100 : 0;

        return {
          id: unit.id,
          userId,
          unitId: unit.id,
          status: getProgressStatus(percentage),
          progressPercentage: Math.round(percentage),
          timeSpent: 0,
          lastAccessedAt: new Date(),
          unit: {
            id: unit.id,
            title: unit.title ?? '',
            order: unit.order,
          },
        };
      });

      const topicProgressById = new Map<string, (typeof allProgress)[number]>();
      for (const progress of allProgress) {
        if (
          progress.topicId &&
          progress.materialId === null &&
          !topicProgressById.has(progress.topicId)
        ) {
          topicProgressById.set(progress.topicId, progress);
        }
      }
      const topicProgress = Array.from(topicProgressById.values()).map(
        (progress) => {
          const quizScores =
            (progress.quizScores as Record<string, unknown> | null) ?? {};
          const contentPercentage =
            progress.isCompleted ||
            progress.status === ProgressStatus.completed ||
            progress.progressPercentage >= 100
              ? 100
              : Math.min(100, Math.max(0, progress.progressPercentage));
          return {
            ...progress,
            masteryUnlocked: quizScores.masteryUnlocked === true,
            isCompleted: contentPercentage >= 100,
            status: contentPercentage >= 100
              ? ProgressStatus.completed
              : contentPercentage > 0
                ? ProgressStatus.inProgress
                : ProgressStatus.notStarted,
            progressPercentage: contentPercentage,
            nextTopicUnlocked: quizScores.nextTopicUnlocked === true,
            failedAttempts: Number(quizScores.failedAttempts ?? 0),
            readinessSignal: getReadinessSignal(
              Number(quizScores.bestScore ?? quizScores.lastScore ?? 0),
            ),
          };
        },
      );
      const materialProgressById = new Map<
        string,
        UserProgressDetails['materialProgress'][number]
      >();
      for (const progress of allProgress) {
        if (!progress.materialId) continue;
        const existing = materialProgressById.get(progress.materialId);
        materialProgressById.set(progress.materialId, {
          materialId: progress.materialId,
          topicId: progress.topicId ?? existing?.topicId ?? null,
          isCompleted:
            Boolean(existing?.isCompleted) ||
            progress.isCompleted ||
            progress.status === ProgressStatus.completed,
          progressPercentage: Math.max(
            existing?.progressPercentage ?? 0,
            Math.min(100, Math.max(0, progress.progressPercentage)),
          ),
          revision: progress.topicId
            ? progress.revision
            : (existing?.revision ?? progress.revision),
        });
      }

      const lastAccessedAt = allProgress.reduce<Date | null>((latest, progress) => {
        const candidate = progress.lastAccessedAt;
        if (
          !(candidate instanceof Date) ||
          !Number.isFinite(candidate.getTime()) ||
          (latest && candidate <= latest)
        ) {
          return latest;
        }
        return candidate;
      }, null);
      const result: UserProgressDetails = {
        id: 'derived',
        userId,
        courseId,
        status: getProgressStatus(analytics?.percentage ?? 0),
        progressPercentage: Math.round(analytics?.percentage ?? 0),
        completedUnits: analytics?.completedUnits ?? 0,
        timeSpent: 0,
        lastAccessedAt,
        lastAccessedAtState: lastAccessedAt ? 'available' : 'empty',
        progressState:
          typeof analytics?.percentage === 'number' &&
          Number.isFinite(analytics.percentage)
            ? 'available'
            : 'unavailable',
        unitProgress,
        topicProgress,
        materialProgress: Array.from(materialProgressById.values()),
      };

      try {
        await this.redisService.set(cacheKey, result, this.CACHE_TTL);
      } catch (cacheError) {
        this.logger.warn('Failed to cache course progress', {
          userId,
          courseId,
          error: getErrorMessage(cacheError),
        });
      }

      return result;
    } catch (error: any) {
      this.logger.error('Database error in getUserProgress:', {
        userId,
        courseId,
        errorCode: error.code,
        errorMessage: error.message,
        stack: error.stack,
      });

      // Special handling for BigInt serialization just in case
      if (error.message?.includes('Do not know how to serialize a BigInt')) {
        this.logger.error('BigInt serialization error detected');
      }

      handleServiceError(error, this.logger, 'getUserProgress');
      return null;
    }
  }

  async getUserOverallProgress(userId: string): Promise<OverallProgress> {
    const cacheKey = cacheKeys.progressOverall(userId);
    try {
      const cached = await this.redisService.get<OverallProgress>(cacheKey);
      if (cached) {
        this.logger.log('Overall progress fetched from cache', { userId });
        return cached;
      }
    } catch (cacheError) {
      this.logger.warn('Failed to fetch overall progress cache; using database', {
        error: getErrorMessage(cacheError),
      });
    }

    try {
      const enrollments = await this.prisma.courseEnrollment.findMany({
        where: {
          userId,
          status: { in: [EnrollmentStatus.active, EnrollmentStatus.completed] },
          course: { is: { status: CourseStatus.published } },
        },
        include: {
          course: { select: { id: true, title: true, estimatedHours: true } },
        },
      });

      const latestAccess = await this.getLatestCourseAccess(
        userId,
        enrollments.map((enrollment) => enrollment.courseId),
      );
      const progressResults = await Promise.allSettled(
        enrollments.map((enrollment) =>
          this.calculateCourseProgress(userId, enrollment.courseId),
        ),
      );
      const progressEnrollments = enrollments.map(
        (enrollment, index): UserEnrollment & {
          progressState: 'available' | 'empty' | 'unavailable';
          estimatedHours: number | null;
          lastAccessedAtState: 'available' | 'empty' | 'unavailable';
        } => {
          const progressResult = progressResults[index];
          if (progressResult.status === 'rejected') {
            this.logger.warn('Course progress calculation failed', {
              courseId: enrollment.courseId,
              error: getErrorMessage(progressResult.reason),
            });
          }
          const progress =
            progressResult.status === 'fulfilled'
              ? progressResult.value
              : undefined;
          const progressState =
            !progress ||
            typeof progress.percentage !== 'number' ||
            !Number.isFinite(progress.percentage) ||
            !Number.isInteger(progress.totalUnits) ||
            progress.totalUnits < 0
              ? 'unavailable'
              : progress.totalUnits === 0
                ? 'empty'
                : 'available';
          const progressPercentage =
            progressState === 'available' && progress
              ? Math.round(progress.percentage)
              : null;
          return {
            courseId: enrollment.courseId,
            courseTitle: enrollment.course?.title ?? undefined,
            progressPercentage,
            progressState,
            lastAccessedAt:
              latestAccess.timestamps.get(enrollment.courseId) ?? null,
            lastAccessedAtState: !latestAccess.available
              ? 'unavailable'
              : latestAccess.timestamps.has(enrollment.courseId)
                ? 'available'
                : 'empty',
            isCompleted: progressPercentage !== null && progressPercentage >= 100,
            estimatedHours: enrollment.course?.estimatedHours ?? null,
          };
        },
      );
      const baseStats = await this.calculateUserStats(userId);
      const completedCourses = progressEnrollments.filter(
        enrollment => enrollment.isCompleted,
      ).length;
      const measurableCourses = progressEnrollments.filter(
        enrollment => enrollment.progressState === 'available',
      );
      const hasUnavailableCourseProgress = progressEnrollments.some(
        enrollment => enrollment.progressState === 'unavailable',
      );
      const hasWeightedCourseProgress =
        measurableCourses.length > 0 &&
        !hasUnavailableCourseProgress &&
        measurableCourses.every(
          (enrollment) =>
            enrollment.progressPercentage !== null &&
            enrollment.estimatedHours !== null &&
            Number.isFinite(enrollment.estimatedHours) &&
            enrollment.estimatedHours > 0,
        );
      const totalEstimatedHours = hasWeightedCourseProgress
        ? measurableCourses.reduce(
            (total, enrollment) => total + enrollment.estimatedHours!,
            0,
          )
        : 0;
      const averageCourseProgress = hasWeightedCourseProgress
        ? Math.round(
            measurableCourses.reduce(
              (total, enrollment) =>
                total +
                enrollment.progressPercentage! * enrollment.estimatedHours!,
              0,
            ) / totalEstimatedHours,
          )
        : null;
      const stats = baseStats
        ? {
            ...baseStats,
            totalCourses: progressEnrollments.length,
            completedCourses,
            inProgressCourses: progressEnrollments.filter(
              (enrollment) =>
                enrollment.progressPercentage !== null &&
                !enrollment.isCompleted,
            ).length,
            averageCourseProgress,
          }
        : undefined;

      const result: OverallProgress = {
        enrollments: progressEnrollments,
        stats,
      };

      try {
        await this.redisService.set(cacheKey, result, this.CACHE_TTL);
      } catch (cacheError) {
        this.logger.warn('Failed to cache overall progress', {
          error: getErrorMessage(cacheError),
        });
      }
      this.logger.log('Overall progress fetched from database', { userId });
      return result;
    } catch (error) {
      handleServiceError(error, this.logger, 'getUserOverallProgress');
      throw error;
    }
  }

  async getCourseProgress(userId: string): Promise<CourseProgress[]> {
    try {
      const enrollments = await this.prisma.courseEnrollment.findMany({
        where: {
          userId,
          status: { in: [EnrollmentStatus.active, EnrollmentStatus.completed] },
        },
        select: {
          userId: true,
          courseId: true,
          course: {
            select: {
              id: true,
              name: true,
              title: true,
              estimatedHours: true,
              status: true,
            },
          },
        },
      });

      const currentCourseIds = enrollments
        .filter(
          enrollment => enrollment.course?.status === CourseStatus.published,
        )
        .map(enrollment => enrollment.courseId);
      const [latestAccess, batchProgress] = await Promise.all([
        this.getLatestCourseAccess(
          userId,
          enrollments.map(enrollment => enrollment.courseId),
        ),
        this.calculateCourseProgressBatchFromDatabase(userId, currentCourseIds),
      ]);
      const progressItems = enrollments.map(enrollment => {
          const analytics =
            enrollment.course?.status === CourseStatus.published
              ? batchProgress?.get(enrollment.courseId)
              : undefined;
          const hasProgress =
            typeof analytics?.percentage === 'number' &&
            Number.isFinite(analytics.percentage) &&
            typeof analytics.totalUnits === 'number' &&
            analytics.totalUnits > 0;
          const hasNoPublishedUnits = analytics?.totalUnits === 0;
          return {
            id: enrollment.courseId,
            userId: enrollment.userId,
            courseId: enrollment.courseId,
            title: enrollment.course?.title || enrollment.course?.name || undefined,
            courseName: enrollment.course?.name || enrollment.course?.title || undefined,
            status: hasProgress
              ? getProgressStatus(analytics.percentage)
              : undefined,
            progressState: hasProgress
              ? 'available' as const
              : hasNoPublishedUnits
                ? 'empty' as const
                : 'unavailable' as const,
            courseAvailabilityState:
              enrollment.course?.status === CourseStatus.archived
                ? 'archived' as const
                : enrollment.course?.status === CourseStatus.published
                  ? 'available' as const
                  : enrollment.course
                    ? 'unpublished' as const
                    : 'unavailable' as const,
            progressPercentage: hasProgress
              ? Math.round(analytics.percentage)
              : null,
            completedUnits:
              analytics &&
              Number.isInteger(analytics.completedUnits) &&
              analytics.completedUnits >= 0
                ? analytics.completedUnits
                : null,
            timeSpent: null,
            lastAccessedAt:
              latestAccess.timestamps.get(enrollment.courseId) ?? null,
            lastAccessedAtState: !latestAccess.available
              ? 'unavailable' as const
              : latestAccess.timestamps.has(enrollment.courseId)
                ? 'available' as const
                : 'empty' as const,
            totalUnits:
              analytics &&
              Number.isInteger(analytics.totalUnits) &&
              analytics.totalUnits >= 0
                ? analytics.totalUnits
                : null,
            completedTopics:
              analytics &&
              typeof analytics.completedTopics === 'number' &&
              Number.isInteger(analytics.completedTopics) &&
              analytics.completedTopics >= 0
                ? analytics.completedTopics
                : null,
            totalTopics:
              analytics &&
              typeof analytics.totalTopics === 'number' &&
              Number.isInteger(analytics.totalTopics) &&
              analytics.totalTopics >= 0
                ? analytics.totalTopics
                : null,
            estimatedHours: enrollment.course?.estimatedHours ?? null,
          };
        });

      return progressItems;
    } catch (error) {
      handleServiceError(error, this.logger, 'getCourseProgress');
      throw error;
    }
  }

  async getAssessmentTrends(
    userId: string,
    rangeDays: 30 | 90 | 365 = 365,
    courseId?: string,
  ): Promise<Array<{ month: string; averagePercentage: number; attemptCount: number }>> {
    if (![30, 90, 365].includes(rangeDays)) {
      throw new BadRequestException(
        'Assessment trend range must be 30, 90, or 365 days.',
      );
    }

    const endAt = new Date();
    const startAt = new Date(endAt);
    startAt.setUTCDate(startAt.getUTCDate() - rangeDays);
    const courseFilter = courseId
      ? Prisma.sql`AND COALESCE(quiz_unit."course_id", topic_unit."course_id") = ${courseId}`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      Array<{
        month: string;
        averagePercentage: number;
        attemptCount: number;
      }>
    >(Prisma.sql`
      SELECT
        to_char(
          date_trunc('month', attempt."completed_at" AT TIME ZONE 'UTC'),
          'YYYY-MM'
        ) AS "month",
        AVG(attempt."percentage")::double precision AS "averagePercentage",
        COUNT(*)::integer AS "attemptCount"
      FROM "quiz_attempts" AS attempt
      JOIN "quizzes" AS quiz ON quiz."id" = attempt."quiz_id"
      LEFT JOIN "units" AS quiz_unit ON quiz_unit."id" = quiz."unit_id"
      LEFT JOIN "topics" AS quiz_topic ON quiz_topic."id" = quiz."topic_id"
      LEFT JOIN "units" AS topic_unit ON topic_unit."id" = quiz_topic."unit_id"
      WHERE attempt."user_id" = ${userId}
        AND attempt."completed_at" >= ${startAt}
        AND attempt."completed_at" < ${endAt}
        AND attempt."completed_at" IS NOT NULL
        AND attempt."percentage" BETWEEN 0 AND 100
        ${courseFilter}
      GROUP BY date_trunc('month', attempt."completed_at" AT TIME ZONE 'UTC')
      ORDER BY "month" ASC
    `);

    return rows.map((row) => ({
      month: row.month,
      averagePercentage: Number(row.averagePercentage),
      attemptCount: Number(row.attemptCount),
    }));
  }

  async startUnit(userId: string, unitId: string): Promise<any> {
    try {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
      });
      if (!unit) {
        throw new NotFoundException('Unit not found');
      }

      let progress = await this.prisma.progress.findFirst({
        where: {
          userId,
          unitId,
          topicId: null,
          materialId: null,
        },
      });

      if (!progress) {
        progress = await this.prisma.progress.create({
          data: {
            userId,
            topicId: null as any,
            materialId: null as any,
            unitId,
            courseId: unit.courseId,
            status: ProgressStatus.inProgress,
            startedAt: new Date(),
            lastAccessedAt: new Date(),
          },
        });
      } else {
        progress = await this.prisma.progress.update({
          where: { id: progress.id },
          data: {
            status:
              progress.status === ProgressStatus.notStarted
                ? ProgressStatus.inProgress
                : progress.status,
            lastAccessedAt: new Date(),
          },
        });
      }

      return progress;
    } catch (error) {
      handleServiceError(error, this.logger, 'startUnit');
    }
  }

  async getEnrolledUnitsDashboard(userId: string): Promise<any[]> {
    try {
      const [enrollments, unitProgressRows] = await Promise.all([
        this.prisma.courseEnrollment.findMany({
          where: {
            userId,
            status: {
              in: [EnrollmentStatus.active, EnrollmentStatus.completed],
            },
          },
          select: { courseId: true },
        }),
        this.prisma.progress.findMany({
          where: {
            userId,
            unitId: { not: null },
            topicId: null,
            materialId: null,
            status: {
              in: [
                ProgressStatus.inProgress,
                ProgressStatus.completed,
                ProgressStatus.dropped,
              ],
            },
          },
          orderBy: [{ updatedAt: 'desc' }, { lastAccessedAt: 'desc' }],
          select: {
            unitId: true,
            status: true,
            progressPercentage: true,
            lastAccessedAt: true,
          },
        }),
      ]);

      const courseIds = enrollments.map((enrollment) => enrollment.courseId);
      const activeUnitIds = unitProgressRows
        .map((progress) => progress.unitId)
        .filter((id): id is string => Boolean(id));
      const units = await this.prisma.unit.findMany({
        where: {
          isPublished: true,
          OR: [
            ...(courseIds.length ? [{ courseId: { in: courseIds } }] : []),
            ...(activeUnitIds.length ? [{ id: { in: activeUnitIds } }] : []),
          ],
        },
        include: {
          course: { select: { id: true, title: true, name: true } },
          topics: {
            where: { status: 'published' },
            orderBy: { order: 'asc' },
            select: { id: true, name: true, order: true },
          },
        },
      });

      const unitProgressById = new Map<
        string,
        (typeof unitProgressRows)[number]
      >();
      for (const progress of unitProgressRows) {
        if (progress.unitId && !unitProgressById.has(progress.unitId)) {
          unitProgressById.set(progress.unitId, progress);
        }
      }

      const topics = units.flatMap((unit) => unit.topics);
      const topicProgress =
        topics.length > 0
          ? await this.prisma.progress.findMany({
              where: {
                userId,
                topicId: { in: topics.map((topic) => topic.id) },
                materialId: null,
              },
              orderBy: { updatedAt: 'desc' },
              select: {
                topicId: true,
                status: true,
                isCompleted: true,
                progressPercentage: true,
                quizScores: true,
                updatedAt: true,
              },
            })
          : [];

      const progressByTopicId = new Map<
        string,
        (typeof topicProgress)[number]
      >();
      for (const progress of topicProgress) {
        if (progress.topicId && !progressByTopicId.has(progress.topicId)) {
          const contentPercentage =
            progress.isCompleted ||
            progress.status === ProgressStatus.completed ||
            progress.progressPercentage >= 100
              ? 100
              : Math.min(100, Math.max(0, progress.progressPercentage));
          progressByTopicId.set(progress.topicId, {
            ...progress,
            isCompleted: contentPercentage >= 100,
            status: contentPercentage >= 100
              ? ProgressStatus.completed
              : contentPercentage > 0
                ? ProgressStatus.inProgress
                : ProgressStatus.notStarted,
            progressPercentage: contentPercentage,
          });
        }
      }

      return units
        .map((unit) => {
          const unitProgress = unitProgressById.get(unit.id);
          if (unitProgress?.status === ProgressStatus.dropped) return null;

          const completedTopics = unit.topics.filter((topic) => {
            const topicRecord = progressByTopicId.get(topic.id);
            return (
              topicRecord?.isCompleted ||
              topicRecord?.status === ProgressStatus.completed
            );
          }).length;
          const totalTopics = unit.topics.length;
          const hasTopicProgress = unit.topics.some((topic) => {
            const topicRecord = progressByTopicId.get(topic.id);
            return (
              topicRecord?.isCompleted ||
              topicRecord?.status === ProgressStatus.inProgress ||
              topicRecord?.status === ProgressStatus.completed
            );
          });
          const isCompleted = totalTopics > 0
            ? completedTopics === totalTopics
            : unitProgress?.status === ProgressStatus.completed;
          if (!unitProgress && !hasTopicProgress) return null;

          const nextTopic = unit.topics.find((topic) => {
            const topicRecord = progressByTopicId.get(topic.id);
            return (
              !topicRecord?.isCompleted &&
              topicRecord?.status !== ProgressStatus.completed
            );
          });

          return {
            courseId: unit.courseId,
            courseTitle:
              unit.course.title || unit.course.name || 'Untitled Course',
            unitId: unit.id,
            unitTitle: unit.title || unit.name,
            unitDescription: unit.description,
            progressPercentage: isCompleted
              ? 100
              : totalTopics > 0
                ? Math.round((completedTopics / totalTopics) * 100)
                : (unitProgress?.progressPercentage ?? 0),
            status: isCompleted
              ? ProgressStatus.completed
              : ProgressStatus.inProgress,
            isCompleted,
            nextTopicId: nextTopic?.id,
            nextTopicName: nextTopic?.name,
            completedTopics,
            totalTopics,
            lastAccessedAt: unitProgress?.lastAccessedAt ?? null,
          };
        })
        .filter((unit): unit is NonNullable<typeof unit> => unit !== null);
    } catch (error) {
      handleServiceError(error, this.logger, 'getEnrolledUnitsDashboard');
      throw error;
    }
  }

  private async findUserActivityBatch(
    userId: string,
    take: number,
    cursor?: string,
  ): Promise<UserActivity[]> {
    return this.prisma.userActivity.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
  }

  private async attributeUserActivities(
    userId: string,
    activities: UserActivity[],
  ): Promise<AttributedUserActivity[]> {
    const detailRows = activities.map(
      (activity) => asRecord(activity.details) ?? {},
    );
    const idsOf = (key: string): string[] => [
      ...new Set(
        detailRows
          .map((details) => recordString(details, key))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const studySessionIds = idsOf('studySessionId');
    const quizAttemptIds = idsOf('quizAttemptId');
    const flashcardIds = idsOf('flashcardId');
    const flashcardResultIds = activities.flatMap((activity, index) =>
      activity.type === UserActivityType.FLASHCARD_REVIEW
        ? [recordString(detailRows[index], 'sourceId')].filter(
            (id): id is string => Boolean(id),
          )
        : [],
    );
    const materialIds = idsOf('materialId');
    const topicIds = idsOf('topicId');
    const unitIds = idsOf('unitId');
    const quizIds = idsOf('quizId');
    const moduleIds = idsOf('moduleId');
    const questionSelect = {
      courseId: true,
      unitId: true,
      topicLinks: {
        select: {
          topic: {
            select: {
              id: true,
              unitId: true,
              unit: { select: { courseId: true } },
            },
          },
        },
      },
    } as const;
    const quizSelect = {
      id: true,
      unitId: true,
      topicId: true,
      unit: { select: { id: true, courseId: true } },
      topic: {
        select: {
          id: true,
          unitId: true,
          unit: { select: { courseId: true } },
        },
      },
    } as const;

    const [
      studySessions,
      quizAttempts,
      flashcardResults,
      flashcards,
      materials,
      topics,
      units,
      quizzes,
      modules,
    ] = await Promise.all([
      studySessionIds.length
        ? this.prisma.studySession.findMany({
            where: { userId, id: { in: studySessionIds } },
            select: {
              id: true,
              topicId: true,
              materialId: true,
              topic: {
                select: {
                  id: true,
                  unitId: true,
                  unit: { select: { courseId: true } },
                },
              },
              material: {
                select: {
                  id: true,
                  courseId: true,
                  unitId: true,
                  topicId: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      quizAttemptIds.length
        ? this.prisma.quizAttempt.findMany({
            where: { userId, id: { in: quizAttemptIds } },
            select: { id: true, quizId: true, quiz: { select: quizSelect } },
          })
        : Promise.resolve([]),
      flashcardResultIds.length
        ? this.prisma.flashcardResult.findMany({
            where: { userId, id: { in: flashcardResultIds } },
            select: {
              id: true,
              flashcardId: true,
              flashcard: { select: { id: true, question: { select: questionSelect } } },
            },
          })
        : Promise.resolve([]),
      flashcardIds.length
        ? this.prisma.flashcard.findMany({
            where: { id: { in: flashcardIds } },
            select: { id: true, question: { select: questionSelect } },
          })
        : Promise.resolve([]),
      materialIds.length
        ? this.prisma.material.findMany({
            where: { id: { in: materialIds } },
            select: {
              id: true,
              courseId: true,
              unitId: true,
              topicId: true,
            },
          })
        : Promise.resolve([]),
      topicIds.length
        ? this.prisma.topic.findMany({
            where: { id: { in: topicIds } },
            select: {
              id: true,
              unitId: true,
              unit: { select: { courseId: true } },
            },
          })
        : Promise.resolve([]),
      unitIds.length
        ? this.prisma.unit.findMany({
            where: { id: { in: unitIds } },
            select: { id: true, courseId: true },
          })
        : Promise.resolve([]),
      quizIds.length
        ? this.prisma.quiz.findMany({
            where: { id: { in: quizIds } },
            select: quizSelect,
          })
        : Promise.resolve([]),
      moduleIds.length
        ? this.prisma.learningPathModule.findMany({
            where: { id: { in: moduleIds } },
            select: {
              id: true,
              courseId: true,
              unitId: true,
              quizId: true,
              unit: { select: { id: true, courseId: true } },
              quiz: { select: quizSelect },
            },
          })
        : Promise.resolve([]),
    ]);

    const studySessionsById = new Map(studySessions.map((row) => [row.id, row]));
    const quizAttemptsById = new Map(quizAttempts.map((row) => [row.id, row]));
    const flashcardResultsById = new Map(
      flashcardResults.map((row) => [row.id, row]),
    );
    const flashcardsById = new Map(flashcards.map((row) => [row.id, row]));
    const materialsById = new Map(materials.map((row) => [row.id, row]));
    const topicsById = new Map(topics.map((row) => [row.id, row]));
    const unitsById = new Map(units.map((row) => [row.id, row]));
    const quizzesById = new Map(quizzes.map((row) => [row.id, row]));
    const modulesById = new Map(modules.map((row) => [row.id, row]));

    return activities.map((activity, index) => {
      const details = detailRows[index];
      const candidates: Array<Record<string, unknown>> = [];
      const addBasic = (value: unknown) => {
        const row = asRecord(value);
        if (!row) return;
        candidates.push({
          courseId: row.courseId,
          unitId: row.unitId,
          topicId: row.topicId,
          materialId: row.materialId,
        });
      };
      const addTopic = (value: unknown) => {
        const topic = asRecord(value);
        if (!topic) return;
        addBasic(topic);
        const unit = asRecord(topic.unit);
        if (unit) {
          candidates.push({
            courseId: unit.courseId,
            unitId: topic.unitId ?? unit.id,
            topicId: topic.id,
          });
        }
      };
      const addQuestion = (value: unknown) => {
        const question = asRecord(value);
        if (!question) return;
        addBasic(question);
        if (Array.isArray(question.topicLinks)) {
          for (const link of question.topicLinks) {
            addTopic(asRecord(link)?.topic);
          }
        }
      };
      const addEntity = (value: unknown) => {
        const row = asRecord(value);
        if (!row) return;
        addBasic(row);
        addTopic(row.topic);
        const unit = asRecord(row.unit);
        if (unit) {
          candidates.push({
            courseId: unit.courseId,
            unitId: row.unitId ?? unit.id,
          });
        }
        addBasic(row.material);
        const flashcard = asRecord(row.flashcard);
        if (flashcard) {
          addBasic(flashcard);
          addQuestion(flashcard.question);
        }
        addQuestion(row.question);
        const quiz = asRecord(row.quiz);
        if (quiz) {
          addBasic(quiz);
          addTopic(quiz.topic);
          const quizUnit = asRecord(quiz.unit);
          if (quizUnit) {
            candidates.push({
              courseId: quizUnit.courseId,
              unitId: quiz.unitId ?? quizUnit.id,
            });
          }
        }
      };

      const sourceType = recordString(details, 'sourceType');
      if (sourceType === 'progress_sync' || sourceType === 'material_read') {
        addBasic(details);
      }
      addEntity(studySessionsById.get(recordString(details, 'studySessionId') ?? ''));
      addEntity(quizAttemptsById.get(recordString(details, 'quizAttemptId') ?? ''));
      addEntity(
        flashcardResultsById.get(recordString(details, 'sourceId') ?? ''),
      );
      addEntity(flashcardsById.get(recordString(details, 'flashcardId') ?? ''));
      addEntity(materialsById.get(recordString(details, 'materialId') ?? ''));
      addEntity(topicsById.get(recordString(details, 'topicId') ?? ''));
      addEntity(unitsById.get(recordString(details, 'unitId') ?? ''));
      addEntity(quizzesById.get(recordString(details, 'quizId') ?? ''));
      addEntity(modulesById.get(recordString(details, 'moduleId') ?? ''));

      return {
        ...activity,
        courseId: uniqueContextValue(candidates, 'courseId'),
        unitId: uniqueContextValue(candidates, 'unitId'),
        topicId: uniqueContextValue(candidates, 'topicId'),
        materialId: uniqueContextValue(candidates, 'materialId'),
      };
    });
  }

  async getUserActivities(userId: string): Promise<AttributedUserActivity[]> {
    const activities = await this.findUserActivityBatch(userId, 20);
    return this.attributeUserActivities(userId, activities);
  }

  async getUserActivitiesForCourse(
    userId: string,
    courseId: string,
  ): Promise<CourseActivityResult> {
    const pageSize = 100;
    const maxPages = 5;
    const activities: AttributedUserActivity[] = [];
    let cursor: string | undefined;

    for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
      const page = await this.findUserActivityBatch(userId, pageSize, cursor);
      if (page.length === 0) return { activities, isPartial: false };

      const attributed = await this.attributeUserActivities(userId, page);
      activities.push(
        ...attributed.filter((activity) => activity.courseId === courseId),
      );
      if (activities.length >= 20) {
        return { activities: activities.slice(0, 20), isPartial: false };
      }
      if (page.length < pageSize) return { activities, isPartial: false };

      cursor = page[page.length - 1].id;
    }

    return { activities, isPartial: true };
  }

  async getStudyTimeSummary(userId: string): Promise<{
    totalMinutes: number;
    weeklyStudyTime: Array<{ date: string; minutes: number }>;
    weeklySessionCount: number;
    averageSessionDuration: number | null;
  }> {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const startDate = new Date(today);
    startDate.setUTCDate(startDate.getUTCDate() - 6);
    const endDate = new Date(today);
    endDate.setUTCDate(endDate.getUTCDate() + 1);

    const [totalSummary, sessions] = await Promise.all([
      this.prisma.studySession.aggregate({
        where: {
          userId,
          isValid: true,
          endTime: { not: null },
          duration: { gte: 0 },
        },
        _sum: { duration: true },
        _avg: { duration: true },
      }),
      this.prisma.studySession.findMany({
        where: {
          userId,
          isValid: true,
          endTime: { gte: startDate, lt: endDate, not: null },
          duration: { gte: 0 },
        },
        select: { duration: true, endTime: true },
      }),
    ]);

    const minutesByDate = new Map<string, number>();
    for (const session of sessions) {
      if (!session.endTime) continue;
      const date = session.endTime.toISOString().slice(0, 10);
      minutesByDate.set(
        date,
        (minutesByDate.get(date) ?? 0) + Math.max(0, session.duration ?? 0),
      );
    }

    const weeklyStudyTime = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(startDate);
      date.setUTCDate(startDate.getUTCDate() + index);
      const key = date.toISOString().slice(0, 10);
      return { date: key, minutes: minutesByDate.get(key) ?? 0 };
    });

    return {
      totalMinutes: totalSummary._sum.duration ?? 0,
      weeklyStudyTime,
      weeklySessionCount: sessions.length,
      averageSessionDuration: totalSummary._avg.duration ?? null,
    };
  }

  async getUserAchievements(userId: string): Promise<
    Array<{
      id: string;
      title: string;
      description: string;
      icon: string;
      dateEarned: string;
    }>
  > {
    const userBadges = await this.prisma.userBadge.findMany({
      where: { userId },
      include: {
        badge: {
          select: { name: true, description: true, imageUrl: true },
        },
      },
      orderBy: { awardedAt: 'desc' },
    });

    return userBadges.map((userBadge) => ({
      id: userBadge.badgeId,
      title: userBadge.badge.name,
      description: userBadge.badge.description ?? '',
      icon: userBadge.badge.imageUrl ?? 'trophy',
      dateEarned: userBadge.awardedAt.toISOString(),
    }));
  }

  async calculateOverallProgress(userId: string): Promise<number | undefined> {
    try {
      // Delegate high-level overall progress computation to the Rust analytics service.
      // Use average course progress from course statistics as a proxy for overall progress.
      const stats =
        await this.courseAnalyticsService.getCourseStatistics(userId);
      if (stats && typeof stats.averageCourseProgress === 'number') {
        this.logger.debug(
          'Delegated overall progress to CourseAnalyticsService',
          { userId, percentage: stats.averageCourseProgress },
        );
        return Math.round(stats.averageCourseProgress);
      }
      return 0;
    } catch (error) {
      handleServiceError(error, this.logger, 'calculateOverallProgress');
      return undefined;
    }
  }

  private async calculateCourseProgressFromDatabase(
    userId: string,
    courseId: string,
    client: Pick<
      Prisma.TransactionClient,
      'unit' | 'progress' | 'material'
    > = this.prisma,
  ): Promise<
    | {
        percentage: number;
        completedUnits: number;
        totalUnits: number;
        completedTopics?: number;
        totalTopics?: number;
      }
    | undefined
  > {
    try {
      const [units, topicProgressRows, unitProgressRows, materials] =
        await Promise.all([
          client.unit.findMany({
            where: { courseId, isPublished: true },
            select: {
              id: true,
              topics: {
                where: { status: 'published' },
                select: { id: true, isMandatory: true },
              },
            },
          }),
          client.progress.findMany({
            where: {
              userId,
              courseId,
              topicId: { not: null },
              materialId: null,
            },
            select: {
              topicId: true,
              progressPercentage: true,
              isCompleted: true,
              status: true,
            },
          }),
          client.progress.findMany({
            where: {
              userId,
              courseId,
              unitId: { not: null },
              topicId: null,
              materialId: null,
            },
            select: {
              unitId: true,
              progressPercentage: true,
              isCompleted: true,
              status: true,
            },
          }),
          client.material.findMany({
            where: {
              status: 'published',
              unit: { courseId, isPublished: true },
            },
            select: { id: true, unitId: true },
          }),
        ]);
      const materialIds = materials.map((material) => material.id);
      const materialProgressRows = materialIds.length
        ? await client.progress.findMany({
            where: { userId, materialId: { in: materialIds } },
            select: {
              materialId: true,
              progressPercentage: true,
              isCompleted: true,
              status: true,
            },
          })
        : [];

      return calculateCourseProgressFromRows(
        units,
        topicProgressRows,
        unitProgressRows,
        materials,
        materialProgressRows,
      );
    } catch (error) {
      if (client !== this.prisma) {
        throw error;
      }
      this.logger.warn(
        'Failed to derive course progress from database',
        { userId, courseId, error: getErrorMessage(error) },
      );
      return undefined;
    }
  }

  private async calculateCourseProgressBatchFromDatabase(
    userId: string,
    courseIds: string[],
  ): Promise<Map<string, CourseProgressSummary> | undefined> {
    if (courseIds.length === 0) return new Map();

    try {
      const [units, topicProgressRows, unitProgressRows, materials] =
        await Promise.all([
          this.prisma.unit.findMany({
            where: {
              courseId: { in: courseIds },
              isPublished: true,
              course: { status: CourseStatus.published },
            },
            select: {
              id: true,
              courseId: true,
              topics: {
                where: { status: 'published' },
                select: { id: true, isMandatory: true },
              },
            },
          }),
          this.prisma.progress.findMany({
            where: {
              userId,
              courseId: { in: courseIds },
              topicId: { not: null },
              materialId: null,
            },
            select: {
              courseId: true,
              topicId: true,
              progressPercentage: true,
              isCompleted: true,
              status: true,
            },
          }),
          this.prisma.progress.findMany({
            where: {
              userId,
              courseId: { in: courseIds },
              unitId: { not: null },
              topicId: null,
              materialId: null,
            },
            select: {
              courseId: true,
              unitId: true,
              progressPercentage: true,
              isCompleted: true,
              status: true,
            },
          }),
          this.prisma.material.findMany({
            where: {
              status: 'published',
              unit: {
                courseId: { in: courseIds },
                isPublished: true,
                course: { status: CourseStatus.published },
              },
            },
            select: { id: true, unitId: true },
          }),
        ]);
      const materialIds = materials.map(material => material.id);
      const materialProgressRows = materialIds.length
        ? await this.prisma.progress.findMany({
            where: { userId, materialId: { in: materialIds } },
            select: {
              materialId: true,
              progressPercentage: true,
              isCompleted: true,
              status: true,
            },
          })
        : [];
      const summaries = new Map<string, CourseProgressSummary>();

      for (const courseId of courseIds) {
        const courseUnits = units.filter(unit => unit.courseId === courseId);
        const courseUnitIds = new Set(courseUnits.map(unit => unit.id));
        const courseMaterials = materials.filter(
          material => material.unitId && courseUnitIds.has(material.unitId),
        );
        const courseMaterialIds = new Set(
          courseMaterials.map(material => material.id),
        );
        summaries.set(
          courseId,
          calculateCourseProgressFromRows(
            courseUnits,
            topicProgressRows.filter(row => row.courseId === courseId),
            unitProgressRows.filter(row => row.courseId === courseId),
            courseMaterials,
            materialProgressRows.filter(
              row => row.materialId && courseMaterialIds.has(row.materialId),
            ),
          ),
        );
      }

      return summaries;
    } catch (error) {
      this.logger.warn('Failed to batch course progress calculations', {
        userId,
        courseCount: courseIds.length,
        error: getErrorMessage(error),
      });
      return undefined;
    }
  }

  async calculateCourseProgress(
    userId: string,
    courseId: string,
    client?: Prisma.TransactionClient,
  ): Promise<
    | {
        percentage: number;
        completedUnits: number;
        totalUnits: number;
        completedTopics?: number;
        totalTopics?: number;
      }
    | undefined
  > {
    if (client) {
      return this.calculateCourseProgressFromDatabase(
        userId,
        courseId,
        client,
      );
    }

    const databaseProgress = await this.calculateCourseProgressFromDatabase(
      userId,
      courseId,
    );
    if (databaseProgress) return databaseProgress;

    try {
      // Analytics is a fallback only; saved assessment/material progress is the
      // source of truth for user-facing course completion.
      const analytics: any =
        await this.courseAnalyticsService.calculateCourseProgress(
          userId,
          courseId,
        );
      if (analytics) {
        return {
          percentage: analytics.progressPercentage,
          completedUnits: analytics.completedUnits,
          totalUnits: analytics.totalUnits,
        };
      }

      return undefined;
    } catch (error) {
      this.logger.warn(
        'Course progress analytics fallback failed',
        { userId, courseId, error: getErrorMessage(error) },
      );
      return undefined;
    }
  }

  private async calculateUserStats(
    userId: string,
  ): Promise<UserStats | undefined> {
    try {
      const [
        totalCourses,
        completedCourses,
        studyTimeSummary,
        detailedAnalytics,
      ] = await Promise.all([
        this.prisma.courseEnrollment.count({
          where: {
            userId,
            status: { in: [EnrollmentStatus.active, EnrollmentStatus.completed] },
          },
        }),
        this.prisma.courseEnrollment.count({
          where: { userId, status: EnrollmentStatus.completed },
        }),
        this.getStudyTimeSummary(userId),
        this.learningAnalyticsService
          .getDetailedLearningAnalytics(userId)
          .catch(() => undefined),
      ]);

      // Map from LearningAnalyticsService (authoritative gRPC data)
      const analytics = detailedAnalytics;

      return {
        userId,
        totalCourses,
        completedCourses,
        inProgressCourses: totalCourses - completedCourses,
        totalLearningPaths: analytics?.pathStats?.totalLearningPaths ?? null,
        completedLearningPaths:
          analytics?.pathStats?.completedLearningPaths ?? null,
        totalStudyTime: studyTimeSummary.totalMinutes,
        weeklyStudyTime: studyTimeSummary.weeklyStudyTime,
        averageCourseProgress:
          analytics?.courseStats?.averageCourseProgress ?? null,
        averagePathProgress: analytics?.pathStats?.averagePathProgress ?? null,
        sessionsThisWeek: studyTimeSummary.weeklySessionCount,
        averageSessionDuration: studyTimeSummary.averageSessionDuration,
        // Provide both keys for compatibility with frontend expectations
        streakDays: analytics?.userLearningSummary?.currentStreak ?? null,
        streak: analytics?.userLearningSummary?.currentStreak ?? null,
        engagementMetrics: analytics?.engagementMetrics ?? null,
        performanceMetrics: analytics?.performanceMetrics ?? null,
        analyticsAvailable: analytics !== undefined,
        progressTrends: (analytics?.progressTrends || []).map((trend: any) => ({
          ...trend,
          date: trend.date ? new Date(trend.date) : undefined,
          metadata:
            typeof trend.metadata === 'string'
              ? (() => {
                  try {
                    return JSON.parse(trend.metadata);
                  } catch {
                    return {};
                  }
                })()
              : trend.metadata,
        })),
      };
    } catch (error) {
      handleServiceError(error, this.logger, 'calculateUserStats');
      return undefined;
    }
  }

  async getPeerComparison(userId: string): Promise<any> {
    try {
      return await this.aiAnalyticsService.getPeerComparison(userId);
    } catch (error) {
      this.logger.error(
        `Error getting peer comparison for user ${userId}:`,
        error,
      );
      throw error;
    }
  }

  /**
   * Get user streak information (current and longest)
   */
  async getUserStreaks(
    userId: string,
    now: Date = new Date(),
  ): Promise<{
    userId: string;
    currentStreak: number;
    longestStreak: number;
    lastActivityDate: Date | null;
  }> {
    try {
      const learningActivities = await this.prisma.userActivity.findMany({
        where: {
          userId,
          type: {
            in: [
              UserActivityType.LEARNING,
              UserActivityType.QUIZ_ATTEMPT,
              UserActivityType.STUDY_SESSION,
              UserActivityType.FLASHCARD_REVIEW,
              UserActivityType.FLASHCARD_SESSION,
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });

      if (learningActivities.length === 0) {
        return {
          userId,
          currentStreak: 0,
          longestStreak: 0,
          lastActivityDate: null,
        };
      }

      const lastActivityDate = learningActivities[0].createdAt;
      const lastActivityDateLabel = lastActivityDate?.toDateString();
      this.logger.debug(
        `User ${userId} last activity label: ${lastActivityDateLabel ?? 'n/a'}`,
      );
      const { currentStreak, longestStreak } = calculateLearningStreaks(
        learningActivities.map((activity) => activity.createdAt),
        now,
      );

      return {
        userId,
        currentStreak,
        longestStreak,
        lastActivityDate,
      };
    } catch (error) {
      this.logger.error(`Error getting user streaks for ${userId}:`, error);
      throw error;
    }
  }

  async calculateUnitProgress(
    userId: string,
    unitId: string,
  ): Promise<{ progressPercentage: number; isCompleted: boolean }> {
    try {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: {
          topics: {
            where: { status: 'published' },
            select: { id: true, isMandatory: true },
          },
        },
      });
      if (!unit) {
        throw new NotFoundException(`Unit with ID ${unitId} not found`);
      }

      if (unit.topics.length) {
        const mandatoryTopics = unit.topics.filter((topic: any) => topic.isMandatory);
        const topicsToAggregate =
          mandatoryTopics.length > 0 ? mandatoryTopics : unit.topics;
        const topicProgress = await this.prisma.progress.findMany({
          where: {
            userId,
            topicId: { in: topicsToAggregate.map((topic: any) => topic.id) },
            materialId: null,
          },
          select: { topicId: true, status: true, progressPercentage: true, isCompleted: true },
        });
        const completedTopicIds = new Set(
          topicProgress
            .filter((progress) =>
              progress.isCompleted ||
              progress.status === ProgressStatus.completed ||
              progress.progressPercentage >= 100,
            )
            .map((progress) => progress.topicId)
            .filter((topicId): topicId is string => Boolean(topicId)),
        );
        const completedTopics = topicsToAggregate.filter((topic: any) =>
          completedTopicIds.has(topic.id),
        ).length;
        const progressPercentage = Math.round(
          (completedTopics / topicsToAggregate.length) * 100,
        );
        return {
          progressPercentage,
          isCompleted: completedTopics === topicsToAggregate.length,
        };
      }

      const [materialCount, completedMaterials] = await Promise.all([
        this.prisma.material.count({
          where: { unitId, status: 'published' },
        }),
        this.prisma.progress.count({
          where: { userId, material: { unitId }, isCompleted: true },
        }),
      ]);
      const progressPercentage = materialCount
        ? Math.round((completedMaterials / materialCount) * 100)
        : 0;
      return {
        progressPercentage,
        isCompleted: materialCount > 0 && completedMaterials === materialCount,
      };
    } catch (error) {
      this.logger.error(
        `Error calculating unit progress for ${unitId}:`,
        error,
      );
      throw error;
    }
  }

  private async writeUnitProgress(
    userId: string,
    unitId: string,
    courseId: string,
    update: Prisma.ProgressUpdateInput,
    create: Prisma.ProgressUncheckedCreateInput,
  ): Promise<void> {
    const existing = await this.prisma.progress.findFirst({
      where: { userId, topicId: null, materialId: null, unitId, courseId },
      orderBy: { updatedAt: 'desc' },
      select: { id: true },
    });

    if (existing) {
      await this.prisma.progress.update({
        where: { id: existing.id },
        data: update,
      });
    } else {
      await this.prisma.progress.create({ data: create });
    }
  }

  async trackUnitAccess(userId: string, unitId: string): Promise<void> {
    try {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: { courseId: true },
      });

      if (unit?.courseId) {
        const lastAccessedAt = new Date();
        await this.writeUnitProgress(
          userId,
          unitId,
          unit.courseId,
          { lastAccessedAt },
          {
            userId,
            topicId: null,
            materialId: null,
            unitId,
            courseId: unit.courseId,
            status: ProgressStatus.inProgress,
            progressPercentage: 0,
          },
        );
      }
    } catch (error) {
      this.logger.error(`Error tracking unit access for ${unitId}:`, error);
    }
  }

  async trackUnitCompletion(userId: string, unitId: string): Promise<void> {
    try {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: { courseId: true },
      });

      if (unit?.courseId) {
        const canonical = await this.calculateUnitProgress(userId, unitId);
        if (!canonical.isCompleted) {
          throw new BadRequestException(
            'Unit completion requires all applicable published topic/material evidence.',
          );
        }
        const completedAt = new Date();
        await this.writeUnitProgress(
          userId,
          unitId,
          unit.courseId,
          {
            status: ProgressStatus.completed,
            progressPercentage: 100,
            isCompleted: true,
            completedAt,
          },
          {
            userId,
            topicId: null,
            materialId: null,
            unitId,
            courseId: unit.courseId,
            status: ProgressStatus.completed,
            progressPercentage: 100,
            isCompleted: true,
          },
        );
      }
    } catch (error) {
      this.logger.error(`Error tracking unit completion for ${unitId}:`, error);
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
    }
  }

  /**
   * PERF-002: Calculate current competence considering time decay
   * Uses exponential decay model with 30-day half-life
   */
  async calculateCurrentCompetence(
    userId: string,
    topicId: string,
  ): Promise<{
    competence: number;
    decayFactor: number;
    daysSinceLastPractice: number;
  }> {
    const HALF_LIFE_DAYS = 30; // Competence halves every 30 days without practice
    const DECAY_CONSTANT = Math.log(2) / HALF_LIFE_DAYS;

    try {
      // Get user's latest quiz/assessment for this topic
      const latestAttempt = await this.prisma.quizAttempt.findFirst({
        where: {
          userId,
          quiz: {
            topicId,
          },
        },
        orderBy: {
          completedAt: 'desc',
        },
      });

      if (!latestAttempt || !latestAttempt.completedAt) {
        return {
          competence: 0,
          decayFactor: 1,
          daysSinceLastPractice: Infinity,
        };
      }

      const initialScore = latestAttempt.score ?? 0;
      const daysSince = Math.floor(
        (Date.now() - latestAttempt.completedAt.getTime()) /
          (1000 * 60 * 60 * 24),
      );

      // Exponential decay: competence = initialScore * e^(-λt)
      const decayFactor = Math.exp(-DECAY_CONSTANT * daysSince);
      const competence = initialScore * decayFactor;

      this.logger.debug('Competence calculated with decay', {
        userId,
        topicId,
        initialScore,
        daysSince,
        decayFactor,
        competence,
      });

      return {
        competence: Math.round(competence * 100) / 100,
        decayFactor: Math.round(decayFactor * 100) / 100,
        daysSinceLastPractice: daysSince,
      };
    } catch (error) {
      this.logger.error(
        `Error calculating competence decay for topic ${topicId}:`,
        error,
      );
      return { competence: 0, decayFactor: 1, daysSinceLastPractice: 0 };
    }
  }
}
