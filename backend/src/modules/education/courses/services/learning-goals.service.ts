// src/modules/learning/services/learning-goals.service.ts
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import {
  Prisma,
  ProgressStatus,
  LearningGoal,
  LearningGoalProgress,
  GoalCategory,
  GoalPriority,
  GoalStatus,
  GoalLifecycleStatus,
  GoalType,
  ProgressEntryType,
} from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  GoalFiltersDto,
  CreateLearningGoalDto,
  RecommendedGoalDto,
  RecommendedGoalsResponseDto,
  GoalRecommendationSource,
  LearningGoalWithMilestones,
  Milestone,
} from '../../../../common/dto/learning-goals.dto';
import { PeerProgress } from '#common/dto/progress.dto';
import { getErrorMessage } from '#common/utils/error.utils';
import { LearningAnalyticsService } from '../../../ai-analytics/services/learning-analytics.service';
import { NotificationsService } from '#modules/engagement-communication/services/notifications.service';
import { normalizeCareerStage } from '#common/constants/career-stages';
import { calculateLearningStreaks } from '../utils/learning-streak';
import { evaluateLearningPathEligibility } from '#common/utils/learning-path-eligibility';
import {
  getGoalTargetCriteria,
  goalAllowsProgressEntry,
} from '../utils/learning-goal-progress';

