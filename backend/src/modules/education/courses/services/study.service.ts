import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import {
  Topic,
  StudySession,
  User,
  Progress,
  UserActivityType,
  GoalCategory,
  ProgressEntryType,
} from '@prisma/client';
import { BadRequestException } from '@nestjs/common/exceptions/bad-request.exception';
import { ProgressService } from '../services/progress.service';
import { LearningGoalsService } from './learning-goals.service';
import { getGoalTargetCriteria } from '../utils/learning-goal-progress';
import { StudyAnalyticsService } from '#modules/ai-analytics/services/study-analytics.service';
import { LearningAnalyticsService } from '#modules/ai-analytics/services/learning-analytics.service';
import { LearningRecommendation, StudyActivity, StudyStats } from '#common/dto';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';
import { Cron, CronExpression } from '@nestjs/schedule';

const INTERRUPTED_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const INTERRUPTED_SESSION_REASON =
  'Session expired after 24 hours without completion';
const MIN_VALID_DURATION_SECONDS = 60;
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const stringValue = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

@Injectable()
export class StudyService {
  private readonly logger = new Logger(StudyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly progressService: ProgressService,
    private readonly studyAnalyticsService: StudyAnalyticsService,
    private readonly learningAnalyticsService: LearningAnalyticsService,
    private readonly learningGoalsService: LearningGoalsService,
  ) {}

  async getTopicsByCategory(category: string): Promise<Topic[]> {
    if (!category) {
      throw new BadRequestException('Category is required');
    }

    return this.prisma.topic.findMany({
      where: { categoryId: category },
      include: {
        unit: {
          include: { materials: true },
        },
      },
    });
  }

  async getTopicProgress(
    userId: string,
    topicId: string,
  ): Promise<Progress | null> {
    return this.prisma.progress.findFirst({
      where: {
        userId,
        topicId,
      },
      include: { topic: true },
    });
  }

