// src/modules/learning/services/learning-path-events.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { getErrorMessage, getErrorStack } from '#common/utils/error.utils';
import { LearningPathIntegrationService } from './learning-path-integration.service';
import { ProgressData } from '#common/dto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { UnitCompletedEvent } from '../events/unit-completed.event';

@Injectable()
export class LearningPathEventsService {
  private readonly logger = new Logger(LearningPathEventsService.name);

  constructor(
    private readonly integrationService: LearningPathIntegrationService,
    private readonly prisma: PrismaService,
  ) {}

  private async resolveGoalScheduleEvent(
    userId: string,
    goalId: string,
  ) {
    return this.prisma.scheduleEvent.findFirst({
      where: {
        userId,
        metadata: {
          path: ['goalId'],
          equals: goalId,
        },
      },
    });
  }

  private async resolveMilestoneScheduleEvent(
    userId: string,
    milestoneId: string,
  ) {
    return this.prisma.scheduleEvent.findFirst({
      where: {
        userId,
        metadata: {
          path: ['milestoneId'],
          equals: milestoneId,
        },
      },
    });
  }

  @OnEvent('course.progress.updated')
  async handleCourseProgressUpdated(payload: {
    userId: string;
    courseId: string;
    progressData: ProgressData;
  }) {
    this.logger.log(
      `Handling course progress update for user ${payload.userId}, course ${payload.courseId}`,
    );

    try {
      await this.integrationService.syncCourseProgress(
        payload.userId,
        payload.courseId,
        payload.progressData,
      );
    } catch (error) {
      this.logger.error(
        `Error handling course progress update: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('unit.completed')
  async handleUnitCompleted(event: UnitCompletedEvent) {
    try {
      await this.integrationService.syncUnitCompletion(
        event.userId,
        event.unitId,
        event.completedAt,
      );
    } catch (error) {
      this.logger.error(
        `Error handling completed unit ${event.unitId}: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
    }
  }

  @OnEvent('learning-path.completed')
  async handleLearningPathCompleted(payload: {
    userId: string;
    learningPathId: string;
    completionData: { completedAt?: Date | string | null };
  }) {
    try {
      const completionTimestamp = payload.completionData.completedAt;
      const completedAt =
        completionTimestamp instanceof Date
          ? completionTimestamp
          : completionTimestamp
            ? new Date(completionTimestamp)
            : new Date();
      await this.integrationService.syncLearningPathCompletion(
        payload.userId,
        payload.learningPathId,
        completedAt,
      );
    } catch (error) {
      this.logger.error(
        `Error syncing goals for completed learning path ${payload.learningPathId}: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('learning-path.progress.updated')
  async handleLearningPathProgressUpdated(payload: {
    userId: string;
    learningPathId: string;
    progressPercentage: number;
  }) {
    try {
      await this.integrationService.syncLearningPathProgress(
        payload.userId,
        payload.learningPathId,
        payload.progressPercentage,
      );
    } catch (error) {
      this.logger.error(
        `Error syncing goals for learning path ${payload.learningPathId}: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('course.completed')
  async handleCourseCompleted(payload: {
    userId: string;
    courseId: string;
    completionData: Partial<ProgressData>;
  }) {
    this.logger.log(
      `Handling course completion for user ${payload.userId}, course ${payload.courseId}`,
    );

    try {
      await this.integrationService.syncCourseProgress(
        payload.userId,
        payload.courseId,
        {
          ...payload.completionData,
          status: 'completed',
          completedItems: 1,
          totalItems: 1,
          percentage: 100,
        },
      );
    } catch (error) {
      this.logger.error(
        `Error handling course completion: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('course.enrolled')
  async handleCourseEnrolled(payload: {
    userId: string;
    courseId: string;
    enrollmentData: Prisma.JsonObject;
  }) {
    this.logger.log(
      `Handling course enrollment for user ${payload.userId}, course ${payload.courseId}`,
    );

    try {
      await this.integrationService.autoEnrollInRecommendedPaths(
        payload.userId,
        payload.courseId,
      );
    } catch (error) {
      this.logger.error(
        `Error handling course enrollment: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('assessment.completed')
  async handleAssessmentCompleted(payload: {
    userId: string;
    assessmentId: string;
    attemptData: Prisma.JsonObject;
  }) {
    this.logger.log(
      `Handling assessment completion for user ${payload.userId}, assessment ${payload.assessmentId}`,
    );

    try {
      await this.integrationService.syncAssessmentResults(
        payload.userId,
        payload.assessmentId,
        payload.attemptData,
      );
    } catch (error) {
      this.logger.error(
        `Error handling assessment completion: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('clinical-case.completed')
  async handleClinicalCaseCompleted(payload: {
    userId: string;
    caseId: string;
    attemptData: Prisma.JsonObject;
  }) {
    this.logger.log(
      `Handling clinical case completion for user ${payload.userId}, case ${payload.caseId}`,
    );

    try {
      await this.integrationService.syncClinicalCaseCompletion(
        payload.userId,
        payload.caseId,
        payload.attemptData,
      );
    } catch (error) {
      this.logger.error(
        `Error handling clinical case completion: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('learning-path.enrolled')
  async handleLearningPathEnrolled(payload: {
    userId: string;
    pathId: string;
    enrollmentData: Prisma.JsonObject;
  }) {
    this.logger.log(
      `Handling learning path enrollment for user ${payload.userId}, path ${payload.pathId}`,
    );

    try {
      await this.integrationService.createGoalsFromPathMilestones(
        payload.userId,
        payload.pathId,
      );
    } catch (error) {
      this.logger.error(
        `Error handling learning path enrollment: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('integration.milestone-achieved')
  async handleMilestoneAchieved(payload: {
    userId: string;
    pathId: string;
    milestoneId: string;
    achievedAt?: Date | string;
  }) {
    this.logger.log(
      `Handling milestone achievement for user ${payload.userId}, milestone ${payload.milestoneId}`,
    );

    try {
      await this.integrationService.syncMilestoneAchievement(
        payload.userId,
        payload.milestoneId,
      );

      const milestoneEvent = await this.resolveMilestoneScheduleEvent(
        payload.userId,
        payload.milestoneId,
      );

      if (milestoneEvent) {
        const achievedAt =
          payload.achievedAt instanceof Date
            ? payload.achievedAt
            : new Date(payload.achievedAt ?? Date.now());
        await this.prisma.scheduleEvent.update({
          where: { id: milestoneEvent.id },
          data: {
            completed: true,
            status: 'completed',
            metadata: {
              ...(milestoneEvent.metadata as Prisma.JsonObject | null),
              achievedAt: achievedAt.toISOString(),
            },
          },
        });
      }
    } catch (error) {
      this.logger.error(
        `Error handling milestone achievement: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }

  @OnEvent('learning-goal.completed')
  async handleGoalCompleted(payload: {
    userId: string;
    goalId: string;
    completionData: Prisma.JsonObject;
  }) {
    this.logger.log(
      `Handling goal completion for user ${payload.userId}, goal ${payload.goalId}`,
    );

    try {
      const goal = await this.prisma.learningGoal.findUnique({
        where: { id: payload.goalId },
        select: { title: true, targetDate: true },
      });

      if (!goal) {
        return;
      }

      const scheduleEvent = await this.resolveGoalScheduleEvent(
        payload.userId,
        payload.goalId,
      );

      if (scheduleEvent) {
        await this.prisma.scheduleEvent.update({
          where: { id: scheduleEvent.id },
          data: {
            completed: true,
            status: 'completed',
            metadata: {
              ...(scheduleEvent.metadata as Prisma.JsonObject | null),
              completedAt: (payload.completionData?.completedAt as Date | string | undefined)?.toString?.() ?? new Date().toISOString(),
            },
          },
        });
      }
    } catch (error) {
      this.logger.error(
        `Error handling goal completion: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
    }
  }

  @OnEvent('user.study.session')
  async handleStudySession(payload: {
    userId: string;
    sessionData: {
      studySessionId?: string;
      goalId?: string;
      durationMinutes: number;
      materialsCovered: string[];
      coursesCovered: string[];
      assessmentsCompleted: string[];
      clinicalCasesCompleted: string[];
    };
  }) {
    this.logger.log(`Handling study session for user ${payload.userId}`);

    try {
      const { sessionData } = payload;
      const sourceId = sessionData.studySessionId
        ? `study-session:${sessionData.studySessionId}`
        : undefined;

      if (sessionData.goalId && sessionData.studySessionId) {
        await this.integrationService.syncStudyTimeGoalFromSession(
          payload.userId,
          sessionData.goalId,
          sessionData.studySessionId,
          sessionData.durationMinutes,
        );
      }

      for (const courseId of sessionData.coursesCovered || []) {
        await this.integrationService.syncCourseProgress(
          payload.userId,
          courseId,
          {
            timeSpentMinutes: sessionData.durationMinutes,
            completedItems: 0,
            totalItems: 0,
            percentage: 0,
            sourceId,
          },
        );
      }

      for (const assessmentId of sessionData.assessmentsCompleted || []) {
        await this.integrationService.syncAssessmentResults(
          payload.userId,
          assessmentId,
          {
            completed: true,
            timeSpentMinutes: sessionData.durationMinutes,
            completedItems: 1,
            totalItems: 1,
            percentage: 100,
            sourceId,
          },
        );
      }

      for (const caseId of sessionData.clinicalCasesCompleted || []) {
        await this.integrationService.syncClinicalCaseCompletion(
          payload.userId,
          caseId,
          {
            completed: true,
            timeSpentMinutes: sessionData.durationMinutes,
            completedItems: 1,
            totalItems: 1,
            percentage: 100,
            sourceId,
          },
        );
      }
    } catch (error) {
      this.logger.error(
        `Error handling study session: ${getErrorMessage(error)}`,
        getErrorStack(error),
      );
      throw error;
    }
  }
}
