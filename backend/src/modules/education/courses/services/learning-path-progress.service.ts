// src/modules/progress/services/learning-path-progress.service.ts
import {
  Inject,
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import {
  LearningPathProgress,
  LearningPathMilestone,
  Prisma,
  ProgressStatus,
  UserActivityType,
  LearningPathStatus,
} from '@prisma/client';
import {
  LearningPathStartDto,
  LearningPathUpdateDto,
} from '#common/dto/learning-paths.dto';
import { PathStructure } from '#common/dto/learning.dto';
import {
  PhaseProgress,
  ModuleProgress,
  MilestoneAchieved,
  LearningPathAnalytics,
} from '#common/dto/progress.dto';
import {
  normalizeProgressArray,
  mapProgressByKey,
} from '../utils/path-progress-normalizer';
import { LearningPathEligibilityService } from './learning-path-eligibility.service';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';

@Injectable()
export class LearningPathProgressService {
  private readonly learningPathEligibilityService: Pick<
    LearningPathEligibilityService,
    'assertEligible'
  >;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(LearningPathEligibilityService)
    eligibilityService: Pick<
      LearningPathEligibilityService,
      'assertEligible'
    >,
  ) {
    this.learningPathEligibilityService = eligibilityService;
  }

  private async findEnrollment(userId: string, learningPathId: string) {
    const progressClient = this.prisma?.learningPathProgress;
    if (!progressClient) {
      return null;
    }

    if (typeof progressClient.findUnique === 'function') {
      return progressClient.findUnique({
        where: {
          userId_learningPathId: {
            userId,
            learningPathId,
          },
        },
      });
    }

    if (typeof progressClient.findFirst === 'function') {
      return progressClient.findFirst({
        where: { userId, learningPathId },
      });
    }

    return null;
  }

  async startLearningPath(
    userId: string,
    startDto: LearningPathStartDto,
  ): Promise<LearningPathProgress> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const learningPath = await this.prisma.learningPath.findUnique({
      where: { id: startDto.learningPathId },
      include: {
        milestones: true,
        phases: {
          include: { modules: { orderBy: { order: 'asc' } } },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!learningPath) {
      throw new NotFoundException('Learning path not found');
    }

    if (learningPath.status !== LearningPathStatus.published) {
      throw new BadRequestException('Learning path is not available for enrollment');
    }

    this.learningPathEligibilityService.assertEligible(learningPath, user);

    const existing = await this.findEnrollment(userId, startDto.learningPathId);
    if (existing) {
      if (existing.status === ProgressStatus.completed) {
        throw new BadRequestException(
          'A completed learning path cannot be re-enrolled or reopened.',
        );
      }
      if (existing.status === ProgressStatus.dropped) {
        throw new BadRequestException(
          'A withdrawn learning path cannot be reactivated from the enrollment endpoint.',
        );
      }
      if (existing.status === ProgressStatus.paused) {
        throw new BadRequestException(
          'This learning path is paused; resume it instead of re-enrolling.',
        );
      }
      return existing;
    }

    const { phaseProgress, moduleProgress } = this.createProgressStructure(
      learningPath.phases,
    );

    const enrolledAt = new Date();
    let progress: LearningPathProgress;
    try {
      progress = await this.prisma.$transaction(async transaction => {
        const createdProgress = await transaction.learningPathProgress.create({
          data: {
            user: { connect: { id: userId } },
            learningPath: { connect: { id: startDto.learningPathId } },
            status: ProgressStatus.inProgress,
            overallProgressPercentage: 0,
            phaseProgress: phaseProgress as unknown as Prisma.JsonArray,
            moduleProgress: moduleProgress as unknown as Prisma.JsonArray,
            milestonesAchieved: [],
            totalTimeSpentMinutes: 0,
            startedAt: enrolledAt,
            lastAccessedAt: enrolledAt,
            streakDays: 0,
            lastActivityDate: enrolledAt,
            analytics: {
              study_sessions: [],
              performance_trends: [],
              preferences: startDto.preferences
                ? { ...startDto.preferences }
                : {},
              learning_velocity: {
                modules_per_week: 0,
                hours_per_week: 0,
                consistency_score: 0,
              },
            },
          },
        });

        await writeApplicationOutboxEvent(transaction, {
          eventType: 'learning-path.enrolled',
          aggregateId: createdProgress.id,
          dedupeKey: `learning-path-enrolled:${userId}:${startDto.learningPathId}`,
          payload: {
            userId,
            pathId: startDto.learningPathId,
            enrollmentData: { timestamp: enrolledAt.toISOString() },
          },
        });
        return createdProgress;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const concurrentEnrollment = await this.findEnrollment(
          userId,
          startDto.learningPathId,
        );
        if (concurrentEnrollment) {
          return concurrentEnrollment;
        }
      }
      throw error;
    }

    // analytics (enrollment count)
    await this.updateLearningPathEnrollmentCount(startDto.learningPathId);
    return progress;
  }

  async updateProgress(
    userId: string,
    learningPathId: string,
    dto: LearningPathUpdateDto,
  ): Promise<LearningPathProgress> {
    if (
      typeof dto.idempotencyKey !== 'string' ||
      dto.idempotencyKey.trim().length === 0 ||
      dto.idempotencyKey.length > 200
    ) {
      throw new BadRequestException(
        'An idempotency key of at most 200 characters is required for learning-path progress updates.',
      );
    }

    const now = new Date();
    if (
      dto.clientTimestamp !== undefined &&
      (!Number.isSafeInteger(dto.clientTimestamp) ||
        !Number.isFinite(new Date(dto.clientTimestamp).getTime()))
    ) {
      throw new BadRequestException(
        'clientTimestamp must be a valid epoch timestamp in milliseconds.',
      );
    }
    if (
      dto.clientTimestamp !== undefined &&
      dto.clientTimestamp > Date.now() + 5 * 60 * 1000
    ) {
      throw new BadRequestException(
        'clientTimestamp cannot be more than five minutes in the future.',
      );
    }
    const occurredAt =
      dto.clientTimestamp !== undefined
        ? new Date(dto.clientTimestamp)
        : now;

    if (!dto.moduleId) {
      throw new BadRequestException(
        'moduleId is required when updating learning-path progress',
      );
    }

    const sourceFingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          moduleId: dto.moduleId,
          phaseId: dto.phaseId,
          moduleStatus: dto.moduleStatus,
          progressPercentage: dto.progressPercentage,
          timeSpentMinutes: dto.timeSpentMinutes,
          score: dto.score,
          notes: dto.notes,
          clientTimestamp: dto.clientTimestamp,
          expectedRevision: dto.expectedRevision,
        }),
      )
      .digest('hex');

    const updatedProgress = await this.prisma.$transaction(async (tx) => {
      const progressClient = tx.learningPathProgress;
      const progress =
        typeof progressClient.findFirst === 'function'
          ? await progressClient.findFirst({
              where: { userId, learningPathId },
              include: {
                learningPath: {
                  include: {
                    phases: {
                      include: { modules: { orderBy: { order: 'asc' } } },
                      orderBy: { order: 'asc' },
                    },
                  },
                },
              },
            })
          : typeof progressClient.findUnique === 'function'
            ? await progressClient.findUnique({
                where: { userId_learningPathId: { userId, learningPathId } },
                include: {
                  learningPath: {
                    include: {
                      phases: {
                        include: { modules: { orderBy: { order: 'asc' } } },
                        orderBy: { order: 'asc' },
                      },
                    },
                  },
                },
              })
            : await this.prisma.learningPathProgress.findFirst({
                where: { userId, learningPathId },
                include: {
                  learningPath: {
                    include: {
                      phases: {
                        include: { modules: { orderBy: { order: 'asc' } } },
                        orderBy: { order: 'asc' },
                      },
                    },
                  },
                },
              });
      if (!progress) {
        throw new NotFoundException('Learning path progress not found');
      }
      if (
        dto.expectedRevision !== undefined &&
        dto.expectedRevision !== (progress.revision ?? 0)
      ) {
        throw new ConflictException({
          message:
            'Learning-path progress changed on another device. Refresh and retry.',
          expectedRevision: dto.expectedRevision,
          currentRevision: progress.revision ?? 0,
        });
      }
      if (progress.status === ProgressStatus.completed) {
        return progress;
      }
      if (
        progress.status === ProgressStatus.dropped ||
        progress.status === ProgressStatus.paused
      ) {
        throw new BadRequestException(
          'Paused or withdrawn learning paths must be resumed before progress updates.',
        );
      }

      const sourceKey =
        `learning-path-progress:${userId}:${learningPathId}:${dto.idempotencyKey}`;
      const activity = await tx.userActivity.createMany({
        data: [
          {
            userId,
            sourceKey,
            type: UserActivityType.LEARNING,
            description: `Studied learning path module: ${dto.moduleId}`,
            details: {
              sourceType: 'learning_path_progress',
              sourceId: dto.idempotencyKey,
              sourceFingerprint,
              learningPathId,
              moduleId: dto.moduleId,
              progressPercentage: progress.overallProgressPercentage,
              timeSpentMinutes: dto.timeSpentMinutes ?? 0,
              occurredAt: occurredAt.toISOString(),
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
            'The idempotency key was already used for a different learning-path update.',
          );
        }
        return tx.learningPathProgress.findUniqueOrThrow({
          where: { id: progress.id },
        });
      }

      const wasCompleted =
        String(progress.status) === ProgressStatus.completed;
      const initialStructure = this.createProgressStructure(
        progress.learningPath.phases,
      );
      const existingModules = mapProgressByKey<ModuleProgress>(
        progress.moduleProgress,
        'moduleId',
      );
      progress.moduleProgress = initialStructure.moduleProgress.map((module) => ({
        ...module,
        ...existingModules[module.moduleId],
      }));
      const existingPhases = mapProgressByKey<PhaseProgress>(
        progress.phaseProgress,
        'phaseId',
      );
      progress.phaseProgress = initialStructure.phaseProgress.map((phase) => ({
        ...phase,
        ...existingPhases[phase.phaseId],
      })) as unknown as Prisma.JsonArray;

      const moduleProgress = normalizeProgressArray<ModuleProgress>(
        progress.moduleProgress,
      );
      const m = moduleProgress.find((x) => x.moduleId === dto.moduleId);
      if (!m) {
        throw new NotFoundException(
          `Module ${dto.moduleId} is not part of learning path ${learningPathId}`,
        );
      }
      if (dto.phaseId && dto.phaseId !== m.phaseId) {
        throw new BadRequestException(
          `Module ${dto.moduleId} does not belong to phase ${dto.phaseId}`,
        );
      }

      const phase = progress.learningPath.phases.find((p) =>
        p.modules.some((module) => module.id === dto.moduleId),
      );
      const moduleDefinition = phase?.modules.find(
        (module) => module.id === dto.moduleId,
      );
      if (!phase || !moduleDefinition) {
        throw new NotFoundException(
          `Module ${dto.moduleId} is not part of learning path ${learningPathId}`,
        );
      }
      const moduleType =
        (moduleDefinition.type as string | undefined) ?? 'course';

      let verifiedCompletion = false;
      let verifiedProgress = 0;
      if (moduleType === 'course') {
        const courseId = moduleDefinition.courseId ?? moduleDefinition.resourceId;
        const evidence =
          courseId && typeof tx.progress?.findFirst === 'function'
            ? await tx.progress.findFirst({
                where: {
                  userId,
                  courseId,
                  unitId: null,
                  topicId: null,
                  materialId: null,
                },
                orderBy: { updatedAt: 'desc' },
                select: { status: true, progressPercentage: true, isCompleted: true },
              })
            : null;
        verifiedCompletion =
          Boolean(evidence?.isCompleted) ||
          evidence?.status === ProgressStatus.completed ||
          (evidence?.progressPercentage ?? 0) >= 100;
        verifiedProgress = verifiedCompletion ? 100 : (evidence?.progressPercentage ?? 0);
      } else if (moduleType === 'unit') {
        const evidence = await tx.progress.findFirst({
          where: {
            userId,
            unitId: moduleDefinition.unitId ?? moduleDefinition.resourceId,
            topicId: null,
            materialId: null,
          },
          orderBy: { updatedAt: 'desc' },
          select: { status: true, progressPercentage: true, isCompleted: true },
        });
        verifiedCompletion =
          Boolean(evidence?.isCompleted) ||
          evidence?.status === ProgressStatus.completed ||
          (evidence?.progressPercentage ?? 0) >= 100;
        verifiedProgress = verifiedCompletion ? 100 : (evidence?.progressPercentage ?? 0);
      } else if (moduleType === 'assessment') {
        const evidence = await tx.quizAttempt.findFirst({
          where: {
            userId,
            quizId: moduleDefinition.quizId ?? moduleDefinition.resourceId,
            isPassed: true,
            completedAt: { not: null },
          },
          orderBy: { completedAt: 'desc' },
          select: { percentage: true },
        });
        verifiedCompletion = Boolean(evidence);
        verifiedProgress = evidence?.percentage ?? 0;
      } else if (moduleType === 'clinical_case') {
        const evidence = await tx.caseAttempt.findFirst({
          where: {
            userId,
            caseId: moduleDefinition.resourceId,
            completed: true,
            completedAt: { not: null },
          },
          orderBy: { completedAt: 'desc' },
          select: { id: true },
        });
        verifiedCompletion = Boolean(evidence);
        verifiedProgress = verifiedCompletion ? 100 : 0;
      } else if (moduleType === 'resource') {
        const evidence = await tx.progress.findFirst({
          where: {
            userId,
            OR: [
              { materialId: moduleDefinition.resourceId },
              { topicId: moduleDefinition.resourceId },
            ],
          },
          orderBy: { updatedAt: 'desc' },
          select: { status: true, progressPercentage: true, isCompleted: true },
        });
        verifiedCompletion =
          Boolean(evidence?.isCompleted) ||
          evidence?.status === ProgressStatus.completed ||
          (evidence?.progressPercentage ?? 0) >= 100;
        verifiedProgress = evidence?.progressPercentage ?? 0;
      } else if (moduleType === 'milestone') {
        throw new BadRequestException(
          'Milestone modules are derived from server-evaluated milestone criteria.',
        );
      } else {
        throw new BadRequestException(
          `Unsupported learning-path module type: ${String(moduleType)}`,
        );
      }

      if (dto.moduleStatus === 'completed' && !verifiedCompletion) {
        throw new BadRequestException(
          'Module completion requires qualifying canonical evidence.',
        );
      }
      if (verifiedCompletion) {
        m.status = 'completed';
        m.progressPercentage = 100;
      } else {
        m.status = dto.moduleStatus === 'notStarted' ? 'notStarted' : 'inProgress';
        m.progressPercentage =
          dto.progressPercentage !== undefined
            ? Math.min(dto.progressPercentage, verifiedProgress)
            : verifiedProgress;
      }
      if (dto.timeSpentMinutes && dto.timeSpentMinutes > 0) {
        m.timeSpentMinutes = (m.timeSpentMinutes ?? 0) + dto.timeSpentMinutes;
        progress.totalTimeSpentMinutes += dto.timeSpentMinutes;
      }
      if (dto.score !== undefined && moduleType === 'assessment') {
        m.best_score = Math.max(m.best_score || 0, dto.score);
      }
      if (dto.notes) m.notes = dto.notes;
      m.attempts = (m.attempts || 0) + 1;

      this.updatePhaseProgress(progress, m.phaseId);
      progress.overallProgressPercentage = this.calculateOverallProgress(progress);
      progress.lastAccessedAt = occurredAt;
      this.updateStreak(progress);
      const milestoneRecords =
        typeof tx.learningPathMilestone?.findMany === 'function'
          ? await tx.learningPathMilestone.findMany({
              where: { learningPathId, status: 'active' as any },
            })
          : [];
      const milestonesAchieved = normalizeProgressArray<MilestoneAchieved>(
        progress.milestonesAchieved,
      );
      const newlyAchievedMilestones: LearningPathMilestone[] = [];
      for (const milestone of milestoneRecords) {
        if (milestonesAchieved.some((item) => item.milestone_id === milestone.id)) continue;
        if (this.evaluateMilestoneCriteria(milestone, progress)) {
          milestonesAchieved.push({
            milestone_id: milestone.id,
            achieved_at: now,
            notes: `Milestone achieved: ${milestone.title}`,
          });
          newlyAchievedMilestones.push(milestone);
        }
      }
      progress.milestonesAchieved =
        milestonesAchieved as unknown as Prisma.JsonArray;
      this.addStudySession(progress, dto.timeSpentMinutes || 0, dto.moduleId);

      if (this.evaluateServerCompletion(progress)) {
        progress.overallProgressPercentage = 100;
        progress.status = ProgressStatus.completed;
        progress.completedAt ??= now;
      } else {
        progress.status = ProgressStatus.inProgress;
        progress.completedAt = null;
      }

      const progressUpdateData = {
          overallProgressPercentage: progress.overallProgressPercentage,
          status: progress.status,
          completedAt: progress.completedAt,
          lastAccessedAt: progress.lastAccessedAt,
          moduleProgress: progress.moduleProgress || Prisma.DbNull,
          phaseProgress: progress.phaseProgress || Prisma.DbNull,
          totalTimeSpentMinutes: progress.totalTimeSpentMinutes,
          streakDays: progress.streakDays,
          lastActivityDate: progress.lastActivityDate,
          milestonesAchieved: progress.milestonesAchieved || Prisma.DbNull,
          analytics: progress.analytics || Prisma.DbNull,
          revision: (progress.revision ?? 0) + 1,
      };
      let progressUpdateCount = 0;
      if (typeof tx.learningPathProgress.updateMany === 'function') {
        const progressUpdate = await tx.learningPathProgress.updateMany({
          where: {
            id: progress.id,
            revision: progress.revision ?? 0,
          },
          data: progressUpdateData,
        });
        progressUpdateCount = progressUpdate.count;
      } else {
        await tx.learningPathProgress.update({
          where: { id: progress.id },
          data: progressUpdateData,
        });
        progressUpdateCount = 1;
      }
      if (progressUpdateCount !== 1) {
        throw new ConflictException(
          'Learning-path progress changed on another device. Refresh and retry.',
        );
      }
      const updated = await tx.learningPathProgress.findUniqueOrThrow({
        where: { id: progress.id },
      });
      await writeApplicationOutboxEvent(tx, {
        eventType: 'learning-path.progress.updated',
        aggregateId: progress.id,
        dedupeKey: `learning-path-progress-updated:${progress.id}:${dto.idempotencyKey}`,
        payload: {
          userId,
          learningPathId,
          progressPercentage: updated.overallProgressPercentage,
        },
      });
      for (const milestone of newlyAchievedMilestones) {
        await writeApplicationOutboxEvent(tx, {
          eventType: 'integration.milestone-achieved',
          aggregateId: progress.id,
          dedupeKey: `learning-path-milestone:${progress.id}:${milestone.id}`,
          payload: {
            userId,
            pathId: learningPathId,
            milestoneId: milestone.id,
            achievedAt: occurredAt.toISOString(),
          },
        });
      }
      if (!wasCompleted && updated.status === ProgressStatus.completed) {
        await writeApplicationOutboxEvent(tx, {
          eventType: 'learning-path.completed',
          aggregateId: progress.id,
          dedupeKey: `learning-path-completed:${progress.id}:${dto.idempotencyKey}`,
          payload: {
            userId,
            learningPathId,
            completionData: {
              progressPercentage: updated.overallProgressPercentage,
              status: updated.status,
              completedAt: updated.completedAt?.toISOString() ?? null,
            },
          },
        });
      }
      return updated;
    });
    return updatedProgress;
  }

  async getProgress(
    userId: string,
    learningPathId: string,
  ): Promise<LearningPathProgress> {
    const progress = await this.prisma.learningPathProgress.findFirst({
      where: { userId, learningPathId },
      include: { learningPath: { include: { milestones: true } } },
    });
    if (!progress) {
      throw new NotFoundException('Learning path progress not found');
    }
    return progress;
  }

  private createProgressStructure(phasesInput: unknown): {
    phaseProgress: PhaseProgress[];
    moduleProgress: ModuleProgress[];
  } {
    const phases = Array.isArray(phasesInput)
      ? phasesInput
      : ((phasesInput as PathStructure | null)?.phases ?? []);
    return {
      phaseProgress: phases.flatMap((phase: any) => {
        const learnerModules = (phase.modules || []).filter(
          (module: any) =>
            module.type !== 'clinical_case' && module.type !== 'clinicalCase',
        );
        return learnerModules.length === 0 ? [] : [{
          phaseId: phase.id,
          title: phase.title,
          status: 'notStarted',
          progressPercentage: 0,
          modulesCompleted: [],
          modules: [],
          completed: false,
          currentModuleId: learnerModules[0]?.id,
        }];
      }),
      moduleProgress: phases.flatMap((phase: any) =>
        (phase.modules || [])
          .filter(
            (module: any) =>
              module.type !== 'clinical_case' && module.type !== 'clinicalCase',
          )
          .map((module: any) => ({
            moduleId: module.id,
            phaseId: phase.id,
            isRequired: module.isRequired !== false,
            status: 'notStarted',
            progressPercentage: 0,
            timeSpentMinutes: 0,
            attempts: 0,
          })),
      ),
    };
  }

  async getUserProgress(userId: string): Promise<LearningPathProgress[]> {
    return this.prisma.learningPathProgress.findMany({
      where: { userId },
      include: {
        learningPath: {
          include: {
            phases: {
              include: { modules: { orderBy: { order: 'asc' } } },
              orderBy: { order: 'asc' },
            },
          },
        },
      },
      orderBy: { lastAccessedAt: 'desc' },
    });
  }

  async getProgressAnalytics(
    userId: string,
    learningPathId: string,
  ): Promise<any> {
    const progress = await this.getProgress(userId, learningPathId);

    const moduleProgressArray = normalizeProgressArray<ModuleProgress>(
      progress.moduleProgress,
    );
    const totalModules = moduleProgressArray.length;
    const completedModules = moduleProgressArray.filter(
      (m) => m.status === 'completed',
    ).length;

    const phaseProgressArray = normalizeProgressArray<PhaseProgress>(
      progress.phaseProgress,
    );
    const totalPhases = phaseProgressArray.length;
    const completedPhases = phaseProgressArray.filter(
      (p) => p.status === 'completed',
    ).length;

    const totalMilestones =
      (progress as unknown as {
        learningPath?: { milestones?: LearningPathMilestone[] };
      }).learningPath?.milestones?.length ?? 0;
    const achievedMilestones = (
      progress.milestonesAchieved as unknown as MilestoneAchieved[]
    ).length;

    const estimatedCompletionDate = await this.calculateEstimatedCompletion(
      progress.id,
    );

    return {
      overallProgress: progress.overallProgressPercentage,
      timeSpentTotal: progress.totalTimeSpentMinutes,
      currentStreak: progress.streakDays,
      modulesCompleted: completedModules,
      modulesTotal: totalModules,
      phasesCompleted: completedPhases,
      phasesTotal: totalPhases,
      milestonesAchieved: achievedMilestones,
      milestonesTotal: totalMilestones,
      estimatedCompletionDate,
      learningVelocity: (progress.analytics as unknown as LearningPathAnalytics)
        ?.learning_velocity || {
        modules_per_week: 0,
        hours_per_week: 0,
        consistency_score: 0,
      },
    };
  }

  async pauseLearningPath(
    userId: string,
    learningPathId: string,
  ): Promise<LearningPathProgress> {
    return this.prisma.$transaction(async (tx) => {
      const progress = await tx.learningPathProgress.findFirst({
        where: { userId, learningPathId },
      });
      if (!progress) {
        throw new NotFoundException('Learning path progress not found');
      }
      if (progress.status === ProgressStatus.completed) {
        throw new BadRequestException('A completed learning path cannot be paused');
      }
      if (progress.status === ProgressStatus.dropped) {
        throw new BadRequestException('A withdrawn learning path cannot be paused');
      }
      if (progress.status !== ProgressStatus.inProgress) {
        throw new BadRequestException('Only an in-progress learning path can be paused');
      }
      const now = new Date();
      const pausedUpdate = await tx.learningPathProgress.updateMany({
        where: { id: progress.id, revision: progress.revision ?? 0 },
        data: {
          status: ProgressStatus.paused,
          lastAccessedAt: now,
          revision: (progress.revision ?? 0) + 1,
        },
      });
      if (pausedUpdate.count !== 1) {
        throw new ConflictException('Learning-path status changed concurrently. Refresh and retry.');
      }
      const paused = await tx.learningPathProgress.findUniqueOrThrow({
        where: { id: progress.id },
      });
      await writeApplicationOutboxEvent(tx, {
        eventType: 'learning-path.paused',
        aggregateId: paused.id,
        dedupeKey: `learning-path-paused:${paused.id}:${paused.revision}`,
        payload: { userId, learningPathId, pausedAt: now.toISOString() },
      });
      return paused;
    });
  }

  async resumeLearningPath(
    userId: string,
    learningPathId: string,
  ): Promise<LearningPathProgress> {
    return this.prisma.$transaction(async (tx) => {
      const progress = await tx.learningPathProgress.findFirst({
        where: { userId, learningPathId },
      });
      if (!progress) {
        throw new NotFoundException('Learning path progress not found');
      }
      if (progress.status !== ProgressStatus.paused) {
        throw new BadRequestException('Only a paused learning path can be resumed');
      }
      const now = new Date();
      const resumedUpdate = await tx.learningPathProgress.updateMany({
        where: { id: progress.id, revision: progress.revision ?? 0 },
        data: {
          status: ProgressStatus.inProgress,
          lastAccessedAt: now,
          revision: (progress.revision ?? 0) + 1,
        },
      });
      if (resumedUpdate.count !== 1) {
        throw new ConflictException('Learning-path status changed concurrently. Refresh and retry.');
      }
      const resumed = await tx.learningPathProgress.findUniqueOrThrow({
        where: { id: progress.id },
      });
      await writeApplicationOutboxEvent(tx, {
        eventType: 'learning-path.resumed',
        aggregateId: resumed.id,
        dedupeKey: `learning-path-resumed:${resumed.id}:${resumed.revision}`,
        payload: { userId, learningPathId, resumedAt: now.toISOString() },
      });
      return resumed;
    });
  }

  async withdrawLearningPath(
    userId: string,
    learningPathId: string,
  ): Promise<LearningPathProgress> {
    return this.prisma.$transaction(async (tx) => {
      const progress = await tx.learningPathProgress.findFirst({
        where: { userId, learningPathId },
      });
      if (!progress) {
        throw new NotFoundException('Learning path progress not found');
      }
      if (progress.status === ProgressStatus.completed) {
        throw new BadRequestException('A completed learning path cannot be withdrawn');
      }
      if (progress.status === ProgressStatus.dropped) {
        return progress;
      }
      if (
        progress.status !== ProgressStatus.inProgress &&
        progress.status !== ProgressStatus.paused
      ) {
        throw new BadRequestException('Only an active or paused learning path can be withdrawn');
      }
      const now = new Date();
      const withdrawnUpdate = await tx.learningPathProgress.updateMany({
        where: { id: progress.id, revision: progress.revision ?? 0 },
        data: {
          status: ProgressStatus.dropped,
          lastAccessedAt: now,
          completedAt: null,
          revision: (progress.revision ?? 0) + 1,
        },
      });
      if (withdrawnUpdate.count !== 1) {
        throw new ConflictException('Learning-path status changed concurrently. Refresh and retry.');
      }
      const withdrawn = await tx.learningPathProgress.findUniqueOrThrow({
        where: { id: progress.id },
      });
      await writeApplicationOutboxEvent(tx, {
        eventType: 'learning-path.withdrawn',
        aggregateId: withdrawn.id,
        dedupeKey: `learning-path-withdrawn:${withdrawn.id}`,
        payload: { userId, learningPathId, withdrawnAt: now.toISOString() },
      });
      return withdrawn;
    });
  }

  async completeLearningPath(
    userId: string,
    learningPathId: string,
  ): Promise<LearningPathProgress> {
    const progress = await this.getProgress(userId, learningPathId);
    if (progress.status === ProgressStatus.completed) return progress;
    if (
      progress.status === ProgressStatus.dropped ||
      progress.status === ProgressStatus.paused
    ) {
      throw new BadRequestException(
        'Paused or withdrawn learning paths cannot be manually completed',
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const progressClient = tx.learningPathProgress;
      const current =
        typeof progressClient.findFirst === 'function'
          ? await progressClient.findFirst({
              where: { userId, learningPathId },
              include: {
                learningPath: {
                  include: {
                    phases: {
                      include: { modules: true },
                      orderBy: { order: 'asc' },
                    },
                  },
                },
              },
            })
          : typeof progressClient.findUnique === 'function'
            ? await progressClient.findUnique({
                where: { userId_learningPathId: { userId, learningPathId } },
                include: {
                  learningPath: {
                    include: {
                      phases: {
                        include: { modules: true },
                        orderBy: { order: 'asc' },
                      },
                    },
                  },
                },
              })
            : await this.prisma.learningPathProgress.findFirst({
                where: { userId, learningPathId },
                include: {
                  learningPath: {
                    include: {
                      phases: {
                        include: { modules: true },
                        orderBy: { order: 'asc' },
                      },
                    },
                  },
                },
              });
      if (!current) throw new NotFoundException('Learning path progress not found');
      if (!this.evaluateServerCompletion(current)) {
        throw new BadRequestException(
          'Required modules and phase requirements are not complete',
        );
      }
      const now = new Date();
      const completedUpdate = await tx.learningPathProgress.updateMany({
        where: { id: current.id, revision: current.revision ?? 0 },
        data: {
          status: ProgressStatus.completed,
          completedAt: now,
          overallProgressPercentage: 100,
          revision: (current.revision ?? 0) + 1,
        },
      });
      if (completedUpdate.count !== 1) {
        throw new ConflictException('Learning-path progress changed concurrently. Refresh and retry.');
      }
      const completed = await tx.learningPathProgress.findUniqueOrThrow({
        where: { id: current.id },
      });
      await writeApplicationOutboxEvent(tx, {
        eventType: 'learning-path.completed',
        aggregateId: current.id,
        dedupeKey: `learning-path-completed:${current.id}`,
        payload: {
          userId,
          learningPathId,
          completionData: {
            progressPercentage: 100,
            status: ProgressStatus.completed,
            completedAt: now.toISOString(),
          },
        },
      });
      return completed;
    });
    await this.updateLearningPathCompletionStats(learningPathId);
    return updated;
  }

  private updatePhaseProgress(
    progress: LearningPathProgress,
    phaseId: string,
  ): void {
    if (!phaseId) {
      return;
    }
    const phaseProgress = normalizeProgressArray<PhaseProgress>(
      progress.phaseProgress,
    );
    const phase = phaseProgress.find((p: PhaseProgress) => p.phaseId === phaseId);
    if (!phase) {
     return;
    }

    const moduleProgress = normalizeProgressArray<ModuleProgress>(
      progress.moduleProgress,
    );
    const inPhase = moduleProgress.filter(
     (m: ModuleProgress) => m.phaseId === phaseId,
    );
    const requiredInPhase = inPhase.filter(
      (m: ModuleProgress & { isRequired?: boolean }) => m.isRequired !== false,
    );
    const completed = requiredInPhase.filter(
      (m: ModuleProgress) => m.status === 'completed',
    );
    const total = requiredInPhase.length;

    phase.progressPercentage =
      total > 0 ? (completed.length / total) * 100 : (inPhase.length > 0 ? 100 : 0);
    phase.modulesCompleted = completed.map((m) => m.moduleId);

    if (phase.progressPercentage === 100 && phase.status !== 'completed') {
      phase.status = 'completed';
      phase.completedAt = new Date();
    } else if (phase.progressPercentage > 0 && phase.status === 'notStarted') {
      phase.status = 'inProgress';
      phase.startedAt = new Date();
    }

    progress.phaseProgress = phaseProgress as unknown as Prisma.JsonArray;
  }

  private calculateOverallProgress(progress: LearningPathProgress): number {
    const moduleProgress = normalizeProgressArray<ModuleProgress>(
      progress.moduleProgress,
    );
    const required = moduleProgress.filter((module: ModuleProgress & { isRequired?: boolean }) =>
      module.isRequired !== false,
    );
    const total = required.length;
    if (total === 0) {
      return moduleProgress.length === 0 ? 0 : 100;
    }
    const sum = required.reduce(
      (s: number, m: ModuleProgress) => s + (m.progressPercentage || 0),
      0,
    );
    return Math.round(sum / total);
  }

  private evaluateServerCompletion(progress: LearningPathProgress): boolean {
    const modules = normalizeProgressArray<ModuleProgress & { isRequired?: boolean }>(
      progress.moduleProgress,
    );
    if (modules.length === 0) return false;
    const required = modules.filter((module) => module.isRequired !== false);
    if (
      required.length > 0 &&
      required.some(
        (module) =>
          module.status !== 'completed' &&
          (module.progressPercentage ?? 0) < 100,
      )
    ) {
      return false;
    }

    const phases = normalizeProgressArray<PhaseProgress>(
      progress.phaseProgress,
    );
    for (const phase of phases) {
      if (
        phase.status !== 'completed' &&
        (phase.progressPercentage ?? 0) < 100
      ) {
        return false;
      }
    }
    return true;
  }

  private updateStreak(progress: LearningPathProgress): void {
    const today = new Date();
    const last = progress.lastActivityDate;
    if (!last) {
      progress.streakDays = 1;
      progress.lastActivityDate = today;
      return;
    }
    const daysDiff = Math.floor(
      (today.getTime() - last.getTime()) / (1000 * 60 * 60 * 24),
    );
    if (daysDiff === 1) {
      progress.streakDays = (progress.streakDays || 0) + 1;
    } else if (daysDiff === 0) {
      progress.streakDays = Math.max(progress.streakDays || 0, 1);
    } else if (daysDiff > 1) {
      progress.streakDays = 1;
    }
    progress.lastActivityDate = today;
  }

  private async checkMilestoneAchievements(
    progress: LearningPathProgress,
  ): Promise<LearningPathMilestone[]> {
    const milestones = await this.prisma.learningPathMilestone.findMany({
      where: { learningPathId: progress.learningPathId, status: 'active' },
    });

    const milestonesAchieved = normalizeProgressArray<MilestoneAchieved>(
      progress.milestonesAchieved,
    );
    const newlyAchieved: LearningPathMilestone[] = [];

    for (const milestone of milestones) {
      const already = milestonesAchieved.some(
        (m) => m.milestone_id === milestone.id,
      );
      if (already) {
        continue;
      }
      const isAchieved = this.evaluateMilestoneCriteria(milestone, progress);
      if (isAchieved) {
        milestonesAchieved.push({
          milestone_id: milestone.id,
          achieved_at: new Date(),
          notes: `Milestone achieved: ${milestone.title}`,
        });
        newlyAchieved.push(milestone);
      }
    }
    progress.milestonesAchieved =
      milestonesAchieved as unknown as Prisma.JsonArray;
    return newlyAchieved;
  }

  private evaluateMilestoneCriteria(
    m: LearningPathMilestone,
    p: LearningPathProgress,
  ): boolean {
    const c = m.criteria as Prisma.JsonObject;
    if (!c) {
      return false;
    }

    switch (c['type']) {
      case 'phase_completion':
        return normalizeProgressArray<PhaseProgress>(p.phaseProgress).some(
          (x: PhaseProgress) =>
            x.phaseId === (c['conditions'] as Prisma.JsonObject)['phase_id'] &&
            x.status === 'completed',
        );
      case 'time_based':
        return (
          p.totalTimeSpentMinutes >=
          (((c['conditions'] as Prisma.JsonObject)[
            'time_period_days'
          ] as number) || 0) *
            60
        );
      case 'streak':
        return (
          p.streakDays >=
          (((c['conditions'] as Prisma.JsonObject)['streak_days'] as number) ||
            0)
        );
      default:
        return false;
    }
  }

  private addStudySession(
    p: LearningPathProgress,
    duration: number,
    moduleId?: string,
  ): void {
    const session = {
      date: new Date(),
      duration_minutes: duration,
      modules_covered: moduleId ? [moduleId] : [],
    };
    const analytics = p.analytics as unknown as LearningPathAnalytics;
    if (!analytics.study_sessions) {
      analytics.study_sessions = [];
    }
    analytics.study_sessions.push(session);
    if (analytics.study_sessions.length > 100) {
      analytics.study_sessions = analytics.study_sessions.slice(-100);
    }
    p.analytics = analytics as any;
  }

  private async calculateEstimatedCompletion(
    progressId: string,
  ): Promise<Date | undefined> {
    const progress = await this.prisma.learningPathProgress.findUnique({
      where: { id: progressId },
      include: { learningPath: true },
    });
    if (!progress || !progress.learningPath) {
      return;
    }

    const remaining = 100 - progress.overallProgressPercentage;
    if (remaining <= 0) {
      return;
    }
    const analytics = progress.analytics as unknown as LearningPathAnalytics;
    if (!analytics?.study_sessions?.length) {
      return;
    }

    const recent = analytics.study_sessions.slice(-10);
    if (recent.length === 0) {
      return;
    }

    const avgMin =
      recent.reduce((s: number, x) => s + x.duration_minutes, 0) /
      recent.length;
    const estHours =
      (remaining / 100) *
      (progress.learningPath.estimatedDurationWeeks || 12) *
      (progress.learningPath.estimatedHoursPerWeek || 10);
    const estMinutes = estHours * 60;
    const sessionsNeeded = Math.ceil(estMinutes / avgMin);
    const weeks = Math.ceil(sessionsNeeded / 3); // assume 3 sessions/week

    const date = new Date();
    date.setDate(date.getDate() + weeks * 7);
    return date;
  }

  private getPhaseIdForModule(
    p: LearningPathProgress,
    moduleId: string,
  ): string {
    const moduleProgress = p.moduleProgress as unknown as ModuleProgress[];
    const mod = moduleProgress.find((m) => m.moduleId === moduleId);
    return mod?.phaseId || '';
  }

  private async updateLearningPathEnrollmentCount(
    learningPathId: string,
  ): Promise<void> {
    const enrollmentCount = await this.prisma.learningPathProgress.count({
      where: { learningPathId },
    });
    const learningPath = await this.prisma.learningPath.findUnique({
      where: { id: learningPathId },
      select: { analytics: true },
    });
    if (!learningPath) {
      throw new NotFoundException('Learning path not found');
    }
    const analytics =
      learningPath.analytics &&
      typeof learningPath.analytics === 'object' &&
      !Array.isArray(learningPath.analytics)
        ? learningPath.analytics
        : {};
    await this.prisma.learningPath.update({
      where: { id: learningPathId },
      data: {
        analytics: { ...analytics, total_enrollments: enrollmentCount },
      },
    });
  }

  private async updateLearningPathCompletionStats(
    learningPathId: string,
  ): Promise<void> {
    const total = await this.prisma.learningPathProgress.count({
      where: { learningPathId },
    });
    const completed = await this.prisma.learningPathProgress.count({
      where: { learningPathId, status: 'completed' },
    });
    const completionRate = total > 0 ? (completed / total) * 100 : 0;

    const completedProgresses = await this.prisma.learningPathProgress.findMany(
      {
        where: { learningPathId, status: 'completed' },
      },
    );

    let avgWeeks = 0;
    if (completedProgresses.length > 0) {
      const totalWeeks = completedProgresses.reduce((sum, p) => {
        if (p.startedAt && p.completedAt) {
          return (
            sum +
            (p.completedAt.getTime() - p.startedAt.getTime()) /
              (1000 * 60 * 60 * 24 * 7)
          );
        }
        return sum;
      }, 0);
      avgWeeks = totalWeeks / completedProgresses.length;
    }

    const learningPath = await this.prisma.learningPath.findUnique({
      where: { id: learningPathId },
      select: { analytics: true },
    });
    if (!learningPath) {
      throw new NotFoundException('Learning path not found');
    }
    const analytics =
      learningPath.analytics &&
      typeof learningPath.analytics === 'object' &&
      !Array.isArray(learningPath.analytics)
        ? learningPath.analytics
        : {};

    await this.prisma.learningPath.update({
      where: { id: learningPathId },
      data: {
        analytics: {
          ...analytics,
          completion_rate: completionRate,
          average_completion_time_weeks: avgWeeks,
        },
      },
    });
  }
}