  async startStudySession(
    userId: string,
    context?: { type: 'course' | 'unit' | 'topic' | 'material'; id: string },
    topicId?: string, // Legacy support
    scheduledEventId?: string,
  ): Promise<StudySession> {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    let resolvedTopicId = topicId;
    let resolvedMaterialId: string | undefined;
    const metadata: any = {};

    if (context) {
      metadata.context = context;
      if (context.type === 'topic') {
        resolvedTopicId = context.id;
      } else if (context.type === 'material') {
        const material = await this.prisma.material.findUnique({
          where: { id: context.id },
          select: { topicId: true },
        });
        if (!material) throw new NotFoundException('Material not found');
        resolvedMaterialId = context.id;
        resolvedTopicId = material.topicId ?? resolvedTopicId;
      } else if (context.type === 'unit') {
        const unit = await this.prisma.unit.findUnique({
          where: { id: context.id },
          select: { id: true },
        });
        if (!unit) throw new NotFoundException('Unit not found');
        resolvedTopicId = await this.getNextTopicForUnit(userId, context.id);
      } else if (context.type === 'course') {
        const course = await this.prisma.course.findUnique({
          where: { id: context.id },
          select: { id: true },
        });
        if (!course) throw new NotFoundException('Course not found');
        resolvedTopicId = await this.getNextTopicForCourse(userId, context.id);
      }
    }

    if (resolvedTopicId) {
      const topic = await this.prisma.topic.findUnique({
        where: { id: resolvedTopicId },
        select: { id: true },
      });
      if (!topic) throw new NotFoundException('Topic not found');
    }

    if (scheduledEventId) {
      const scheduledEvent = await this.prisma.scheduleEvent.findFirst({
        where: {
          id: scheduledEventId,
          OR: [{ userId }, { userId: null }],
          type: 'study',
          completed: false,
          status: { notIn: ['completed', 'cancelled'] },
        },
      });
      if (!scheduledEvent) {
        throw new BadRequestException('Scheduled study event not found');
      }
      if (scheduledEvent.studySessionId) {
        throw new BadRequestException(
          'This scheduled study event is already in progress',
        );
      }
      if (scheduledEvent.topicId && resolvedTopicId && scheduledEvent.topicId !== resolvedTopicId) {
        throw new BadRequestException(
          'The study topic does not match the scheduled event.',
        );
      }
      if (scheduledEvent.unitId && context?.type === 'unit' && scheduledEvent.unitId !== context.id) {
        throw new BadRequestException(
          'The study unit does not match the scheduled event.',
        );
      }
      if (scheduledEvent.courseId && context?.type === 'course' && scheduledEvent.courseId !== context.id) {
        throw new BadRequestException(
          'The study course does not match the scheduled event.',
        );
      }
      metadata.scheduledEventId = scheduledEvent.id;
      metadata.goalId = scheduledEvent.goalId;
      metadata.courseId = scheduledEvent.courseId;
    }

    const sessionData = {
      userId,
      topicId: resolvedTopicId,
      materialId: resolvedMaterialId,
      startTime: new Date(),
      duration: 0,
      focusScore: 0,
      activities: [] as any,
      metadata,
    };

    if (scheduledEventId && typeof (this.prisma as any).$transaction === 'function') {
      return (this.prisma as any).$transaction(
        async (tx: any) => {
          const createdSession = await tx.studySession.create({ data: sessionData });
          const claimed = await tx.scheduleEvent.updateMany({
            where: {
              id: scheduledEventId,
              userId,
              studySessionId: null,
              completed: false,
              status: { notIn: ['completed', 'cancelled'] },
            },
            data: { studySessionId: createdSession.id },
          });
          if (claimed.count !== 1) {
            throw new BadRequestException(
              'This scheduled study event is already linked to a study session.',
            );
          }
          return createdSession;
        },
        { isolationLevel: 'Serializable' },
      );
    }

    const createdSession = await this.prisma.studySession.create({ data: sessionData });
    if (scheduledEventId) {
      await this.prisma.scheduleEvent.update({
        where: { id: scheduledEventId },
        data: { studySessionId: createdSession.id },
      });
    }
    return createdSession;
  }

  private async getNextTopicForUnit(
    userId: string,
    unitId: string,
  ): Promise<string | undefined> {
    // 1. Get all topics for the unit, ordered
    const topics = await this.prisma.topic.findMany({
      where: { unitId },
      orderBy: { order: 'asc' },
      select: { id: true },
    });

    this.logger.log(
      `Unit ${unitId} has ${topics.length} topics: ${topics.map((t) => t.id).join(', ')}`,
    );

    if (!topics.length) {
      this.logger.warn(
        `No topics found for unit ${unitId}, returning undefined`,
      );
      return undefined;
    }

    // 2. Get progress for these topics
    const topicIds = topics.map((t) => t.id);
    const progress = await this.prisma.progress.findMany({
      where: {
        userId,
        topicId: { in: topicIds },
      },
      select: { topicId: true, quizScores: true },
    });

    // 3. Resume from the first topic whose mastery quiz has not unlocked progression.
    const completedSet = new Set(
      progress
        .filter((record) => {
          const quizScores = record.quizScores as Record<
            string,
            unknown
          > | null;
          return quizScores?.nextTopicUnlocked === true;
        })
        .map((record) => record.topicId),
    );
    const nextTopic = topics.find((t) => !completedSet.has(t.id));
    const result = nextTopic?.id || topics[0]?.id;

    this.logger.log(`getNextTopicForUnit returning: ${result}`);
    return result;
  }