@Injectable()
export class LearningGoalsService {
  private readonly logger = new Logger(LearningGoalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
    private readonly learningAnalyticsService: LearningAnalyticsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private async invalidateGoalAnalytics(userId: string): Promise<void> {
    try {
      if (this.learningAnalyticsService?.invalidateUserCaches) {
        await this.learningAnalyticsService.invalidateUserCaches(userId);
      }
    } catch (error) {
      (this.logger as Logger | undefined)?.warn(
        `Goal analytics cache invalidation failed: ${getErrorMessage(error)}`,
      );
    }
  }

  private mapPriorityToNumber(priority: GoalPriority): number {
    switch (priority) {
      case 'critical':
        return 4;
      case 'high':
        return 3;
      case 'medium':
        return 2;
      case 'low':
        return 1;
      default:
        return 1;
    }
  }

  private mapPriorityToPublic(priority: number | null): 'low' | 'medium' | 'high' | 'critical' {
    switch (priority) {
      case 4:
        return 'critical';
      case 3:
        return 'high';
      case 2:
        return 'medium';
      default:
        return 'low';
    }
  }

  private mapLifecycleStatus(goal: LearningGoal): GoalLifecycleStatus {
    const lifecycle = (goal as LearningGoal & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus;
    if (lifecycle) return lifecycle;
    if (goal.status === ProgressStatus.completed) return GoalLifecycleStatus.completed;
    if (goal.status === ProgressStatus.dropped) return GoalLifecycleStatus.cancelled;
    if (goal.status === ProgressStatus.paused) return GoalLifecycleStatus.paused;
    if (goal.status === ProgressStatus.inProgress || goal.status === ProgressStatus.active) {
      return GoalLifecycleStatus.active;
    }
    return GoalLifecycleStatus.planned;
  }

  private mapGoalStatusToLifecycle(status: GoalStatus): GoalLifecycleStatus {
    switch (status) {
      case GoalStatus.active:
        return GoalLifecycleStatus.active;
      case GoalStatus.paused:
        return GoalLifecycleStatus.paused;
      case GoalStatus.completed:
        return GoalLifecycleStatus.completed;
      case GoalStatus.cancelled:
        return GoalLifecycleStatus.cancelled;
      case GoalStatus.expired:
        return GoalLifecycleStatus.expired;
    }
  }

  private mapGoalResponse(goal: any): Record<string, unknown> & {
    progressPercentage: number;
    status: GoalLifecycleStatus;
    priority: 'low' | 'medium' | 'high' | 'critical';
  } {
    const metadata =
      goal.metadata && typeof goal.metadata === 'object' && !Array.isArray(goal.metadata)
        ? (goal.metadata as Prisma.JsonObject)
        : {};
    const targetCriteria =
      (metadata.targetCriteria as Record<string, unknown> | undefined) ?? {
        type: 'percentage',
        targetValue: 100,
        currentValue: goal.progress ?? 0,
      };
    const milestones = Array.isArray(metadata.milestones)
      ? metadata.milestones
      : [];

    return {
      ...goal,
      status: this.mapLifecycleStatus(goal),
      priority: this.mapPriorityToPublic(goal.priority),
      progressPercentage: typeof goal.progress === 'number'
        ? Math.min(100, Math.max(0, goal.progress))
        : 0,
      progress: undefined,
      targetCriteria,
      progressTracking:
        (metadata.progressTracking) ?? null,
      reminderSettings:
        (metadata.reminderSettings) ?? null,
      milestones,
      smartCriteria:
        (metadata.smartCriteria) ?? null,
      learningPath: goal.learningPath
        ? { id: goal.learningPath.id, title: goal.learningPath.title }
        : null,
      course: goal.course
        ? { id: goal.course.id, title: goal.course.title }
        : null,
    };
  }

  private isActiveGoalStatus(status: ProgressStatus): boolean {
    return (
      status === ProgressStatus.inProgress ||
      status === ProgressStatus.active
    );
  }

  private normalizeGoalStatus(status: GoalStatus): ProgressStatus {
    switch (status) {
      case GoalStatus.active:
        return ProgressStatus.inProgress;
      case GoalStatus.completed:
        return ProgressStatus.completed;
      case GoalStatus.cancelled:
      case GoalStatus.expired:
        return ProgressStatus.dropped;
      case GoalStatus.paused:
        return ProgressStatus.paused;
      default:
        return ProgressStatus.inProgress;
    }
  }

  private assertValidGoalLifecycleTransition(
    current: GoalLifecycleStatus,
    next: GoalLifecycleStatus,
  ): void {
    if (current === next) return;
    const allowed: Record<GoalLifecycleStatus, GoalLifecycleStatus[]> = {
      [GoalLifecycleStatus.planned]: [
        GoalLifecycleStatus.active,
        GoalLifecycleStatus.paused,
        GoalLifecycleStatus.cancelled,
        GoalLifecycleStatus.expired,
      ],
      [GoalLifecycleStatus.active]: [
        GoalLifecycleStatus.paused,
        GoalLifecycleStatus.completed,
        GoalLifecycleStatus.cancelled,
        GoalLifecycleStatus.expired,
      ],
      [GoalLifecycleStatus.paused]: [
        GoalLifecycleStatus.active,
        GoalLifecycleStatus.completed,
        GoalLifecycleStatus.cancelled,
        GoalLifecycleStatus.expired,
      ],
      [GoalLifecycleStatus.completed]: [],
      [GoalLifecycleStatus.cancelled]: [],
      [GoalLifecycleStatus.abandoned]: [],
      [GoalLifecycleStatus.expired]: [],
      [GoalLifecycleStatus.blocked]: [
        GoalLifecycleStatus.active,
        GoalLifecycleStatus.paused,
        GoalLifecycleStatus.cancelled,
        GoalLifecycleStatus.expired,
      ],
    };
    if (!allowed[current]?.includes(next)) {
      throw new BadRequestException(
        `Invalid learning-goal transition from ${current} to ${next}.`,
      );
    }
  }

  async create(
    createDto: CreateLearningGoalDto,
    userId: string,
  ): Promise<any> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // GOAL-005: Validate dependency if provided
    if (createDto.dependsOnGoalId) {
      const isValid = await this.validateNoCycle(
        'new_goal', // Temporary ID for validation
        createDto.dependsOnGoalId,
        userId,
      );
      if (!isValid) {
        throw new BadRequestException(
          'Circular dependency detected in goal setting.',
        );
      }
    }

    await this.validateRelatedResources(createDto);

    if (createDto.targetDate) {
      if (
        createDto.startDate &&
        new Date(createDto.targetDate).getTime() <
          new Date(createDto.startDate).getTime()
      ) {
        throw new BadRequestException(
          'Target date cannot be earlier than the start date.',
        );
      }
      const conflicts = await this.detectConflicts(
        userId,
        createDto.targetDate,
      );
      if (conflicts.length > 0) {
        this.logger.warn(
          `Goal conflict detected for user ${userId}. ${conflicts.length} overlapping goals found.`,
        );
      }
    }

    const milestones: Milestone[] =
      createDto.milestones?.map((milestone, index) => ({
        ...milestone,
        id: milestone.id || `milestone_${Date.now()}_${index}`,
        completed: milestone.completed ?? false,
      })) || [];

    try {
      // Strip empty strings for optional FK fields so Prisma doesn't reject them
      const orNull = (v?: string | null) => (v && v.trim() !== '' ? v : undefined);

      const persistGoal = async (tx: any) => {
        const initialLifecycleStatus = this.mapGoalStatusToLifecycle(
          createDto.status,
        );
        const initialStatus = this.normalizeGoalStatus(createDto.status);
        const requestedInitialProgress = Number(createDto.progressPercentage);
        const initialProgress =
          initialLifecycleStatus === GoalLifecycleStatus.completed
            ? 100
            : Number.isFinite(requestedInitialProgress)
              ? Math.min(100, Math.max(0, requestedInitialProgress))
              : 0;
        const initialCompletedAt =
          initialLifecycleStatus === GoalLifecycleStatus.completed
            ? createDto.completedAt ?? new Date()
            : null;
        const goal = await tx.learningGoal.create({
          data: {
          title: createDto.title,
          description: createDto.description,
          category: createDto.category,
          priority: createDto.priority
            ? this.mapPriorityToNumber(createDto.priority)
            : 1,
          startDate: createDto.startDate,
          targetDate: createDto.targetDate,
          userId,
          ...(orNull(createDto.courseId) ? { courseId: orNull(createDto.courseId) } : {}),
          ...(orNull(createDto.topicId) ? { topicId: orNull(createDto.topicId) } : {}),
          ...(orNull(createDto.materialId) ? { materialId: orNull(createDto.materialId) } : {}),
          ...(orNull(createDto.learningPathId) ? { learningPathId: orNull(createDto.learningPathId) } : {}),
          ...(orNull(createDto.dependsOnGoalId) ? { dependsOnGoalId: orNull(createDto.dependsOnGoalId) } : {}),
          streakCount: 0,
          status: initialStatus,
          lifecycleStatus: initialLifecycleStatus,
          progress: initialProgress,
          completedAt: initialCompletedAt,
          metadata: {
            milestones,
            goalPurpose: createDto.goalPurpose ?? 'activity',
            examinationId: createDto.examinationId,
            examinationBlueprintId: createDto.examinationBlueprintId,
            competencyEvidence: createDto.competencyEvidence,
            targetCriteria: {
              ...createDto.targetCriteria,
              currentValue:
                createDto.targetCriteria.type === 'percentage'
                  ? initialProgress
                  : createDto.targetCriteria.currentValue,
            },
            progressTracking: createDto.progressTracking || {},
            reminderSettings: createDto.reminderSettings || {},
            smartCriteria: createDto.smartCriteria,
          } as any,
        },
          include: {
            user: true,
            course: true,
            LearningGoalProgress: true,
            dependsOn: true,
          },
        });
        await tx.learningGoalProgress.create({
          data: {
            learningGoalId: goal.id,
            userId,
            entryType: ProgressEntryType.automatic,
            notes: 'Goal created',
            metadata: { autoGenerated: true } as Prisma.InputJsonValue,
            progress: initialProgress,
            status: initialStatus,
            completedAt: initialCompletedAt,
          },
        });
        return goal;
      };

      const goal =
        typeof (this.prisma as any).$transaction === 'function'
          ? await (this.prisma as any).$transaction((tx: any) => persistGoal(tx))
          : await persistGoal(this.prisma);

      this.eventEmitter.emit('learning-goal.created', {
        goalId: goal.id,
        userId,
        data: {
          title: goal.title,
          targetDate: goal.targetDate,
          metadata: goal.metadata as Prisma.JsonObject | null,
          category: goal.category,
          type: goal.type,
          status: goal.status,
        },
      });

      await this.notificationsService.create(
        userId,
        `New goal set: ${createDto.title}`,
        'info',
        { goalId: goal.id, type: 'goal_created' },
      );

      await this.invalidateGoalAnalytics(userId);

      return this.mapGoalResponse(goal);
    } catch (error) {
      throw new BadRequestException(
        `Failed to create learning goal: ${getErrorMessage(error)}`,
      );
    }
  }

  /**
   * Detects if a new goal conflicts with existing goals (deadlines within 7 days).
   */
  async detectConflicts(
    userId: string,
    targetDate: Date,
  ): Promise<LearningGoal[]> {
    const startWindow = new Date(targetDate);
    startWindow.setDate(startWindow.getDate() - 7);
    const endWindow = new Date(targetDate);
    endWindow.setDate(endWindow.getDate() + 7);

    return await this.prisma.learningGoal.findMany({
      where: {
        userId,
        status: { not: ProgressStatus.completed },
        targetDate: {
          gte: startWindow,
          lte: endWindow,
        },
      },
    });
  }

  async findAll(
    userId: string,
    filters: Partial<GoalFiltersDto> = {},
  ): Promise<any[]> {
    const where: Prisma.LearningGoalWhereInput = { userId };

    if (filters.dueSoon && filters.overdue) {
      throw new BadRequestException(
        'dueSoon and overdue are mutually exclusive filters.',
      );
    }

    // Handle status filter - "upcoming" is a special filter that checks targetDate
    if (filters.upcoming) {
      const now = new Date();
      where.targetDate = { gte: now };
      where.lifecycleStatus = { notIn: [
        GoalLifecycleStatus.completed,
        GoalLifecycleStatus.cancelled,
        GoalLifecycleStatus.abandoned,
        GoalLifecycleStatus.expired,
      ] };
    } else if (filters.status) {
      const lifecycleStatus = filters.status;
      where.lifecycleStatus = lifecycleStatus;
    }

    if (filters.category) {
      where.category = filters.category;
    }
    if (filters.type) {
      where.type = filters.type;
    }
    if (filters.priority) {
      where.priority = this.mapPriorityToNumber(filters.priority);
    }

    if (filters.dueSoon) {
      const now = new Date();
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);
      where.targetDate = { gte: now, lte: nextWeek };
      where.lifecycleStatus = { notIn: [
        GoalLifecycleStatus.completed,
        GoalLifecycleStatus.cancelled,
        GoalLifecycleStatus.abandoned,
        GoalLifecycleStatus.expired,
      ] };
    }

    if (filters.overdue) {
      where.targetDate = { lt: new Date() };
      where.lifecycleStatus = { notIn: [
        GoalLifecycleStatus.completed,
        GoalLifecycleStatus.cancelled,
        GoalLifecycleStatus.abandoned,
        GoalLifecycleStatus.expired,
      ] };
    }

    if (filters.search) {
      where.OR = [
        { title: { contains: filters.search, mode: 'insensitive' } },
        { description: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    this.logger.debug(`FindAll filters: ${JSON.stringify(filters)}`);
    this.logger.debug(`Prisma where: ${JSON.stringify(where)}`);

    this.logger.debug(`FindAll filters: ${JSON.stringify(filters)}`);
    this.logger.debug(`Prisma where: ${JSON.stringify(where)}`);

    try {
      // Temporarily simplify query to isolate the "(not available)" column error
      const goals = await this.prisma.learningGoal.findMany({
        where,
        include: {
          course: true,
          learningPath: true,
          dependsOn: true,
          dependencies: true,
        },
        orderBy: [{ priority: 'desc' }, { targetDate: 'asc' }],
      });
      return goals.map((goal) => this.mapGoalResponse(goal));
    } catch (error) {
      this.logger.error(`Error in findAll: ${getErrorMessage(error)}`, (error as any)?.stack);
      throw new BadRequestException(
        `Failed to retrieve goals: ${getErrorMessage(error)}`,
      );
    }
  }

  getSmartSuggestions(
    goalData: Partial<CreateLearningGoalDto>,
  ): Record<string, string> {
    return {
      specific: `Make the goal more specific: ${goalData.title}`,
      measurable: `Define how to measure progress for: ${goalData.title}`,
      achievable: `Ensure the goal is achievable: ${goalData.title}`,
      relevant: `Align the goal with broader objectives: ${goalData.title}`,
      timeBound: `Set a deadline for the goal: ${goalData.title}`,
    };
  }

  async getAnalytics(userId: string): Promise<any> {
    try {
      const goals = await this.prisma.learningGoal.findMany({
        where: { userId },
        select: {
          id: true,
          title: true,
          status: true,
          category: true,
          priority: true,
          progress: true,
          targetDate: true,
          completedAt: true,
          createdAt: true,
          streakCount: true,
          lifecycleStatus: true,
        },
      });

      const totalGoals = goals.length;
      const completedGoals = goals.filter(
        (g) => (g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus
          ? (g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus === GoalLifecycleStatus.completed
          : g.status === ProgressStatus.completed,
      ).length;
      const activeGoals = goals.filter(
        (g) =>
          (g as LearningGoal & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus ===
            GoalLifecycleStatus.active ||
          (!(g as LearningGoal & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus &&
            this.isActiveGoalStatus(g.status)),
      ).length;
      const overdueTodayUtc = Date.UTC(
        new Date().getUTCFullYear(),
        new Date().getUTCMonth(),
        new Date().getUTCDate(),
      );
      const overdue = goals.filter((g) => {
        const lifecycle = (g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus;
        const isActive =
          lifecycle === GoalLifecycleStatus.active ||
          (!lifecycle && this.isActiveGoalStatus(g.status));
        if (!isActive) {
          return false;
        }
        if (!g.targetDate) {
          return false;
        }
        const td = g.targetDate;
        const targetUtc = Date.UTC(
          td.getUTCFullYear(),
          td.getUTCMonth(),
          td.getUTCDate(),
        );
        return targetUtc < overdueTodayUtc;
      }).length;

      // goals by priority
      const goalsByPriority = goals.reduce((acc: Record<string, number>, g) => {
        const p = String(g.priority ?? '0');
        acc[p] = (acc[p] || 0) + 1;
        return acc;
      }, {});

      // average completion time in days
      const completed = goals.filter(
        (g) =>
          ((g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus
            ? (g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus === GoalLifecycleStatus.completed
            : g.status === ProgressStatus.completed) &&
          g.completedAt &&
          g.createdAt,
      );
      const avgCompletionDays =
        completed.length > 0
          ? completed.reduce((sum, g) => {
              if (!g.completedAt) {
                return sum;
              }
              const created = g.createdAt;
              const completedAt = g.completedAt;
              return (
                sum +
                (completedAt.getTime() - created.getTime()) /
                  (1000 * 60 * 60 * 24)
              );
            }, 0) / completed.length
          : 0;

      // streaks
      const activities = await this.prisma.userActivity.findMany({
        where: {
          userId,
          type: {
            in: ['LEARNING', 'QUIZ_ATTEMPT', 'STUDY_SESSION', 'FLASHCARD_REVIEW', 'FLASHCARD_SESSION'],
          },
        },
        select: { createdAt: true },
      });
      const streak = calculateLearningStreaks(
        activities.map((activity) => activity.createdAt),
        new Date(),
      );
      const currentStreak = streak.currentStreak;
      const longestStreak = streak.longestStreak;
      const streakGoalIds = goals
        .filter((g) => {
          const lifecycle = (g as typeof g & {
            lifecycleStatus?: GoalLifecycleStatus;
          }).lifecycleStatus;
          const isActive = lifecycle
            ? lifecycle === GoalLifecycleStatus.active
            : this.isActiveGoalStatus(g.status);
          return isActive && (g.streakCount || 0) > 0;
        })
        .map((g) => g.id);

      // upcoming deadlines
      const upcomingDeadlines = goals
        .filter((g) => {
          const lifecycle = (g as typeof g & {
            lifecycleStatus?: GoalLifecycleStatus;
          }).lifecycleStatus;
          const isOpen =
            lifecycle === GoalLifecycleStatus.active ||
            lifecycle === GoalLifecycleStatus.planned ||
            (!lifecycle &&
              (this.isActiveGoalStatus(g.status) ||
                g.status === ProgressStatus.notStarted));
          if (!isOpen || !g.targetDate) return false;
          const target = g.targetDate;
          const targetUtc = Date.UTC(
            target.getUTCFullYear(),
            target.getUTCMonth(),
            target.getUTCDate(),
          );
          return targetUtc >= overdueTodayUtc;
        })
        .map((g) => ({
          goalId: g.id,
          title: g.title || '',
          targetDate: (g.targetDate as unknown as Date).toISOString(),
          daysRemaining: Math.ceil(
            (Date.UTC(
              (g.targetDate as Date).getUTCFullYear(),
              (g.targetDate as Date).getUTCMonth(),
              (g.targetDate as Date).getUTCDate(),
            ) -
              overdueTodayUtc) /
              86400000,
          ),
        }))
        .sort((a, b) => a.daysRemaining - b.daysRemaining)
        .slice(0, 5);

      return {
        userId,
        totalGoals,
        completedGoals,
        activeGoals,
        plannedGoals: goals.filter((g) =>
          (g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus ===
          GoalLifecycleStatus.planned,
        ).length,
        pausedGoals: goals.filter((g) =>
          (g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus ===
          GoalLifecycleStatus.paused,
        ).length,
        cancelledGoals: goals.filter((g) =>
          ['cancelled', 'abandoned', 'expired'].includes(
            String((g as typeof g & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus),
          ),
        ).length,
        overdueGoals: overdue,
        completionRate:
          (() => {
            const excluded: Set<GoalLifecycleStatus> = new Set([
              GoalLifecycleStatus.cancelled,
              GoalLifecycleStatus.abandoned,
              GoalLifecycleStatus.expired,
              GoalLifecycleStatus.paused,
            ]);
            const eligible = goals.filter((goal) => {
              const lifecycle = (goal as typeof goal & { lifecycleStatus?: GoalLifecycleStatus }).lifecycleStatus;
              return !lifecycle || !excluded.has(lifecycle);
            }).length;
            return eligible > 0 ? (completedGoals / eligible) * 100 : 0;
          })(),
        goalsByCategory: this.groupGoalsByCategory(goals),
        goalsByPriority,
        averageCompletionTimeDays: Math.round(avgCompletionDays),
        streakData: {
          currentStreak,
          longestStreak,
        },
        streakGoalIds,
        upcomingDeadlines,
      };
    } catch (error) {
      this.logger.error('Error getting goal analytics:', error);
      throw new BadRequestException('Failed to get goal analytics');
    }
  }

  private groupGoalsByCategory(
    goals: Partial<LearningGoal>[],
  ): Record<string, number> {
    return goals.reduce((acc: Record<string, number>, goal) => {
      const category = goal.category || 'uncategorized';
      acc[category] = (acc[category] || 0) + 1;
      return acc;
    }, {});
  }

  async findOne(
    id: string,
    userId: string,
  ): Promise<LearningGoalWithMilestones> {
    try {
      const goal = await this.prisma.learningGoal.findFirst({
        where: { id, userId },
        include: {
          course: true,
          learningPath: true,
          LearningGoalProgress: {
            orderBy: { createdAt: 'desc' },
          },
        },
      });

      if (!goal) {
        throw new NotFoundException('Learning goal not found');
      }

      const metadata = goal.metadata as Prisma.JsonObject;
      const milestones = (metadata?.milestones as unknown as Milestone[]) || [];

      return {
        ...goal,
        milestones,
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new BadRequestException(
        `Failed to retrieve goal: ${getErrorMessage(error)}`,
      );
    }
  }

  async findOnePublic(id: string, userId: string): Promise<Record<string, unknown>> {
    const goal = await this.findOne(id, userId);
    return this.mapGoalResponse(goal);
  }

  async update(
    id: string,
    updateDto: Partial<CreateLearningGoalDto>,
    userId: string,
  ): Promise<any> {
    const goal = await this.findOne(id, userId);
    const orNull = (value?: string | null) =>
      value && value.trim() !== '' ? value : null;

    await this.validateRelatedResources(updateDto as CreateLearningGoalDto);

    if (
      updateDto.startDate &&
      updateDto.targetDate &&
      new Date(updateDto.targetDate).getTime() <
        new Date(updateDto.startDate).getTime()
    ) {
      throw new BadRequestException(
        'Target date cannot be earlier than the start date.',
      );
    }
    if (
      updateDto.startDate &&
      !updateDto.targetDate &&
      goal.targetDate &&
      goal.targetDate.getTime() < new Date(updateDto.startDate).getTime()
    ) {
      throw new BadRequestException(
        'Target date cannot be earlier than the start date.',
      );
    }
    if (
      updateDto.targetDate &&
      !updateDto.startDate &&
      goal.startDate &&
      new Date(updateDto.targetDate).getTime() <
        new Date(goal.startDate).getTime()
    ) {
      throw new BadRequestException(
        'Target date cannot be earlier than the start date.',
      );
    }

    // GOAL-005: Validate circular dependencies
    if (updateDto.dependsOnGoalId !== undefined) {
      const isValid = await this.validateNoCycle(
        id,
        updateDto.dependsOnGoalId,
        userId,
      );
      if (!isValid) {
        throw new BadRequestException(
          'Circular dependency detected. A goal cannot depend on itself or create a dependency cycle.',
        );
      }
    }

    let completedAt: Date | null | undefined;
    let progress = updateDto.progressPercentage ?? goal.progress;
    const status = updateDto.status;
    const currentLifecycleStatus = this.mapLifecycleStatus(goal);
    let persistedStatus =
      status !== undefined
        ? this.normalizeGoalStatus(status)
        : undefined;
    let lifecycleStatus =
      status !== undefined
        ? this.mapGoalStatusToLifecycle(status)
        : undefined;
    if (lifecycleStatus) {
      this.assertValidGoalLifecycleTransition(
        currentLifecycleStatus,
        lifecycleStatus,
      );
    }
    const transitioningToCompleted =
      status === GoalStatus.completed &&
      currentLifecycleStatus !== GoalLifecycleStatus.completed;

    if (transitioningToCompleted) {
      if (status === GoalStatus.completed) {
        completedAt = goal.completedAt ?? new Date();
        progress = 100;

        await this.prisma.learningGoalProgress.create({
          data: {
            learningGoalId: id,
            userId,
            status: ProgressStatus.completed,
            progress: 100,
            completedAt: new Date(),
          },
        });

        this.eventEmitter.emit('learning-goal.completed', {
          goalId: id,
          userId,
          completionData: { completedAt },
        });

        await this.notificationsService.create(
          userId,
          `Congratulations! You completed the goal: ${goal.title}`,
          'success',
          { goalId: id, type: 'goal_completed' },
        );
      }
    }
    if (status === GoalStatus.completed) {
      completedAt = goal.completedAt ?? new Date();
      progress = 100;
    }
    if (
      status === GoalStatus.cancelled &&
      currentLifecycleStatus !== GoalLifecycleStatus.cancelled
    ) {
      await this.blockDependentGoals(
        id,
        userId,
        `Parent goal "${goal.title}" was cancelled`,
      );
    }
    if (
      status !== undefined &&
      status !== GoalStatus.completed &&
      currentLifecycleStatus === GoalLifecycleStatus.completed
    ) {
      completedAt = null;
    }
    if (
      currentLifecycleStatus === GoalLifecycleStatus.completed &&
      updateDto.progressPercentage !== undefined &&
      progress < 100 &&
      status === undefined
    ) {
      persistedStatus = ProgressStatus.inProgress;
      lifecycleStatus = GoalLifecycleStatus.active;
      completedAt = null;
    }

    const targetDateChanged =
      updateDto.targetDate !== undefined &&
      (updateDto.targetDate
        ? new Date(updateDto.targetDate).getTime()
        : null) !== (goal.targetDate?.getTime() ?? null);

    // GOAL-005: Cascade deadline changes
    if (updateDto.targetDate && goal.targetDate) {
      const oldDate = new Date(goal.targetDate);
      const newDate = new Date(updateDto.targetDate);

      if (oldDate.getTime() !== newDate.getTime()) {
        await this.cascadeDeadlineToDependent(id, newDate, userId);
      }
    }

    try {
      const existingMetadata =
        goal.metadata && typeof goal.metadata === 'object' && !Array.isArray(goal.metadata)
          ? goal.metadata
          : {};
      const updatedMetadata = {
        ...existingMetadata,
        ...(updateDto.goalPurpose ? { goalPurpose: updateDto.goalPurpose } : {}),
        ...(updateDto.examinationId !== undefined
          ? { examinationId: updateDto.examinationId }
          : {}),
        ...(updateDto.examinationBlueprintId !== undefined
          ? { examinationBlueprintId: updateDto.examinationBlueprintId }
          : {}),
        ...(updateDto.competencyEvidence !== undefined
          ? { competencyEvidence: updateDto.competencyEvidence }
          : {}),
        ...(updateDto.targetCriteria !== undefined
          ? { targetCriteria: updateDto.targetCriteria }
          : {}),
        ...(updateDto.progressTracking !== undefined
          ? { progressTracking: updateDto.progressTracking }
          : {}),
        ...(updateDto.reminderSettings !== undefined
          ? { reminderSettings: updateDto.reminderSettings }
          : {}),
        ...(updateDto.smartCriteria !== undefined
          ? { smartCriteria: updateDto.smartCriteria }
          : {}),
        ...(updateDto.milestones !== undefined
          ? { milestones: updateDto.milestones }
          : {}),
      } as Prisma.InputJsonValue;
      if (updateDto.progressPercentage !== undefined) {
        const targetCriteria =
          updatedMetadata &&
          typeof updatedMetadata === 'object' &&
          !Array.isArray(updatedMetadata)
            ? (updatedMetadata as Prisma.JsonObject).targetCriteria
            : undefined;
        if (targetCriteria && typeof targetCriteria === 'object') {
          (updatedMetadata as Prisma.JsonObject).targetCriteria = {
            ...(targetCriteria as Prisma.JsonObject),
            currentValue:
              (targetCriteria as Prisma.JsonObject).type === 'percentage'
                ? progress
                : updateDto.progressPercentage,
          };
        }
      }
      const updatedGoal = await (this.prisma as any).learningGoal.update({
        where: { id },
        data: {
          title: updateDto.title,
          description: updateDto.description,
          type: updateDto.type,
          category: updateDto.category,
          priority: updateDto.priority
            ? this.mapPriorityToNumber(updateDto.priority)
            : undefined,
          startDate: updateDto.startDate,
          targetDate: updateDto.targetDate,
          progress,
          completedAt,
          status: persistedStatus,
          lifecycleStatus,
          updatedAt: new Date(),
          ...(updateDto.dependsOnGoalId !== undefined
            ? { dependsOnGoalId: orNull(updateDto.dependsOnGoalId) }
            : {}),
          ...(updateDto.topicId !== undefined
            ? { topicId: orNull(updateDto.topicId) }
            : {}),
          ...(updateDto.materialId !== undefined
            ? { materialId: orNull(updateDto.materialId) }
            : {}),
          ...(updateDto.courseId !== undefined
            ? { courseId: orNull(updateDto.courseId) }
            : {}),
          ...(updateDto.learningPathId !== undefined
            ? { learningPathId: orNull(updateDto.learningPathId) }
            : {}),
          ...(updateDto.blockedReason !== undefined
            ? { blockedReason: orNull(updateDto.blockedReason) }
            : {}),
          escalationLevel: targetDateChanged ? 0 : undefined,
          lastEscalatedAt: targetDateChanged ? null : undefined,
          metadata: updatedMetadata,
        },
        include: {
          user: true,
          course: true,
          LearningGoalProgress: {
            orderBy: { updatedAt: 'desc' },
            take: 5,
          },
          dependsOn: true,
          dependencies: true,
        },
      });

      this.eventEmitter.emit('learning-goal.updated', {
        goalId: id,
        userId,
        data: updatedGoal,
        changes: updateDto,
      });

      await this.invalidateGoalAnalytics(userId);

      return this.mapGoalResponse(updatedGoal);
    } catch (error) {
      throw new BadRequestException(
        `Failed to update goal: ${getErrorMessage(error)}`,
      );
    }
  }

  async updateMilestone(
    goalId: string,
    milestoneId: string,
    userId: string,
    updateData: { completed?: boolean; completedAt?: Date; notes?: string },
  ): Promise<LearningGoal> {
    const goal = await this.findOne(goalId, userId);

    const milestones = goal.milestones;
    if (!milestones.length) {
      throw new NotFoundException('Goal has no milestones');
    }

    const milestoneIndex = milestones.findIndex((m) => m.id === milestoneId);
    if (milestoneIndex === -1) {
      throw new NotFoundException('Milestone not found');
    }

    const milestone = milestones[milestoneIndex];
    const originalCompleted = milestone.completed;

    milestones[milestoneIndex] = {
      ...milestone,
      ...updateData,
      completedAt: updateData.completed
        ? updateData.completedAt || new Date()
        : milestone.completedAt,
    };

    try {
      const updatedGoal = await this.prisma.learningGoal.update({
        where: { id: goalId },
        data: {
          metadata: {
            ...((goal.metadata as Prisma.JsonObject) || {}),
            milestones,
          } as any,
          updatedAt: new Date(),
        },
        include: {
          course: true,
          LearningGoalProgress: {
            orderBy: { createdAt: 'desc' },
          },
        },
      });

      if (updateData.completed && !originalCompleted) {
        await this.addProgressEntry(goalId, userId, {
          entryType: ProgressEntryType.milestone,
          progressValue: milestone.targetValue,
          notes: updateData.notes || `Milestone completed: ${milestone.title}`,
          metadata: { milestoneId, milestoneTitle: milestone.title },
        }, true);

        this.eventEmitter.emit('learning-goal.milestone.achieved', {
          goalId,
          milestoneId,
          userId,
          milestone: milestones[milestoneIndex],
        });

        await this.notificationsService.create(
          userId,
          `Milestone achieved: ${milestones[milestoneIndex].title}`,
          'success',
          { goalId, milestoneId, type: 'milestone_completed' },
        );
      }

      await this.invalidateGoalAnalytics(userId);
      return updatedGoal;
    } catch (error) {
      throw new BadRequestException(
        `Failed to update milestone: ${getErrorMessage(error)}`,
      );
    }
  }

  async remove(id: string, userId: string): Promise<void> {
    const goal = await this.findOne(id, userId);

    try {
      await this.prisma.learningGoal.delete({
        where: { id },
      });

      this.eventEmitter.emit('learning-goal.deleted', {
        goalId: id,
        userId,
        data: goal,
      });
      await this.invalidateGoalAnalytics(userId);
    } catch (error) {
      throw new BadRequestException(
        `Failed to delete goal: ${getErrorMessage(error)}`,
      );
    }
  }

  async addProgressEntry(
    goalId: string,
    userId: string,
    progressData: {
      entryType: ProgressEntryType;
      progressValue: number;
      notes?: string;
      metadata?: Prisma.JsonValue;
      context?: Prisma.JsonValue;
      celebrationData?: Prisma.JsonValue;
      idempotencyKey?: string;
    },
    isInternalEntry = false,
  ): Promise<LearningGoalProgress> {
    const goal = await this.findOne(goalId, userId);
    const metadata =
      goal.metadata && typeof goal.metadata === 'object' && !Array.isArray(goal.metadata)
        ? goal.metadata
        : {};
    if (
      !goalAllowsProgressEntry(
        metadata,
        progressData.entryType,
        isInternalEntry,
      )
    ) {
      throw new BadRequestException(
        progressData.entryType === ProgressEntryType.automatic
          ? 'Automatic progress tracking is not enabled for this goal.'
          : 'Manual progress updates are disabled for this goal.',
      );
    }

    const targetCriteria = getGoalTargetCriteria(metadata);
    const configuredTarget = Number(targetCriteria.targetValue);
    const targetValue =
      Number.isFinite(configuredTarget) && configuredTarget > 0
        ? configuredTarget
        : 100;
    const progressValue = Number(progressData.progressValue);
    if (!Number.isFinite(progressValue) || progressValue < 0) {
      throw new BadRequestException('Progress value must be a non-negative number.');
    }
    const progressPercentage =
      targetValue > 0
        ? Math.min((progressValue / targetValue) * 100, 100)
        : 0;
    const updatedMetadata = {
      ...metadata,
      targetCriteria: {
        ...targetCriteria,
        currentValue: progressValue,
      },
    } as Prisma.InputJsonValue;

    try {
      const goalPurpose =
        metadata.goalPurpose === 'competency' ? 'competency' : null;
      const isCompleted =
        goalPurpose !== 'competency' && progressPercentage >= 100;
      const now = new Date();

      if (progressData.idempotencyKey) {
        const existing = await this.prisma.learningGoalProgress.findUnique({
          where: { idempotencyKey: progressData.idempotencyKey },
        });
        if (existing) {
          if (existing.learningGoalId !== goalId || existing.userId !== userId) {
            throw new BadRequestException('Idempotency key was used for another goal.');
          }
          return existing;
        }
      }

      const persistEntry = async (tx: PrismaService) => {
        const progressEntry = await tx.learningGoalProgress.create({
          data: {
            learningGoalId: goalId,
            userId,
            idempotencyKey: progressData.idempotencyKey,
            entryType: progressData.entryType,
            notes: progressData.notes,
            metadata: progressData.metadata as Prisma.InputJsonValue | undefined,
            progress: progressPercentage,
            status:
              goalPurpose !== 'competency' && progressPercentage >= 100
                ? ProgressStatus.completed
                : ProgressStatus.inProgress,
            completedAt: progressPercentage >= 100 ? now : null,
          },
        });

        await tx.learningGoal.update({
          where: { id: goalId },
          data: {
            progress: progressPercentage,
            status: isCompleted
              ? ProgressStatus.completed
              : goal.status === ProgressStatus.completed
                ? ProgressStatus.inProgress
                : goal.status,
            lifecycleStatus: isCompleted
              ? GoalLifecycleStatus.completed
              : goal.status === ProgressStatus.completed
                ? GoalLifecycleStatus.active
                : undefined,
            completedAt: isCompleted
              ? now
              : goal.status === ProgressStatus.completed
                ? null
                : undefined,
            metadata: updatedMetadata,
            updatedAt: now,
          },
        });
        return progressEntry;
      };

      const result =
        typeof (this.prisma as PrismaService & {
          $transaction?: unknown;
        }).$transaction === 'function'
          ? await (this.prisma).$transaction(
              (tx) => persistEntry(tx as PrismaService),
            )
          : await persistEntry(this.prisma);

      if (isCompleted) {
        this.eventEmitter.emit('learning-goal.completed', {
          goalId,
          userId,
          completionData: { completedAt: new Date() },
        });

        await this.notificationsService.create(
          userId,
          `Congratulations! You completed the goal: ${goal.title}`,
          'success',
          { goalId, type: 'goal_completed' },
        );
      }

      this.checkMilestoneAchievements(goal, progressValue);

      await this.updateStreak(goal);

      this.eventEmitter.emit('learning-goal.progress.added', {
        goalId,
        userId,
        progressEntry: result,
        newProgress: progressPercentage,
      });

      await this.invalidateGoalAnalytics(userId);

      return result;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        progressData.idempotencyKey
      ) {
        const replay = await this.prisma.learningGoalProgress.findUnique({
          where: { idempotencyKey: progressData.idempotencyKey },
        });
        if (
          replay &&
          replay.learningGoalId === goalId &&
          replay.userId === userId
        ) {
          return replay;
        }
        throw new BadRequestException(
          'Idempotency key was used for another learning goal or user.',
        );
      }
      throw new BadRequestException(
        `Failed to add progress entry: ${getErrorMessage(error)}`,
      );
    }
  }

  async getGoalProgress(
    goalId: string,
    userId: string,
    limit?: number,
  ): Promise<LearningGoalProgress[]> {
    await this.findOne(goalId, userId);

    try {
      return await this.prisma.learningGoalProgress.findMany({
        where: { learningGoalId: goalId },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
    } catch (error) {
      throw new BadRequestException(
        `Failed to retrieve goal progress: ${getErrorMessage(error)}`,
      );
    }
  }

  async getPeerProgress(studyGroupId: string): Promise<PeerProgress[]> {
    try {
      const members = await this.prisma.studyGroupMember.findMany({
        where: {
          studyGroupId,
          status: 'active',
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
            },
          },
        },
      });

      if (!members.length) {
        return [];
      }

      const userIds = members.map((member) => member.userId);

      const courseProgresses = await this.prisma.progress.findMany({
        where: {
          userId: { in: userIds },
          courseId: { not: null },
          materialId: null,
          topicId: null,
        },
        orderBy: {
          lastAccessedAt: 'desc',
        },
      });

      const progressMap = new Map<
        string,
        { percent: number; lastActive: Date | null }
      >();
      for (const progress of courseProgresses as any[]) {
        if (!progressMap.has(progress.userId)) {
          progressMap.set(progress.userId, {
            percent: progress.progressPercentage,
            lastActive: progress.lastAccessedAt,
          });
        }
      }

      return members.map(
        (member): PeerProgress => ({
          userId: member.user.id,
          name: member.user.email,
          avatar: null,
          progress: progressMap.get(member.userId) ?? {
            percent: 0,
            lastActive: null,
          },
        }),
      );
    } catch (error) {
      throw new BadRequestException(
        `Failed to get peer progress: ${getErrorMessage(error)}`,
      );
    }
  }

  async getTopPerformers(limit = 5): Promise<PeerProgress[]> {
    try {
      const topUsers = await this.prisma.progress.findMany({
        where: {
          courseId: { not: null },
          materialId: null,
          topicId: null,
          progressPercentage: {
            gt: 0,
          },
        },
        orderBy: {
          progressPercentage: 'desc',
        },
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              email: true,
            },
          },
        },
      });

      return topUsers.map(
        (progress: any): PeerProgress => ({
          userId: progress.user.id,
          name: progress.user.email,
          avatar: null,
          progress: {
            percent: progress.progressPercentage,
            lastActive: progress.lastAccessedAt,
          },
        }),
      );
    } catch (error) {
      throw new BadRequestException(
        `Failed to get top performers: ${getErrorMessage(error)}`,
      );
    }
  }

  generateSmartSuggestions(
    goalData: Partial<CreateLearningGoalDto>,
  ): Record<string, string> {
    return {
      specific: this.generateSpecificSuggestion(goalData),
      measurable: this.generateMeasurableSuggestion(goalData),
      achievable: this.generateAchievableSuggestion(goalData),
      relevant: this.generateRelevantSuggestion(goalData),
      timeBound: this.generateTimeBoundSuggestion(goalData),
    };
  }

  private async validateRelatedResources(
    createDto: CreateLearningGoalDto,
  ): Promise<void> {
    if (createDto.courseId) {
      const course = await this.prisma.course.findUnique({
        where: { id: createDto.courseId },
        select: { id: true },
      });
      if (!course) {
        throw new NotFoundException('Course not found');
      }
    }
    if (createDto.topicId) {
      const topic = await this.prisma.topic.findUnique({
        where: { id: createDto.topicId },
        select: { id: true, unit: { select: { courseId: true } } },
      });
      if (!topic) {
        throw new NotFoundException('Topic not found');
      }
      if (createDto.courseId && topic.unit?.courseId !== createDto.courseId) {
        throw new BadRequestException(
          'The selected topic does not belong to the selected course.',
        );
      }
    }
    if (createDto.materialId) {
      const material = await this.prisma.material.findUnique({
        where: { id: createDto.materialId },
        select: { id: true, courseId: true },
      });
      if (!material) {
        throw new NotFoundException('Material not found');
      }
      if (createDto.courseId && material.courseId !== createDto.courseId) {
        throw new BadRequestException(
          'The selected material does not belong to the selected course.',
        );
      }
    }
    if (createDto.learningPathId) {
      const learningPath = await this.prisma.learningPath.findUnique({
        where: { id: createDto.learningPathId },
        select: { id: true, status: true, createdBy: true },
      });
      if (!learningPath) {
        throw new NotFoundException('Learning path not found');
      }
    }
  }

  private checkMilestoneAchievements(
    goal: LearningGoalWithMilestones,
    currentValue: number,
  ): void {
    const milestones = goal.milestones || [];
    if (!milestones.length) {
      return;
    }

    let milestonesChanged = false;

    for (const milestone of milestones) {
      if (!milestone.completed && currentValue >= milestone.targetValue) {
        milestone.completed = true;
        milestone.completedAt = new Date();
        milestonesChanged = true;

        this.eventEmitter.emit('learning-goal.milestone.achieved', {
          goalId: goal.id,
          milestoneId: milestone.id,
          userId: goal.userId,
          milestone,
        });

        void this.notificationsService.create(
          goal.userId,
          `Milestone achieved: ${milestone.title}`,
          'success',
          {
            goalId: goal.id,
            milestoneId: milestone.id,
            type: 'milestone_completed',
          },
        );
      }
    }

    if (milestonesChanged) {
      void this.prisma.learningGoal.update({
        where: { id: goal.id },
        data: {
          metadata: {
            ...((goal.metadata as Prisma.JsonObject) || {}),
            milestones,
          } as any,
        },
      });
    }
  }

  private async updateStreak(goal: LearningGoal): Promise<void> {
    const today = new Date();
    const lastUpdate = goal.updatedAt;
    let streakCount = goal.streakCount || 0;

    if (!lastUpdate) {
      streakCount = 1;
    } else {
      const todayUtc = Date.UTC(
        today.getUTCFullYear(),
        today.getUTCMonth(),
        today.getUTCDate(),
      );
      const lastUtc = Date.UTC(
        lastUpdate.getUTCFullYear(),
        lastUpdate.getUTCMonth(),
        lastUpdate.getUTCDate(),
      );
      const daysDiff = Math.floor((todayUtc - lastUtc) / 86400000);
      if (daysDiff === 1) {
        streakCount += 1;
      } else if (daysDiff > 1) {
        streakCount = 1;
      }
    }

    await this.prisma.learningGoal.update({
      where: { id: goal.id },
      data: { streakCount },
    });
  }

  private calculateCompletionPoints(goal: LearningGoalWithMilestones): number {
    let points = 100;

    switch (goal.priority) {
      case 3: // critical - was GoalPriority.critical
        points += 50;
        break;
      case 2: // high - was GoalPriority.high
        points += 30;
        break;
      case 1: // medium - was GoalPriority.medium
        points += 10;
        break;
      case 0: // low - was GoalPriority.low
        points += 5;
        break;
    }

    points += (goal.streakCount || 0) * 5;

    const milestoneCount = goal.milestones?.length || 0;
    points += milestoneCount * 10;

    return points;
  }

  private generateSpecificSuggestion(
    goalData: Partial<CreateLearningGoalDto>,
  ): string {
    const category = goalData.category;
    const cat = category as GoalCategory;
    const suggestions: { [key in GoalCategory]?: string } = {
      [GoalCategory.study_time]:
        'Study for a specific number of hours per day/week',
      [GoalCategory.course_completion]: 'Complete specific courses or modules',
      [GoalCategory.assessment_score]:
        'Achieve a specific score on assessments',
      [GoalCategory.skill_mastery]:
        'Master specific clinical skills or competencies',
      [GoalCategory.streak_maintenance]:
        'Maintain consistent daily study habits',
      [GoalCategory.learning_path]: 'Complete milestones in a learning path',
      [GoalCategory.clinical_cases]: 'Complete clinical case studies',
    };

    return suggestions[cat] || 'Define exactly what you want to achieve';
  }

  private generateMeasurableSuggestion(
    goalData: Partial<CreateLearningGoalDto>,
  ): string {
    const targetCriteria = goalData.targetCriteria;
    if (targetCriteria?.type === 'numeric') {
      return `Track progress towards ${targetCriteria.targetValue} ${
        targetCriteria.unit || 'units'
      }`;
    }
    return 'Define how you will measure progress with specific numbers or percentages';
  }

  private generateAchievableSuggestion(
    _goalData: Partial<CreateLearningGoalDto>,
  ): string {
    return 'Ensure the goal is challenging but realistic based on your current schedule and commitments';
  }

  private generateRelevantSuggestion(
    goalData: Partial<CreateLearningGoalDto>,
  ): string {
    const category = goalData.category;
    const cat = category as GoalCategory;
    const suggestions: { [key in GoalCategory]?: string } = {
      [GoalCategory.assessment_score]:
        'Aligns with assessment preparation timeline',
      [GoalCategory.skill_mastery]: 'Supports clinical competency development',
      [GoalCategory.custom]: 'Relevant to your chosen medical specialty',
      [GoalCategory.learning_path]: 'Supports structured learning journey',
      [GoalCategory.clinical_cases]: 'Enhances clinical case analysis skills',
    };

    return (
      suggestions[cat] ||
      'Ensure this goal supports your broader medical education objectives'
    );
  }

  private generateTimeBoundSuggestion(
    goalData: Partial<CreateLearningGoalDto>,
  ): string {
    const startDate = goalData.startDate;
    const targetDate = goalData.targetDate;

    if (startDate && targetDate) {
      const days = Math.ceil(
        (targetDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24),
      );
      return `Complete within ${days} days (${Math.ceil(days / 7)} weeks)`;
    }

    return 'Set a specific deadline for achieving this goal';
  }

  async getRecommendedGoals(
    userId: string,
    limit: number = 5,
  ): Promise<RecommendedGoalsResponseDto> {
    this.logger.log(`Fetching recommendations for user ${userId}`);

    try {
      // 1. Get study recommendations from learning-analytics service (gRPC-based)
      const studyRecs =
        await this.learningAnalyticsService.generateStudyRecommendations(
          userId,
          [],
        );

      // 2. Get collaborative recommendations from peers
      const peerRecs =
        await this.learningAnalyticsService.getCollaborativeRecommendations(
          userId,
          5,
        );

      // 3. Get trending learning paths
      const trendingPaths =
        await this.learningAnalyticsService.getTrendingPaths(5);

      const candidatePathIds = [
        ...new Set([
          ...peerRecs.map(recommendation => recommendation.item_id),
          ...trendingPaths.map(path => path.path_id),
          ...studyRecs
            .map(recommendation => recommendation.resourceId)
            .filter((id): id is string => typeof id === 'string'),
        ]),
      ];
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { careerStage: true },
      });
      const careerStage = normalizeCareerStage(user?.careerStage);
      const candidatePaths = candidatePathIds.length
        ? await this.prisma.learningPath.findMany({
            where: { id: { in: candidatePathIds } },
            select: {
              id: true,
              title: true,
              description: true,
              status: true,
              targetCareerStages: true,
            },
          })
        : [];
      const candidatePathsById = new Map(
        candidatePaths.map(path => [path.id, path]),
      );
      const eligiblePathIds = new Set(
        candidatePaths
          .filter(
            path =>
              path.status === 'published' &&
              careerStage !== null &&
              evaluateLearningPathEligibility(
                path.targetCareerStages,
                careerStage,
              ).eligible,
          )
          .map(path => path.id),
      );
      const [completedPaths, completedPathGoals] = eligiblePathIds.size
        ? await Promise.all([
            this.prisma.learningPathProgress.findMany({
              where: {
                userId,
                learningPathId: { in: [...eligiblePathIds] },
                status: ProgressStatus.completed,
              },
              select: { learningPathId: true },
            }),
            this.prisma.learningGoal.findMany({
              where: {
                userId,
                learningPathId: { in: [...eligiblePathIds] },
                status: ProgressStatus.completed,
              },
              select: { learningPathId: true },
            }),
          ])
        : [[], []];
      const completedPathIds = new Set(
        [...completedPaths, ...completedPathGoals].map(
          progress => progress.learningPathId,
        ).filter((id): id is string => typeof id === 'string'),
      );
      const recommendedPathIds = new Set(
        [...eligiblePathIds].filter(id => !completedPathIds.has(id)),
      );
      const filteredPeerRecs = peerRecs.filter(recommendation =>
        recommendedPathIds.has(recommendation.item_id),
      );
      const filteredTrendingPaths = trendingPaths.filter(path =>
        recommendedPathIds.has(path.path_id),
      );
      const filteredStudyRecs = studyRecs.filter(recommendation => {
        const resourceId = recommendation.resourceId;
        if (typeof resourceId !== 'string') return true;
        const path = candidatePathsById.get(resourceId);
        return !path || recommendedPathIds.has(path.id);
      });

      // Fetch Exam Mappings for relevant topics to boost priority.
      const examMappings = await this.prisma.examMapping.findMany({
        where: {
          topicId: {
            in: filteredPeerRecs.map(recommendation => recommendation.item_id),
          },
        },
        include: { topic: true },
      });

      const mappingMap = new Map(examMappings.map((m) => [m.topicId, m]));

      const recommendations: RecommendedGoalDto[] = [];

      // Add recommendations returned by Rust analytics
      filteredStudyRecs.forEach((rec) => {
        recommendations.push({
          title: rec.recommendation,
          description: `Estimated study time: ${rec.estimatedTimeHours} hours`,
          category: GoalCategory.course_completion,
          type: GoalType.shortTerm,
          recommendationReason: `Priority: ${rec.priority}`,
          recommendationSource: GoalRecommendationSource.PERFORMANCE_ANALYTICS,
          relatedId: rec.resourceId,
        });
      });

      const pathRecommendations = new Map<string, RecommendedGoalDto>();

      // Add collaborative recommendations
      filteredPeerRecs.forEach((rec) => {
        const mapping = mappingMap.get(rec.item_id);
        const path = candidatePathsById.get(rec.item_id);
        if (!path) return;
        const stakeInfo = mapping
          ? ` - 🔥 High Stakes: ${mapping.examType}`
          : '';

        pathRecommendations.set(rec.item_id, {
          title: path.title,
          description: path.description?.trim() || '',
          category: GoalCategory.learning_path,
          type: GoalType.longTerm,
          recommendationReason: `${rec.reason} (${(rec.score * 100).toFixed(0)}% match)${stakeInfo}`,
          recommendationSource: GoalRecommendationSource.PEER_TRENDS,
          relatedId: rec.item_id,
          examStake: mapping?.correlation,
          examType: mapping?.examType,
        });
      });

      // Add trending paths without duplicating paths already recommended by peers.
      filteredTrendingPaths.forEach((path) => {
        const learningPath = candidatePathsById.get(path.path_id);
        if (!learningPath) return;

        const enrollmentReason = path.enrollments > 0
          ? `${path.enrollments} enrollment${path.enrollments === 1 ? '' : 's'}`
          : '';
        const existingRecommendation = pathRecommendations.get(path.path_id);

        if (existingRecommendation) {
          if (enrollmentReason) {
            existingRecommendation.recommendationReason += ` · ${enrollmentReason}`;
          }
          return;
        }

        pathRecommendations.set(path.path_id, {
          title: learningPath.title,
          description: learningPath.description?.trim() || '',
          category: GoalCategory.learning_path,
          type: GoalType.longTerm,
          recommendationReason: enrollmentReason,
          recommendationSource: GoalRecommendationSource.PERFORMANCE_ANALYTICS,
          relatedId: path.path_id,
        });
      });

      recommendations.push(...pathRecommendations.values());

      // Order by exam stake (highest first)
      recommendations.sort((a, b) => (b.examStake || 0) - (a.examStake || 0));

      return { recommendations: recommendations.slice(0, limit) };
    } catch (error) {
      this.logger.error(
        `Failed to fetch recommendations for user ${userId}`,
        error,
      );
      throw error;
    }
  }

  /**
   * GOAL-005: Cascade deadline extension to dependent goals
   */
  async cascadeDeadlineToDependent(
    goalId: string,
    newDeadline: Date,
    userId: string,
    inheritedDaysExtended?: number,
  ): Promise<void> {
    const dependentGoals = await (this.prisma as any).learningGoal.findMany({
      where: {
        userId,
        dependsOnGoalId: goalId,
      },
    });

    if (dependentGoals.length === 0) {
      return;
    }

    // Calculate days extended
    const parentGoal = await this.prisma.learningGoal.findUnique({
      where: { id: goalId },
    });
    if (!parentGoal) {
      return;
    }
    const daysExtended =
      inheritedDaysExtended ??
      (parentGoal?.targetDate
        ? Math.ceil(
            (newDeadline.getTime() -
              new Date(parentGoal.targetDate).getTime()) /
              (1000 * 60 * 60 * 24),
          )
        : 0);

    if (daysExtended === 0) {
      return;
    }

    // Cascade to all dependents
    for (const dep of dependentGoals) {
      if (dep.targetDate) {
        const newDepDeadline = new Date(dep.targetDate);
        newDepDeadline.setDate(newDepDeadline.getDate() + daysExtended);

        await this.prisma.learningGoal.update({
          where: { id: dep.id },
          data: {
            targetDate: newDepDeadline,
            escalationLevel: 0,
            lastEscalatedAt: null,
            metadata: {
              ...((dep.metadata as Prisma.JsonObject) || {}),
              extensionReason: `Parent goal ${parentGoal.title} extended by ${daysExtended} days`,
            },
          },
        });

        this.logger.log(
          `Cascaded ${daysExtended} day extension from goal ${goalId} to dependent ${dep.id}`,
        );

        // Recursively cascade to children's children
        await this.cascadeDeadlineToDependent(
          dep.id,
          newDepDeadline,
          userId,
          daysExtended,
        );
      }
    }
  }

  /**
   * GOAL-005: Mark dependent goals as blocked when parent fails
   */
  async blockDependentGoals(
    parentGoalId: string,
    userId: string,
    reason: string,
  ): Promise<void> {
    const dependentGoals = await (this.prisma as any).learningGoal.findMany({
      where: {
        userId,
        dependsOnGoalId: parentGoalId,
      },
    });
    for (const dep of dependentGoals) {
      await (this.prisma as any).learningGoal.update({
        where: { id: dep.id },
        data: {
          blockedReason: reason,
          status: ProgressStatus.dropped,
          lifecycleStatus: GoalLifecycleStatus.blocked,
        },
      });

      await this.notificationsService.create(
        userId,
        `Goal "${dep.title}" is now blocked: ${reason}`,
        'warning',
        { goalId: dep.id, parentGoalId, type: 'goal_blocked' },
      );

      this.logger.warn(
        `Goal ${dep.id} blocked due to parent goal ${parentGoalId} failure`,
      );
    }
  }

  /**
   * GOAL-005: Validate no circular dependencies
   */
  async validateNoCycle(
    goalId: string,
    potentialParentId: string | null,
    userId?: string,
  ): Promise<boolean> {
    if (!potentialParentId) {
      return true; // No dependency, no cycle
    }

    if (goalId === potentialParentId) {
      return false; // Direct self-reference
    }

    // Traverse up the dependency chain
    let currentId: string | null = potentialParentId;
    const visited = new Set<string>([goalId]);

    while (currentId) {
      if (visited.has(currentId)) {
        return false; // Cycle detected
      }

      visited.add(currentId);

      const parentGoalResult: any = await (
        this.prisma as any
      ).learningGoal.findUnique({
        where: { id: currentId },
        select: { dependsOnGoalId: true, userId: true },
      });
      if (
        userId &&
        (!parentGoalResult || parentGoalResult.userId !== userId)
      ) {
        return false;
      }

      currentId = parentGoalResult?.dependsOnGoalId ?? null;
    }

    return true; // No cycle
  }

  async getActiveGoals(userId: string): Promise<any[]> {
    return this.findAll(userId, { status: 'active' });
  }

  async getCompletedGoals(userId: string): Promise<any[]> {
    return this.findAll(userId, { status: 'completed' });
  }

  async getUserStreakInfo(userId: string) {
    const analytics = await this.getAnalytics(userId);
    return analytics.streakData;
  }

  async startGoal(id: string, userId: string): Promise<any> {
    return this.update(id, { status: GoalStatus.active }, userId);
  }

  async pauseGoal(id: string, userId: string): Promise<any> {
    return this.update(id, { status: GoalStatus.paused }, userId);
  }

  async resumeGoal(id: string, userId: string): Promise<any> {
    return this.update(id, { status: GoalStatus.active }, userId);
  }

  async cancelGoal(id: string, userId: string): Promise<any> {
    return this.update(id, { status: GoalStatus.cancelled }, userId);
  }

  async completeGoal(id: string, userId: string): Promise<any> {
    return this.update(id, { status: 'completed' }, userId);
  }

  async abandonGoal(id: string, userId: string): Promise<any> {
    const goal = await this.findOne(id, userId);
    const current = this.mapLifecycleStatus(goal);
    this.assertValidGoalLifecycleTransition(
      current,
      GoalLifecycleStatus.abandoned,
    );
    const updated = await (this.prisma as any).learningGoal.update({
      where: { id },
      data: {
        status: ProgressStatus.dropped,
        lifecycleStatus: GoalLifecycleStatus.abandoned,
        completedAt: null,
        updatedAt: new Date(),
      },
      include: {
        course: true,
        learningPath: true,
        dependsOn: true,
        dependencies: true,
      },
    });
    await this.blockDependentGoals(
      id,
      userId,
      `Parent goal "${goal.title}" was abandoned`,
    );
    await this.invalidateGoalAnalytics(userId);
    return this.mapGoalResponse(updated);
  }

  async updateGoalProgress(
    goalId: string,
    updateDto: any,
    userId: string,
  ): Promise<LearningGoalProgress> {
    return this.addProgressEntry(goalId, userId, {
      entryType: updateDto.entryType || ProgressEntryType.manual,
      progressValue: Number(updateDto.progressValue || updateDto.progress_value || 0),
      notes: updateDto.notes,
      idempotencyKey:
        typeof updateDto.idempotencyKey === 'string'
          ? updateDto.idempotencyKey
          : undefined,
      metadata:
        updateDto.metadata && typeof updateDto.metadata === 'object'
          ? updateDto.metadata
          : undefined,
    });
  }

  async getGoalAnalytics(goalId: string, userId: string): Promise<any> {
    const goal = await this.prisma.learningGoal.findFirst({
      where: { id: goalId, userId },
      include: { LearningGoalProgress: true },
    });
    if (!goal) {
      throw new NotFoundException('Goal not found');
    }
    const lifecycleStatus = this.mapLifecycleStatus(goal);
    const history = goal.LearningGoalProgress
      .slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      goalId,
      progress: typeof goal.progress === 'number'
        ? Math.min(100, Math.max(0, goal.progress))
        : 0,
      status: lifecycleStatus,
      targetDate: goal.targetDate,
      completedAt: goal.completedAt,
      history,
    };
  }

  async getGoalsOverview(userId: string): Promise<any> {
    try {
      return await this.learningAnalyticsService.getGoalAnalytics(userId);
    } catch (error) {
      this.logger.warn(
        `AI Analytics Service failed, falling back to local calculation: ${getErrorMessage(
          error,
        )}`,
      );
      return await this.getAnalytics(userId);
    }
  }
}