  async recordFocusEvent(
    userId: string,
    sessionId: string,
    event: { type: 'gained' | 'lost'; timestamp: Date },
  ): Promise<void> {
    const session = await this.prisma.studySession.findFirst({
      where: { id: sessionId, userId },
      select: { activities: true },
    });

    if (!session) {
      throw new NotFoundException('Study session not found');
    }

    const activities = (session.activities as any[]) || [];
    activities.push({
      type: 'focus_change',
      status: event.type,
      timestamp: event.timestamp || new Date(),
    });

    await this.prisma.studySession.update({
      where: { id: sessionId },
      data: { activities: activities as any },
    });
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async expireInterruptedSessions(): Promise<void> {
    const now = new Date();
    const result = await this.reconcileInterruptedSessions(now);
    if (result.count > 0) {
      this.logger.warn(`Expired ${result.count} interrupted study session(s)`);
    }
  }

  private reconcileInterruptedSessions(
    now: Date,
    userId?: string,
  ): Promise<{ count: number }> {
    return this.prisma.studySession.updateMany({
      where: {
        ...(userId ? { userId } : {}),
        endTime: null,
        startTime: {
          lte: new Date(now.getTime() - INTERRUPTED_SESSION_TTL_MS),
        },
      },
      data: {
        endTime: now,
        duration: 0,
        isValid: false,
        invalidReason: INTERRUPTED_SESSION_REASON,
      },
    });
  }

  private async getNextTopicForCourse(
    userId: string,
    courseId: string,
  ): Promise<string | undefined> {
    // 1. Get all units for course
    const units = await this.prisma.unit.findMany({
      where: { courseId },
      orderBy: { order: 'asc' },
      select: { id: true },
    });

    this.logger.log(
      `getNextTopicForCourse: Course ${courseId} has ${units.length} units`,
    );

    for (const unit of units) {
      const unitProgress = await this.progressService.calculateUnitProgress(
        userId,
        unit.id,
      );

      if (!unitProgress.isCompleted) {
        // This unit is not fully done, check its topics
        this.logger.log(`Unit ${unit.id} not complete, checking topics`);
        const topicId = await this.getNextTopicForUnit(userId, unit.id);
        if (topicId) {
          this.logger.log(`Found topic ${topicId} in unit ${unit.id}`);
          return topicId;
        }
      }
    }

    // If all units done, return first topic of first unit (Review mode)
    if (units.length > 0) {
      this.logger.log(
        `All units complete, returning first topic of first unit`,
      );
      return this.getNextTopicForUnit(userId, units[0].id);
    }

    this.logger.warn(`No topics found for course ${courseId}`);
    return undefined;
  }

  async endStudySession(
    userId: string,
    sessionId: string,
    activities: StudyActivity[],
    notes?: string,
    durationSeconds?: number,
    pausedDurationSeconds?: number,
  ): Promise<StudySession> {
    const session = await this.prisma.studySession.findFirst({
      where: { id: sessionId, userId },
      include: { user: true, topic: { include: { unit: true } } },
    });

    if (!session) throw new NotFoundException('Study session not found');
    if (session.endTime) {
      return this.prisma.studySession.findUniqueOrThrow({
        where: { id: session.id },
      });
    }

    const endTime = new Date();
    const expirationCutoff = new Date(
      endTime.getTime() - INTERRUPTED_SESSION_TTL_MS,
    );
    if (session.startTime <= expirationCutoff) {
      await this.reconcileInterruptedSessions(endTime, userId);
      throw new BadRequestException(INTERRUPTED_SESSION_REASON);
    }

    const wallDurationSeconds = Math.max(
      0,
      (endTime.getTime() - session.startTime.getTime()) / 1000,
    );
    const intentionalPauseSeconds =
      typeof pausedDurationSeconds === 'number' &&
      Number.isFinite(pausedDurationSeconds)
        ? Math.min(Math.max(0, pausedDurationSeconds), wallDurationSeconds)
        : 0;
    const unpausedDurationSeconds = Math.max(
      0,
      wallDurationSeconds - intentionalPauseSeconds,
    );
    const activeDurationSeconds =
      typeof durationSeconds === 'number' && Number.isFinite(durationSeconds)
        ? Math.min(Math.max(0, durationSeconds), unpausedDurationSeconds)
        : 0;
    const duration = Math.round(activeDurationSeconds / 60);

    const focusScore =
      unpausedDurationSeconds > 0
        ? Math.min(
            100,
            Math.round((activeDurationSeconds / unpausedDurationSeconds) * 100),
          )
        : 0;

    // SESS-001: Session outcome tracking
    const quizActivities = (activities as any[]).filter(
      (a) => a?.type === 'quiz',
    );
    const quizAttemptIds: string[] = quizActivities
      .map((a) => a?.attemptId)
      .filter(Boolean);

    const isValid = activeDurationSeconds >= MIN_VALID_DURATION_SECONDS;
    const invalidReason = isValid
      ? null
      : 'Session too short (less than 1 minute of active study)';

    // LearningGain: focus score improvement relative to baseline (0.5 expected)
    const learningGain = isValid
      ? Math.max(0, (focusScore - 50) / 50) // Normalized 0–1 relative to 50% baseline
      : 0;

    const courseId = session.topic?.unit.courseId;
    const materialsCovered = activities
      .map((activity) => activity.metadata?.materialId)
      .filter((id): id is string => typeof id === 'string');
    const clinicalCasesCompleted = activities
      .map((activity) => activity.metadata?.caseId)
      .filter((id): id is string => typeof id === 'string');
    const endedSession = await this.prisma.$transaction(async (tx) => {
      const updateResult = await tx.studySession.updateMany({
        where: {
          id: sessionId,
          userId,
          endTime: null,
          startTime: { gt: expirationCutoff },
        },
        data: {
          endTime,
          duration,
          notes,
          activities: activities as any,
          focusScore,
          isValid,
          invalidReason,
          learningGain,
          quizAttemptIds,
        },
      });
      if (updateResult.count === 0) return null;
      const updatedSession = await tx.studySession.findUniqueOrThrow({
        where: { id: sessionId },
      });

      if (isValid) {
        await tx.userActivity.upsert({
          where: { sourceKey: `study-session:${session.id}` },
          create: {
            userId: session.userId,
            sourceKey: `study-session:${session.id}`,
            type: UserActivityType.STUDY_SESSION,
            description: `Completed a ${duration}-minute study session`,
            details: {
              studySessionId: session.id,
              topicId: session.topicId,
              materialId: session.materialId,
              durationMinutes: duration,
            },
            createdAt: endTime,
          },
          update: {},
        });
      }

      if (isValid) {
        const sessionMetadata = asRecord(session.metadata);
        const goalId = stringValue(sessionMetadata.goalId);
        await writeApplicationOutboxEvent(tx, {
          eventType: 'user.study.session',
          aggregateId: sessionId,
          dedupeKey: `study-session-completed:${sessionId}`,
          payload: {
            userId: session.userId,
            sessionData: {
              studySessionId: session.id,
              ...(goalId ? { goalId } : {}),
              durationMinutes: duration,
              materialsCovered,
              coursesCovered: courseId ? [courseId] : [],
              assessmentsCompleted: [],
              clinicalCasesCompleted,
            },
          },
        });
      }

      return updatedSession;
    });
    if (!endedSession) {
      await this.reconcileInterruptedSessions(endTime, userId);
      const currentSession = await this.prisma.studySession.findUniqueOrThrow({
        where: { id: sessionId },
      });
      if (currentSession.invalidReason === INTERRUPTED_SESSION_REASON) {
        throw new BadRequestException(INTERRUPTED_SESSION_REASON);
      }
      return currentSession;
    }
    await this.syncScheduledStudySession(
      userId,
      session,
      endedSession,
      courseId,
      duration,
      isValid,
    );
    await this.progressService.invalidateUserProgressCache(userId);
    return endedSession;
  }

  private async syncScheduledStudySession(
    userId: string,
    session: StudySession,
    endedSession: StudySession,
    courseId: string | undefined,
    durationMinutes: number,
    isValid: boolean,
  ): Promise<void> {
    if (
      typeof this.prisma.scheduleEvent?.findFirst !== 'function' ||
      typeof this.prisma.scheduleEvent?.update !== 'function'
    ) {
      return;
    }
    const sessionMetadata =
      session.metadata && typeof session.metadata === 'object'
        ? (session.metadata as Record<string, unknown>)
        : {};
    const scheduledEventId =
      typeof sessionMetadata.scheduledEventId === 'string'
        ? sessionMetadata.scheduledEventId
        : undefined;

    const scheduledEvent = scheduledEventId
      ? await this.prisma.scheduleEvent.findFirst({
          where: {
            id: scheduledEventId,
            userId,
            OR: [{ studySessionId: session.id }, { studySessionId: null }],
          },
        })
      : await this.prisma.scheduleEvent.findFirst({
          where: { studySessionId: session.id, userId },
        });
    if (!scheduledEvent) return;

    await this.prisma.scheduleEvent.update({
      where: { id: scheduledEvent.id },
      data: {
        studySessionId: session.id,
        completed: isValid,
        status: isValid ? 'completed' : 'pending',
      },
    });

    if (!isValid || durationMinutes <= 0) return;
    const goalId =
      scheduledEvent.goalId ??
      (typeof sessionMetadata.goalId === 'string'
        ? sessionMetadata.goalId
        : undefined);
    if (goalId) {
      const goal = await this.prisma.learningGoal.findFirst({
        where: { id: goalId, userId },
      });
      if (goal && goal.category === GoalCategory.study_time) {
        const currentValue =
          Number(getGoalTargetCriteria(goal.metadata).currentValue) || 0;
        await this.learningGoalsService.addProgressEntry(goal.id, userId, {
          entryType: ProgressEntryType.automatic,
          progressValue: currentValue + durationMinutes,
          notes: `Scheduled study session completed: ${endedSession.id}`,
          idempotencyKey: `goal:${goal.id}:study-session:${endedSession.id}`,
          metadata: {
            source: 'scheduled_study_session',
            courseId,
            studySessionId: endedSession.id,
            scheduledEventId: scheduledEvent.id,
          },
        });
      }
    }
  }

  async getScheduleAnalytics(
    userId: string,
    startDate?: Date,
    endDate?: Date,
  ): Promise<{
    scheduledSessions: number;
    eligibleSessions: number;
    futureSessions: number;
    completedSessions: number;
    missedSessions: number;
    cancelledSessions: number;
    completionRate: number;
    plannedMinutes: number;
    futurePlannedMinutes: number;
    actualMinutes: number;
    matchedActualMinutes: number;
    unscheduledActualMinutes: number;
    goalLinkedSessions: number;
  }> {
    if (
      (startDate && Number.isNaN(startDate.getTime())) ||
      (endDate && Number.isNaN(endDate.getTime())) ||
      (startDate && endDate && endDate < startDate)
    ) {
      throw new BadRequestException(
        'A valid schedule analytics range is required',
      );
    }
    const now = new Date();
    const rangeStart =
      startDate ?? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const rangeEnd = endDate ?? now;

    const [events, sessions] = await Promise.all([
      this.prisma.scheduleEvent.findMany({
        where: {
          userId,
          type: 'study',
          date: { gte: rangeStart, lte: rangeEnd },
        },
        select: {
          id: true,
          date: true,
          endDate: true,
          completed: true,
          status: true,
          goalId: true,
        },
      }),
      this.prisma.studySession.findMany({
        where: {
          userId,
          isValid: true,
          endTime: { not: null, gte: rangeStart, lte: rangeEnd },
        },
        select: { id: true, duration: true, metadata: true },
      }),
    ]);

    const cancelledSessions = events.filter(
      (event) => event.status === 'cancelled',
    ).length;
    const validEvents = events.filter(
      (event) => event.status !== 'cancelled',
    );
    const scheduledSessions = validEvents.length;
    const eligibleEvents = validEvents.filter(
      (event) =>
        event.completed ||
        event.status === 'completed' ||
        event.endDate <= now,
    );
    const futureEvents = validEvents.filter(
      (event) =>
        !event.completed &&
        event.status !== 'completed' &&
        event.endDate > now,
    );
    const eligibleSessions = eligibleEvents.length;
    const futureSessions = futureEvents.length;
    const completedSessions = eligibleEvents.filter(
      (event) => event.completed || event.status === 'completed',
    ).length;
    const missedSessions = eligibleEvents.filter(
      (event) =>
        !event.completed &&
        event.status !== 'cancelled' &&
        event.status !== 'completed',
    ).length;
    const plannedMinutes = eligibleEvents.reduce(
      (total, event) =>
        total +
        Math.max(
          0,
          Math.round((event.endDate.getTime() - event.date.getTime()) / 60000),
        ),
      0,
    );
    const futurePlannedMinutes = futureEvents.reduce(
      (total, event) =>
        total +
        Math.max(
          0,
          Math.round((event.endDate.getTime() - event.date.getTime()) / 60000),
        ),
      0,
    );
    const matchedEventIds = new Set(validEvents.map((event) => event.id));
    let matchedActualMinutes = 0;
    let actualMinutes = 0;
    for (const session of sessions) {
      const duration = Math.max(0, session.duration ?? 0);
      actualMinutes += duration;
      const metadata =
        session.metadata && typeof session.metadata === 'object'
          ? (session.metadata as Record<string, unknown>)
          : {};
      const scheduledEventId =
        typeof metadata.scheduledEventId === 'string'
          ? metadata.scheduledEventId
          : null;
      if (scheduledEventId && matchedEventIds.has(scheduledEventId)) {
        matchedActualMinutes += duration;
      }
    }
    const unscheduledActualMinutes = Math.max(
      0,
      actualMinutes - matchedActualMinutes,
    );
    const goalLinkedSessions = validEvents.filter((event) => !!event.goalId).length;
    const completionRate =
      eligibleSessions > 0
        ? Math.round((completedSessions / eligibleSessions) * 100)
        : 0;

    return {
      scheduledSessions,
      eligibleSessions,
      futureSessions,
      completedSessions,
      missedSessions,
      cancelledSessions,
      completionRate,
      plannedMinutes,
      futurePlannedMinutes,
      actualMinutes,
      matchedActualMinutes,
      unscheduledActualMinutes,
      goalLinkedSessions,
    };
  }

  async getStudyStats(userId: string): Promise<StudyStats> {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    const completedSessionWhere = {
      userId,
      isValid: true,
      endTime: { not: null },
      duration: { gte: 0 },
    };
    const [totalTimeResult, totalSessions, assessmentAttempts] = await Promise.all([
      this.prisma.studySession.aggregate({
        where: completedSessionWhere,
        _sum: { duration: true },
      }),
      this.prisma.studySession.count({
        where: completedSessionWhere,
      }),
      this.prisma.quizAttempt.findMany({
        where: { userId, completedAt: { not: null } },
        select: { percentage: true },
      }),
    ]);

    const averageScore = assessmentAttempts.length > 0
      ? assessmentAttempts.reduce((sum, attempt) => sum + (attempt.percentage ?? 0), 0) /
        assessmentAttempts.length
      : 0;

    return {
      totalTime: totalTimeResult._sum.duration || 0,
      coursesStudied: totalSessions,
      assessmentsCompleted: assessmentAttempts.length,
      averageScore,
    };
  }

  async getUserSessions(
    userId: string,
    options?: {
      courseId?: string;
      startDate?: Date;
      endDate?: Date;
      period?: string;
    },
  ): Promise<StudySession[]> {
    const where: any = { userId };

    if (options?.courseId) {
      where.OR = [
        { topic: { is: { unit: { is: { courseId: options.courseId } } } } },
        { material: { is: { unit: { is: { courseId: options.courseId } } } } },
        {
          material: {
            is: {
              topic: {
                is: { unit: { is: { courseId: options.courseId } } },
              },
            },
          },
        },
      ];
    }

    if (options?.startDate || options?.endDate) {
      where.startTime = {};
      if (options.startDate) {
        where.startTime.gte = options.startDate;
      }
      if (options.endDate) {
        where.startTime.lte = options.endDate;
      }
    }

    return this.prisma.studySession.findMany({
      where,
      orderBy: { startTime: 'desc' },
      take: 50,
    });
  }

  async getLegacyStudyStatistics(
    userId: string,
    period: 'week' | 'month' | 'year' = 'month',
  ): Promise<any> {
    const now = new Date();
    const startDate = new Date(now);
    if (period === 'week') {
      startDate.setDate(startDate.getDate() - 6);
    } else if (period === 'month') {
      startDate.setMonth(startDate.getMonth() - 1);
    } else {
      startDate.setFullYear(startDate.getFullYear() - 1);
    }
    startDate.setHours(0, 0, 0, 0);

    const summary = await this.prisma.studySession.aggregate({
      where: {
        userId,
        isValid: true,
        endTime: { not: null },
        duration: { gte: 0 },
        startTime: { gte: startDate, lte: now },
      },
      _sum: { duration: true },
      _avg: { duration: true, focusScore: true },
      _count: { id: true },
    });
    const totalSessions = summary._count.id;
    const totalMinutes = summary._sum.duration ?? 0;
    const totalHours = Math.round((totalMinutes / 60) * 10) / 10;
    const avgSessionLength = Math.round((summary._avg.duration ?? 0) * 10) / 10;
    const avgFocusScore = Math.round(summary._avg.focusScore ?? 0);

    return {
      totalSessions,
      totalHours,
      avgSessionLength,
      avgFocusScore: Math.round(avgFocusScore),
      period,
    };
  }

  async trackActivity(
    user: User,
    activity: { type: string; duration: number; score?: number },
  ): Promise<void> {
    await this.prisma.progress.create({
      data: {
        userId: user.id,
        topicId: activity.type, // Assumes activity.type is a valid topic ID
        completionPercentage: 0,
        timeSpent: activity.duration,
        isCompleted: false,
        streakDays: 0,
        lastStudiedAt: new Date(),
        quizScores: activity.score
          ? [
              {
                quizId: activity.type,
                score: activity.score,
                date: new Date(),
              } as any,
            ]
          : [],
      },
    });
  }

  async getRecommendations(userId: string): Promise<LearningRecommendation[]> {
    // Get learning path recommendations from analytics
    const pathRecs =
      await this.learningAnalyticsService.getPathRecommendations(userId);

    // Map to LearningRecommendation interface
    return pathRecs.map((rec) => ({
      type: 'course', // Assuming paths map to courses/paths in UI
      id: rec.pathId,
      title: 'Recommended Learning Path', // Title would ideally come from DB lookup
      action: 'Start Path',
      reason: rec.reasons[0] || 'Recommended based on your study history',
      priority: Math.round(rec.score * 100),
    }));
  }

  async getDueReviews(userId: string) {
    return this.studyAnalyticsService.getDueCards(userId);
  }

  async getFocusRecommendations(userId: string) {
    return this.studyAnalyticsService.getFocusRecommendations(userId);
  }

  async getDeadlines(userId: string) {
    const now = new Date();
    const utcStartOfToday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );

    // 1. Fetch system deadlines (Exams, Assignments)
    const systemDeadlines = await this.prisma.deadline.findMany({
      where: {
        userId,
        completed: false,
        dueDate: { gte: utcStartOfToday },
      },
      include: {
        course: { select: { title: true } },
      },
    });

    // 2. Fetch user learning goals (Milestones)
    const goalDeadlines = await this.prisma.learningGoal.findMany({
      where: {
        userId,
        targetDate: { gte: utcStartOfToday },
        status: {
          notIn: ['completed', 'skipped', 'dropped', 'reviewed'],
        },
      },
      include: {
        course: { select: { title: true } },
      },
    });
    const canonicalGoalIds = new Set(
      goalDeadlines.map((goal) => goal.id),
    );
    const systemDeadlineIds = new Set(
      systemDeadlines.map((deadline) => deadline.id),
    );
    const systemDeadlineSourceKeys = new Set(
      systemDeadlines
        .map((deadline) => deadline.sourceKey)
        .filter((sourceKey): sourceKey is string => Boolean(sourceKey)),
    );

    // 2.5 Fetch schedule events (study sessions, exams)
    const scheduleEvents = await this.prisma.scheduleEvent.findMany({
      where: {
        userId,
        date: { gte: now },
        status: { notIn: ['completed', 'cancelled'] },
        completed: false,
      },
      include: {
        course: { select: { title: true } },
      },
    });
    const visibleScheduleEvents = scheduleEvents.filter((event) => {
      const metadata = event.metadata;
      const metadataRecord =
        metadata && typeof metadata === 'object' && !Array.isArray(metadata)
          ? (metadata as Record<string, unknown>)
          : null;

      if (
        event.goalId !== null &&
        canonicalGoalIds.has(event.goalId)
      ) {
        return false;
      }
      if (
        typeof metadataRecord?.goalId === 'string' &&
        canonicalGoalIds.has(metadataRecord.goalId)
      ) {
        return false;
      }
      if (metadataRecord?.createdFromGoal === true) return false;
      if (
        typeof metadataRecord?.deadlineId === 'string' &&
        systemDeadlineIds.has(metadataRecord.deadlineId)
      ) {
        return false;
      }
      return !(
        event.sourceKey &&
        systemDeadlineSourceKeys.has(event.sourceKey)
      );
    });

    // 3. Normalize and Merge
    const combined = [
      ...systemDeadlines.map((d) => ({
        id: d.id,
        title: d.title,
        dueDate: d.dueDate,
        type: (d.metadata as any)?.type || 'deadline', // use metadata type if available
        courseId: d.courseId,
        course: d.course?.title || 'General',
        priority: d.priority || 'medium',
      })),
      ...goalDeadlines.map((g) => ({
        id: g.id,
        title: g.title,
        dueDate: g.targetDate,
        type: 'goal',
        courseId: g.courseId,
        course: g.course?.title || 'General Learning',
        priority: g.priority ? String(g.priority) : 'medium',
      })),
      ...visibleScheduleEvents.map((e) => ({
        id: e.id,
        title: e.title,
        dueDate: e.date,
        type: e.type || 'schedule',
        courseId: e.courseId,
        course: e.course?.title || 'Academic',
        metadata: e.metadata,
        priority:
          e.priority === 3 ? 'high' : e.priority === 2 ? 'medium' : 'low',
      })),
    ];

    // 4. Sort by date ascending
    return combined.sort(
      (a, b) =>
        new Date(a.dueDate || 0).getTime() - new Date(b.dueDate || 0).getTime(),
    );
  }

  async getResumePoint(userId: string, courseId: string) {
    const topicId = await this.getNextTopicForCourse(userId, courseId);

    if (!topicId) {
      // Course likely complete or empty. Return generic info.
      this.logger.log(
        `No topic found for course ${courseId}, returning completed`,
      );
      return { completed: true, message: 'Course completed!' };
    }

    this.logger.log(`getResumePoint: topicId=${topicId}`);

    const topic = await this.prisma.topic.findUnique({
      where: { id: topicId },
      include: { unit: true },
    });

    if (!topic) {
      this.logger.error(`Topic ${topicId} not found in database`);
      return { completed: true, message: 'Course completed!' };
    }

    const result = {
      type: 'topic',
      id: topicId,
      title: topic?.name,
      unitId: topic?.unitId,
      unitTitle: topic?.unit?.name,
    };

    this.logger.log(`getResumePoint returning: ${JSON.stringify(result)}`);
    return result;
  }
}
