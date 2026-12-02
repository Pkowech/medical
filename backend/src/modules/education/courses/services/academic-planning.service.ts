import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  createHmac,
  createHash,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import {
  GoalLifecycleStatus,
  ProgressStatus,
} from '@prisma/client';
import {
  AcademicPlanningApprovalDto,
  AcademicPlanningItemDto,
  AcademicPlanningPreviewDto,
} from '../dto/academic-planning.dto';

type PlanningResource = {
  kind: 'course' | 'unit' | 'topic';
  id: string;
  title: string;
  courseId?: string;
  unitId?: string;
  topicId?: string;
  learningPathId?: string;
  estimatedMinutes: number;
  blueprintWeight?: number;
  assessmentMastery?: number;
};

const ADAPTIVE_MASTERY_THRESHOLD = 0.7;

@Injectable()
export class AcademicPlanningService {
  private readonly logger = new Logger(AcademicPlanningService.name);

  constructor(private readonly prisma: PrismaService) {}

  async preview(
    userId: string,
    request: AcademicPlanningPreviewDto,
  ): Promise<Record<string, unknown>> {
    const scope = this.resolveScope(request);
    const startDate = this.validDate(request.startDate, new Date());
    const targetDate =
      this.validOptionalDate(request.targetDate) ??
      new Date(startDate.getTime() + 84 * 24 * 60 * 60 * 1000);
    if (targetDate <= startDate) {
      throw new BadRequestException('The planning target date must be after the start date.');
    }

    const resources = await this.resolveResources(userId, scope, request);
    if (!resources.length) {
      throw new BadRequestException('No course, unit, or topic content is available for planning.');
    }
    const topicIds = resources
      .map((resource) => resource.topicId)
      .filter((topicId): topicId is string => Boolean(topicId));
    let assessedTopicCount = 0;
    if (topicIds.length) {
      const skillStates = await this.prisma.userSkillState.findMany({
        where: { userId, skillId: { in: topicIds } },
        select: { skillId: true, pKnown: true },
      });
      const masteryByTopic = new Map(
        skillStates
          .filter((state) => Number.isFinite(state.pKnown) && state.pKnown >= 0 && state.pKnown <= 1)
          .map((state) => [state.skillId, state.pKnown]),
      );
      for (const resource of resources) {
        if (resource.topicId) {
          resource.assessmentMastery = masteryByTopic.get(resource.topicId);
        }
      }
      assessedTopicCount = resources.filter(
        (resource) => resource.assessmentMastery !== undefined,
      ).length;
    }

    const learningPath =
      scope.kind === 'learningPath' && request.learningPathId
        ? await this.prisma.learningPath.findUnique({
            where: { id: request.learningPathId },
            select: { estimatedHoursPerWeek: true },
          })
        : null;

    const weeklyHours =
      request.weeklyHours ??
      learningPath?.estimatedHoursPerWeek ??
      10;
    const sessionMinutes = request.sessionMinutes ?? 60;
    const weeklyCapacityMinutes = Math.max(
      sessionMinutes,
      Math.round(weeklyHours * 60),
    );

    const occupiedEvents = await this.prisma.scheduleEvent.findMany({
      where: {
        OR: [{ userId }, { userId: null }],
        date: { lt: targetDate },
        endDate: { gt: startDate },
        completed: false,
        status: { notIn: ['completed', 'cancelled'] },
      },
      select: { title: true, date: true, endDate: true },
    });

    const occupied = occupiedEvents.map((event) => ({
      start: new Date(event.date),
      end: new Date(event.endDate),
      title: event.title,
    }));
    const officialDeadlines =
      typeof (this.prisma as any).deadline?.findMany === 'function'
        ? await (this.prisma as any).deadline.findMany({
            where: {
              userId,
              ...(scope.kind === 'unit' ? { unitId: scope.id } : {}),
              ...(scope.kind === 'course' ? { courseId: scope.id } : {}),
            },
            select: { id: true, title: true, dueDate: true, unitId: true, courseId: true },
            orderBy: { dueDate: 'asc' },
          })
        : [];
    const proposalId =
      `academic-plan:${userId}:${scope.kind}:${scope.id}:${randomUUID()}`;
    const items: any[] = [];
    let cursor = new Date(startDate);
    cursor.setMinutes(0, 0, 0);
    if (cursor.getDay() === 0) cursor.setDate(cursor.getDate() + 1);
    if (cursor.getDay() === 6) cursor.setDate(cursor.getDate() + 2);

    for (const resource of resources) {
      const baseMinutes = this.workloadMinutes(resource);
      const reviewMinutes =
        resource.assessmentMastery !== undefined &&
        resource.assessmentMastery < ADAPTIVE_MASTERY_THRESHOLD
          ? Math.ceil(baseMinutes * (ADAPTIVE_MASTERY_THRESHOLD - resource.assessmentMastery))
          : 0;
      let remainingBaseMinutes = baseMinutes;
      let remainingReviewMinutes = reviewMinutes;
      let sessionIndex = 1;
      while (remainingBaseMinutes > 0 || remainingReviewMinutes > 0) {
        const isAdaptiveReview = remainingBaseMinutes === 0;
        const remainingMinutes = isAdaptiveReview
          ? remainingReviewMinutes
          : remainingBaseMinutes;
        const duration = Math.min(sessionMinutes, remainingMinutes);
        const slot = this.findNextSlot(
          cursor,
          duration,
          targetDate,
          occupied,
          weeklyCapacityMinutes,
          items,
        );
        if (!slot) break;

        const end = new Date(slot.getTime() + duration * 60 * 1000);
        const itemIndex = items.length + 1;
        const sourceKey =
          `${proposalId}:${resource.kind}:${resource.id}:session:${itemIndex}`;
        items.push({
          sourceKey,
          proposalId,
          kind: resource.kind,
          resourceId: resource.id,
          title: `${resource.title} — ${isAdaptiveReview ? 'adaptive review' : 'study session'} ${sessionIndex}`,
          date: slot.toISOString(),
          endDate: end.toISOString(),
          estimatedMinutes: duration,
          goalSourceKey:
            `${proposalId}:goal:${resource.kind}:${resource.id}`,
          deadlineSourceKey:
            resource.kind === 'unit'
              ? `${proposalId}:deadline:${resource.id}`
              : undefined,
          metadata: {
            approvalStatus: 'preview',
            phase: isAdaptiveReview ? 'adaptive_revision' : 'reading',
            blueprintWeight: resource.blueprintWeight ?? null,
            courseId: resource.courseId ?? null,
            unitId: resource.unitId ?? null,
            topicId: resource.topicId ?? null,
            learningPathId: resource.learningPathId ?? null,
            assessmentMastery: resource.assessmentMastery ?? null,
          },
        });
        occupied.push({ start: slot, end, title: resource.title });
        if (isAdaptiveReview) {
          remainingReviewMinutes -= duration;
        } else {
          remainingBaseMinutes -= duration;
        }
        sessionIndex += 1;
        cursor = new Date(end);
      }
    }

    const scheduledMinutes = items.reduce(
      (sum, item) => sum + item.estimatedMinutes,
      0,
    );
    const workload = {
      weeklyHours,
      weeklyCapacityMinutes,
      scheduledMinutes,
      remainingCapacityMinutes: Math.max(
        0,
        weeklyCapacityMinutes *
          Math.max(1, Math.ceil((targetDate.getTime() - startDate.getTime()) / (7 * 24 * 60 * 60 * 1000))) -
          scheduledMinutes,
      ),
      overload: scheduledMinutes >
        weeklyCapacityMinutes *
          Math.max(1, Math.ceil((targetDate.getTime() - startDate.getTime()) / (7 * 24 * 60 * 60 * 1000))),
      requestedWorkloadMinutes: resources.reduce(
        (sum, resource) => sum + this.workloadMinutes(resource),
        0,
      ),
    };
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    const proposalSignature = this.signProposal({
      proposalId,
      expiresAt: expiresAt.toISOString(),
      scope,
      items,
    });

    return {
      proposalId,
      expiresAt: expiresAt.toISOString(),
      proposalSignature,
      approvalStatus: 'preview',
      scope: { kind: scope.kind, id: scope.id },
      startDate: startDate.toISOString(),
      targetDate: targetDate.toISOString(),
      workload,
      phases: [
        {
          type: 'reading',
          title: 'Reading and content coverage',
          status: 'planned',
          resources: resources.map((resource) => ({
            kind: resource.kind,
            id: resource.id,
            title: resource.title,
            estimatedMinutes: this.workloadMinutes(resource),
          })),
        },
        {
          type: 'cat',
          title: 'CAT preparation',
          status: 'requires_verified_deadline',
          deadlines: officialDeadlines.filter((deadline: { title: string }) =>
            /cat/i.test(deadline.title),
          ),
        },
        {
          type: 'examination',
          title: 'End-semester examination preparation',
          status: 'requires_verified_deadline',
          deadlines: officialDeadlines.filter((deadline: { title: string }) =>
            /exam|semester|end/i.test(deadline.title),
          ),
        },
        {
          type: 'adaptive_revision',
          title: 'Adaptive revision',
          status: assessedTopicCount
            ? 'planned_from_assessment_evidence'
            : 'no_assessment_linked_topics',
          assessedTopicCount,
          weakTopicCount: resources.filter((resource) =>
            resource.assessmentMastery !== undefined &&
            resource.assessmentMastery < ADAPTIVE_MASTERY_THRESHOLD,
          ).length,
        },
      ],
      items,
    };
  }

  async approve(
    userId: string,
    approval: AcademicPlanningApprovalDto,
  ): Promise<Record<string, unknown>> {
    if (
      !approval.proposalId ||
      !Array.isArray(approval.items) ||
      !approval.expiresAt ||
      !approval.proposalSignature
    ) {
      throw new BadRequestException(
        'A proposal ID, expiry, signature, and item list are required.',
      );
    }
    if (!approval.proposalId.startsWith(`academic-plan:${userId}:`)) {
      throw new BadRequestException('The proposal does not belong to the authenticated user.');
    }
    const expiresAt = new Date(approval.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) {
      throw new BadRequestException('The academic planning proposal has expired.');
    }
    if (approval.items.length === 0) {
      throw new BadRequestException('At least one proposed study session is required.');
    }

    const scopeFields = [
      approval.learningPathId,
      approval.courseId,
      approval.unitId,
      approval.topicId,
    ].filter((value): value is string => typeof value === 'string' && value.length > 0);
    if (scopeFields.length !== 1) {
      throw new BadRequestException(
        'The approval must include exactly one of learningPathId, courseId, unitId, or topicId.',
      );
    }
    const scopeType = approval.learningPathId
      ? 'learningPath'
      : approval.courseId
        ? 'course'
        : approval.unitId
          ? 'unit'
          : 'topic';
    const scopeId = scopeFields[0];
    const mismatched = approval.items.find(
      (item) =>
        !item.sourceKey.startsWith(`${approval.proposalId}:`) ||
        !item.resourceId ||
        Number.isNaN(new Date(item.date).getTime()) ||
        Number.isNaN(new Date(item.endDate).getTime()),
    );
    if (mismatched) {
      throw new BadRequestException(
        'The approval items do not belong to the submitted proposal.',
      );
    }
    const resolvedResources = await this.resolveApprovalResources(
      userId,
      scopeType,
      scopeId,
      approval.items,
    );
    const signature = this.signProposal({
      proposalId: approval.proposalId,
      expiresAt: approval.expiresAt,
      scope: { kind: scopeType, id: scopeId },
      items: approval.items,
    });
    if (!this.safeSignatureEquals(signature, approval.proposalSignature)) {
      throw new BadRequestException(
        'The approved plan does not match the stored proposal.',
      );
    }

    const prefix = `${approval.proposalId}:`;
    const approvedSourceKeys = approval.items.map((item) => item.sourceKey);
    let approvedEvents = 0;
    let approvedGoals = 0;
    let approvedDeadlines = 0;
    const planningScope = {
      courseId: approval.courseId,
      unitId: approval.unitId,
      topicId: approval.topicId,
      learningPathId: approval.learningPathId,
      proposalId: approval.proposalId,
    };
    const itemsHash = createHash('sha256')
      .update(this.stableStringify({
        scope: { kind: scopeType, id: scopeId },
        items: approval.items
          .map((item) => ({
            sourceKey: item.sourceKey,
            kind: item.kind,
            resourceId: item.resourceId,
            title: item.title,
            date: item.date,
            endDate: item.endDate,
            estimatedMinutes: item.estimatedMinutes,
            goalSourceKey: item.goalSourceKey,
            deadlineSourceKey: item.deadlineSourceKey,
            metadata: item.metadata ?? null,
          }))
          .sort((a, b) => a.sourceKey.localeCompare(b.sourceKey)),
      }))
      .digest('hex');
    const approvalModel = (this.prisma as any).academicPlanApproval;
    if (approvalModel?.findUnique) {
      const existingApproval = await approvalModel.findUnique({
        where: { proposalId: approval.proposalId },
      });
      if (existingApproval) {
        if (
          existingApproval.userId !== userId ||
          existingApproval.itemsHash !== itemsHash
        ) {
          throw new BadRequestException(
            'Proposal replay does not match the original approval.',
          );
        }
        if (existingApproval.consumedAt) {
          const originalResult =
            existingApproval.result && typeof existingApproval.result === 'object'
              ? existingApproval.result as Record<string, unknown>
              : {};
          return {
            proposalId: approval.proposalId,
            approvalStatus: 'approved',
            approvedSourceKeys,
            approvedEvents: Number(originalResult.approvedEvents ?? 0),
            approvedGoals: Number(originalResult.approvedGoals ?? 0),
            approvedDeadlines: Number(originalResult.approvedDeadlines ?? 0),
          };
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const approvalModel = (tx as any).academicPlanApproval;
      if (approvalModel) {
        const scopeType = approval.learningPathId ? 'learningPath'
          : approval.courseId ? 'course'
            : approval.unitId ? 'unit'
              : 'topic';
        const existingApproval = await approvalModel.findUnique({
          where: { proposalId: approval.proposalId },
        });
        if (existingApproval) {
          if (existingApproval.userId !== userId || existingApproval.itemsHash !== itemsHash) {
            throw new BadRequestException('Proposal replay does not match the original approval.');
          }
          if (existingApproval.consumedAt) {
            return;
          }
          const claimed = await approvalModel.updateMany({
            where: {
              proposalId: approval.proposalId,
              userId,
              itemsHash,
              consumedAt: null,
            },
            data: { consumedAt: new Date() },
          });
          if (claimed.count !== 1) {
            const raced = await approvalModel.findUnique({
              where: { proposalId: approval.proposalId },
            });
            if (raced?.consumedAt) {
              return;
            }
            throw new BadRequestException(
              'The academic planning proposal could not be claimed.',
            );
          }
        } else {
          try {
            await approvalModel.create({
              data: {
                proposalId: approval.proposalId,
                userId,
                scopeType,
                scopeId: scopeId,
                itemsHash,
                expiresAt: approval.expiresAt
                  ? new Date(approval.expiresAt)
                  : new Date(Date.now() + 30 * 60 * 1000),
              },
            });
            const claimed = await approvalModel.updateMany({
              where: {
                proposalId: approval.proposalId,
                userId,
                itemsHash,
                consumedAt: null,
              },
              data: { consumedAt: new Date() },
            });
            if (claimed.count !== 1) {
              throw new BadRequestException(
                'The academic planning proposal could not be claimed.',
              );
            }
          } catch (error: any) {
            if (error?.code !== 'P2002') throw error;
            const raced = await approvalModel.findUnique({
              where: { proposalId: approval.proposalId },
            });
            if (
              !raced ||
              raced.userId !== userId ||
              raced.itemsHash !== itemsHash
            ) {
              throw new BadRequestException('Proposal replay conflicts with an existing approval.');
            }
            if (raced.consumedAt) {
              return;
            }
            const claimed = await approvalModel.updateMany({
              where: {
                proposalId: approval.proposalId,
                userId,
                itemsHash,
                consumedAt: null,
              },
              data: { consumedAt: new Date() },
            });
            if (claimed.count !== 1) {
              throw new BadRequestException(
                'The academic planning proposal could not be claimed.',
              );
            }
          }
        }
      }

      for (const item of approval.items) {
        const resolved = resolvedResources[item.resourceId];
        const planningMetadata: Record<string, unknown> = {
          approvalStatus: 'approved',
          academicPlanningProposalId: planningScope.proposalId,
          courseId:
            planningScope.courseId ??
            resolved?.courseId ??
            null,
          unitId:
            planningScope.unitId ??
            resolved?.unitId ??
            null,
          topicId:
            planningScope.topicId ??
            resolved?.topicId ??
            null,
          learningPathId: planningScope.learningPathId ?? null,
        };
        const metadata: Record<string, unknown> = {
          ...planningMetadata,
          approvalStatus: 'approved',
          academicPlanningProposalId: planningScope.proposalId,
        };
        const existingEvent = typeof tx.scheduleEvent.findUnique === 'function'
          ? await tx.scheduleEvent.findUnique({ where: { sourceKey: item.sourceKey } })
          : null;
        if (existingEvent && existingEvent.userId !== userId) {
          throw new BadRequestException('A generated source key belongs to another user.');
        }
        const preserveEvent =
          existingEvent &&
          (
            existingEvent.completed ||
            existingEvent.status === 'completed' ||
            existingEvent.status === 'cancelled' ||
            Boolean(existingEvent.studySessionId) ||
            Boolean((existingEvent.metadata as any)?.userModified)
          );
        let scheduledEventId = existingEvent?.id;
        if (preserveEvent) {
          approvedEvents++;
        } else {
          const scheduledEvent = await tx.scheduleEvent.upsert({
            where: { sourceKey: item.sourceKey },
            create: {
              sourceKey: item.sourceKey,
              userId,
              title: item.title,
              description: 'Approved workload-aware academic planning session.',
              date: new Date(item.date),
              endDate: new Date(item.endDate),
              type: 'study',
              priority: 2,
              status: 'pending',
              category: 'academic',
              metadata: metadata as any,
              courseId: planningScope.courseId ?? (planningMetadata.courseId as string | undefined),
              unitId: planningScope.unitId ?? (planningMetadata.unitId as string | undefined),
              topicId: planningScope.topicId ?? (planningMetadata.topicId as string | undefined),
              learningPathId:
                planningScope.learningPathId ??
                (planningMetadata.learningPathId as string | undefined),
            },
            update: {
              title: item.title,
              description: 'Approved workload-aware academic planning session.',
              date: new Date(item.date),
              endDate: new Date(item.endDate),
              status: 'pending',
              metadata: metadata as any,
              courseId: planningScope.courseId ?? (planningMetadata.courseId as string | undefined),
              unitId: planningScope.unitId ?? (planningMetadata.unitId as string | undefined),
              topicId: planningScope.topicId ?? (planningMetadata.topicId as string | undefined),
              learningPathId:
                planningScope.learningPathId ??
                (planningMetadata.learningPathId as string | undefined),
            },
          });
          scheduledEventId = scheduledEvent.id;
          approvedEvents++;
        }

        const goalSourceKey =
          item.goalSourceKey ??
          `${planningScope.proposalId}:goal:${item.kind}:${item.resourceId}`;
        const goalTargetDate =
          new Date(item.endDate).getTime() > Date.now()
            ? new Date(item.endDate)
            : new Date();
        const existingGoal = typeof tx.learningGoal.findUnique === 'function'
          ? await tx.learningGoal.findUnique({
              where: { sourceKey: goalSourceKey },
              include: { LearningGoalProgress: { select: { id: true }, take: 1 } },
            })
          : null;
        let plannedGoalId = existingGoal?.id;
        if (existingGoal && existingGoal.userId !== userId) {
          throw new BadRequestException('A generated goal source key belongs to another user.');
        }
        const preserveGoal =
          existingGoal &&
          (
            existingGoal.lifecycleStatus === GoalLifecycleStatus.completed ||
            existingGoal.lifecycleStatus === GoalLifecycleStatus.cancelled ||
            existingGoal.lifecycleStatus === GoalLifecycleStatus.abandoned ||
            existingGoal.lifecycleStatus === GoalLifecycleStatus.paused ||
            existingGoal.LearningGoalProgress.length > 0 ||
            Boolean((existingGoal.metadata as any)?.userModified)
          );
        if (preserveGoal) {
          approvedGoals++;
        } else {
          const plannedGoal = await tx.learningGoal.upsert({
            where: { sourceKey: goalSourceKey },
            create: {
              sourceKey: goalSourceKey,
              userId,
              title: `Study ${item.title}`,
              description: 'Created from an approved academic planning proposal.',
              targetDate: goalTargetDate,
              status: ProgressStatus.inProgress,
              lifecycleStatus: GoalLifecycleStatus.active,
              priority: 2,
              category: 'academic',
              type: 'activity',
              courseId: planningScope.courseId ?? (planningMetadata.courseId as string | undefined),
              topicId: planningScope.topicId ?? (planningMetadata.topicId as string | undefined),
              learningPathId:
                planningScope.learningPathId ??
                (planningMetadata.learningPathId as string | undefined),
              estimatedRemainingHours: item.estimatedMinutes / 60,
              metadata: {
                academicPlanningProposalId: planningScope.proposalId,
                approvalStatus: 'approved',
                planningResourceKind: item.kind,
                planningResourceId: item.resourceId,
              },
            },
            update: {
              title: `Study ${item.title}`,
              targetDate: goalTargetDate,
              estimatedRemainingHours: item.estimatedMinutes / 60,
              lifecycleStatus: GoalLifecycleStatus.active,
              metadata: {
                academicPlanningProposalId: planningScope.proposalId,
                approvalStatus: 'approved',
                planningResourceKind: item.kind,
                planningResourceId: item.resourceId,
              },
            },
          });
          plannedGoalId = plannedGoal.id;
          approvedGoals++;
        }
        if (scheduledEventId && plannedGoalId && !existingEvent?.goalId) {
          await tx.scheduleEvent.updateMany({
            where: {
              id: scheduledEventId,
              userId,
              goalId: null,
            },
            data: { goalId: plannedGoalId },
          });
        }

        if (item.deadlineSourceKey && item.kind === 'unit') {
          const existingDeadline = typeof tx.deadline.findUnique === 'function'
            ? await tx.deadline.findUnique({ where: { sourceKey: item.deadlineSourceKey } })
            : null;
          if (existingDeadline && existingDeadline.userId !== userId) {
            throw new BadRequestException('A generated deadline source key belongs to another user.');
          }
          if (!existingDeadline?.completed) {
            await tx.deadline.upsert({
            where: { sourceKey: item.deadlineSourceKey },
            create: {
              sourceKey: item.deadlineSourceKey,
              userId,
              title: `Complete ${item.title}`,
              description: 'Deadline created from an approved academic planning proposal.',
              dueDate: new Date(item.endDate),
              priority: 'medium',
              courseId:
                planningScope.courseId ?? (planningMetadata.courseId as string | undefined),
              unitId: planningScope.unitId ?? (planningMetadata.unitId as string | undefined),
              metadata: {
                approvalStatus: 'approved',
                academicPlanningProposalId: planningScope.proposalId,
                type: 'academic_plan',
              },
            },
            update: {
              title: `Complete ${item.title}`,
              dueDate: new Date(item.endDate),
              metadata: {
                approvalStatus: 'approved',
                academicPlanningProposalId: planningScope.proposalId,
                type: 'academic_plan',
              },
            },
            });
            approvedDeadlines++;
          } else {
            approvedDeadlines++;
          }
        }
      }

      const obsoleteEvents = typeof tx.scheduleEvent.findMany === 'function'
        ? await tx.scheduleEvent.findMany({
            where: {
              userId,
              sourceKey: { startsWith: prefix },
              status: { notIn: ['completed', 'cancelled'] },
              completed: false,
              studySessionId: null,
              date: { gt: new Date() },
            },
            select: { id: true, sourceKey: true, metadata: true },
          })
        : [];
      for (const event of obsoleteEvents) {
        if (!approvedSourceKeys.includes(event.sourceKey as string)) {
          const metadata = event.metadata && typeof event.metadata === 'object'
            ? event.metadata as Record<string, unknown>
            : {};
          if (!metadata.userModified) {
            if (typeof tx.scheduleEvent.update === 'function') {
              await tx.scheduleEvent.update({
                where: { id: event.id },
                data: { status: 'cancelled', metadata: { ...metadata, supersededByReplanning: true } },
              });
            }
          }
        }
      }

      if ((tx as any).academicPlanApproval) {
        await (tx as any).academicPlanApproval.updateMany({
          where: { proposalId: approval.proposalId, userId },
          data: { result: { approvedEvents, approvedGoals, approvedDeadlines } },
        });
      }
    });

    return {
      proposalId: planningScope.proposalId,
      approvalStatus: 'approved',
      approvedSourceKeys,
      approvedEvents,
      approvedGoals,
      approvedDeadlines,
    };
  }

  private async resolveApprovalResources(
    userId: string,
    scopeType: string,
    scopeId: string,
    items: AcademicPlanningItemDto[],
  ): Promise<Record<string, { courseId: string | null; unitId: string | null; topicId: string | null }>> {
    const resolved: Record<
      string,
      { courseId: string | null; unitId: string | null; topicId: string | null }
    > = {};
    if (scopeType === 'learningPath') {
      const path = await this.prisma.learningPath.findUnique({
        where: { id: scopeId },
        select: { id: true, status: true, createdBy: true, isTemplate: true },
      });
      if (
        !path ||
        (path.status !== 'published' &&
          path.createdBy !== userId &&
          !path.isTemplate)
      ) {
        throw new BadRequestException(
          'The learning path is not available to the authenticated user.',
        );
      }
    }

    for (const item of items) {
      if (item.kind === 'topic') {
        const topic = await this.prisma.topic.findUnique({
          where: { id: item.resourceId },
          include: { unit: { select: { id: true, courseId: true } } },
        });
        if (!topic) {
          throw new BadRequestException(
            'A proposed topic does not exist.',
          );
        }
        await this.assertCourseAccess(userId, topic.unit?.courseId);
        resolved[item.resourceId] = {
          courseId: topic.unit?.courseId ?? null,
          unitId: topic.unit?.id ?? topic.unitId ?? null,
          topicId: topic.id,
        };
      } else if (item.kind === 'unit') {
        const unit = await this.prisma.unit.findUnique({
          where: { id: item.resourceId },
          select: { id: true, courseId: true },
        });
        if (!unit) {
          throw new BadRequestException(
            'A proposed unit does not exist.',
          );
        }
        await this.assertCourseAccess(userId, unit.courseId);
        resolved[item.resourceId] = {
          courseId: unit.courseId ?? null,
          unitId: unit.id,
          topicId: null,
        };
      } else if (item.kind === 'course') {
        const course = await this.prisma.course.findUnique({
          where: { id: item.resourceId },
          select: { id: true },
        });
        if (!course) {
          throw new BadRequestException(
            'A proposed course does not exist.',
          );
        }
        await this.assertCourseAccess(userId, course.id);
        resolved[item.resourceId] = {
          courseId: course.id,
          unitId: null,
          topicId: null,
        };
      } else {
        throw new BadRequestException(
          'A proposed planning resource kind is invalid.',
        );
      }
    }
    return resolved;
  }

  private resolveScope(request: AcademicPlanningPreviewDto): {
    kind: 'learningPath' | 'course' | 'unit' | 'topic';
    id: string;
  } {
    if (request.learningPathId)
      return { kind: 'learningPath', id: request.learningPathId };
    if (request.courseId) return { kind: 'course', id: request.courseId };
    if (request.unitId) return { kind: 'unit', id: request.unitId };
    if (request.topicId) return { kind: 'topic', id: request.topicId };
    throw new BadRequestException(
      'Provide one of learningPathId, courseId, unitId, or topicId.',
    );
  }

  private async resolveResources(
    userId: string,
    scope: { kind: string; id: string },
    request: AcademicPlanningPreviewDto,
  ): Promise<PlanningResource[]> {
    if (scope.kind === 'topic') {
      const topic = await this.prisma.topic.findUnique({
        where: { id: scope.id },
        include: { unit: true },
      });
      if (!topic) throw new NotFoundExceptionForPlanning('Topic');
      await this.assertCourseAccess(userId, topic.unit?.courseId);
      return [
        {
          kind: 'topic',
          id: topic.id,
          title: topic.name,
          topicId: topic.id,
          unitId: topic.unitId,
          courseId: topic.unit?.courseId,
          learningPathId: request.learningPathId,
          estimatedMinutes: topic.estimatedMinutes ?? 45,
        },
      ];
    }

    if (scope.kind === 'unit') {
      const unit = await this.prisma.unit.findUnique({
        where: { id: scope.id },
        include: { topics: { orderBy: { order: 'asc' } } },
      });
      if (!unit) throw new NotFoundExceptionForPlanning('Unit');
      await this.assertCourseAccess(userId, unit.courseId);
      if (unit.topics?.length) {
        return unit.topics.map((topic) => ({
          kind: 'topic',
          id: topic.id,
          title: topic.name,
          topicId: topic.id,
          unitId: unit.id,
          courseId: unit.courseId,
          learningPathId: request.learningPathId,
          estimatedMinutes: topic.estimatedMinutes ?? 45,
        }));
      }
      return [{
        kind: 'unit',
        id: unit.id,
        title: unit.title || unit.name,
        unitId: unit.id,
        courseId: unit.courseId,
        learningPathId: request.learningPathId,
        estimatedMinutes: unit.estimatedMinutes || 90,
      }];
    }

    if (scope.kind === 'course') {
      const course = await this.prisma.course.findUnique({
        where: { id: scope.id },
        include: {
          units: {
            orderBy: { order: 'asc' },
            include: { topics: { orderBy: { order: 'asc' } } },
          },
        },
      });
      if (!course) throw new NotFoundExceptionForPlanning('Course');
      await this.assertCourseAccess(userId, course.id);
      const resources: PlanningResource[] = [];
      for (const unit of course.units ?? []) {
        if (unit.topics?.length) {
          for (const topic of unit.topics) {
            resources.push({
              kind: 'topic',
              id: topic.id,
              title: topic.name,
              topicId: topic.id,
              unitId: unit.id,
              courseId: course.id,
              learningPathId: request.learningPathId,
              estimatedMinutes: topic.estimatedMinutes ?? 45,
            });
          }
        } else {
          resources.push({
            kind: 'unit',
            id: unit.id,
            title: unit.title || unit.name,
            unitId: unit.id,
            courseId: course.id,
            learningPathId: request.learningPathId,
            estimatedMinutes: unit.estimatedMinutes || 90,
          });
        }
      }
      return resources;
    }

    const path = await this.prisma.learningPath.findUnique({
      where: { id: scope.id },
      include: {
        blueprintMappings: {
          include: { topic: { include: { unit: true } } },
          orderBy: { weight: 'desc' },
        },
        phases: {
          orderBy: { order: 'asc' },
          include: {
            modules: {
              orderBy: { order: 'asc' },
              include: { unit: { include: { topics: { orderBy: { order: 'asc' } } } } },
            },
          },
        },
      },
    });
    if (!path) throw new NotFoundExceptionForPlanning('Learning path');
    if (
      path.status !== 'published' &&
      path.createdBy !== userId &&
      !path.isTemplate
    ) {
      throw new NotFoundExceptionForPlanning('Learning path');
    }

    const resources = new Map<string, PlanningResource>();
    for (const mapping of path.blueprintMappings ?? []) {
      const topic = mapping.topic;
      if (!topic) continue;
      resources.set(topic.id, {
        kind: 'topic',
        id: topic.id,
        title: topic.name,
        topicId: topic.id,
        unitId: topic.unitId,
        courseId: topic.unit?.courseId,
        learningPathId: path.id,
        estimatedMinutes: topic.estimatedMinutes ?? 45,
        blueprintWeight: mapping.weight,
      });
    }
    for (const phase of path.phases ?? []) {
      for (const module of phase.modules ?? []) {
        if (module.unit) {
          if (module.unit.topics?.length) {
            for (const topic of module.unit.topics) {
              if (!resources.has(topic.id)) {
                resources.set(topic.id, {
                  kind: 'topic',
                  id: topic.id,
                  title: topic.name,
                  topicId: topic.id,
                  unitId: module.unit.id,
                  courseId: module.unit.courseId,
                  learningPathId: path.id,
                  estimatedMinutes: topic.estimatedMinutes ?? 45,
                });
              }
            }
          } else {
            resources.set(module.unit.id, {
              kind: 'unit',
              id: module.unit.id,
              title: module.unit.title || module.unit.name,
              unitId: module.unit.id,
              courseId: module.unit.courseId,
              learningPathId: path.id,
              estimatedMinutes: module.unit.estimatedMinutes || 90,
            });
          }
        }
      }
    }
    return Array.from(resources.values());
  }

  private workloadMinutes(resource: PlanningResource): number {
    const estimate = resource.estimatedMinutes > 0 ? resource.estimatedMinutes : 60;
    if (!resource.blueprintWeight) return estimate;
    return Math.round(estimate * (1 + Math.max(0, resource.blueprintWeight - 1) * 0.25));
  }

  private validDate(value: string | undefined, fallback: Date): Date {
    if (!value) return fallback;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('A valid start date is required.');
    }
    return date;
  }

  private validOptionalDate(value: string | undefined): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('A valid target date is required.');
    }
    return date;
  }

  private async assertCourseAccess(userId: string, courseId: string | null | undefined): Promise<void> {
    if (!courseId) return;
    if (!(this.prisma as any).course?.findUnique) return;
    const course = await (this.prisma as any).course.findUnique({
      where: { id: courseId },
      select: { status: true, createdBy: true },
    });
    if (!course) throw new NotFoundExceptionForPlanning('Course');
    if (course.createdBy === userId || String(course.status) === 'published') return;
    if (!(this.prisma as any).courseEnrollment?.findFirst) return;
    const enrollment = await (this.prisma as any).courseEnrollment.findFirst({
      where: { userId, courseId, status: { in: ['active', 'completed'] as any } },
      select: { id: true },
    });
    if (!enrollment) throw new NotFoundExceptionForPlanning('Course');
  }

  private findNextSlot(
    cursor: Date,
    duration: number,
    targetDate: Date,
    occupied: Array<{ start: Date; end: Date }>,
    weeklyCapacityMinutes: number,
    items: any[],
  ): Date | null {
    const candidate = new Date(cursor);
    const requestedHour = candidate.getHours();
    const requestedMinute = candidate.getMinutes();
    const requestedSecond = candidate.getSeconds();
    const requestedMillisecond = candidate.getMilliseconds();
    let guard = 0;
    while (candidate < targetDate && guard++ < 3660) {
      if (candidate.getDay() === 0 || candidate.getDay() === 6) {
        candidate.setDate(candidate.getDate() + 1);
        candidate.setHours(requestedHour, requestedMinute, requestedSecond, requestedMillisecond);
        continue;
      }
      const weekStart = this.weekStart(candidate);
      const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 60 * 60 * 1000);
      const scheduledThisWeek = items
        .filter((item) => {
          const date = new Date(item.date);
          return date >= weekStart && date < weekEnd;
        })
        .reduce((sum, item) => sum + item.estimatedMinutes, 0);
      if (scheduledThisWeek + duration <= weeklyCapacityMinutes) {
        const end = new Date(candidate.getTime() + duration * 60 * 1000);
        const conflicts = occupied
          .filter((event) => candidate < event.end && end > event.start)
          .sort((a, b) => b.end.getTime() - a.end.getTime());
        if (!conflicts.length && end <= targetDate) return new Date(candidate);
        if (conflicts.length) {
          candidate.setTime(conflicts[0].end.getTime());
          continue;
        }
      }
      candidate.setDate(candidate.getDate() + 1);
      candidate.setHours(requestedHour, requestedMinute, requestedSecond, requestedMillisecond);
    }
    return null;
  }

  private weekStart(date: Date): Date {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return start;
  }

  private signProposal(payload: {
    proposalId: string;
    expiresAt: string;
    scope: { kind: string; id: string };
    items: any[];
  }): string {
    const canonical = this.stableStringify({
      proposalId: payload.proposalId,
      expiresAt: payload.expiresAt,
      scope: payload.scope,
      items: payload.items
        .map((item) => ({
          sourceKey: item.sourceKey,
          kind: item.kind,
          resourceId: item.resourceId,
          title: item.title,
          date: item.date,
          endDate: item.endDate,
          estimatedMinutes: item.estimatedMinutes,
          goalSourceKey: item.goalSourceKey,
          deadlineSourceKey: item.deadlineSourceKey,
          metadata: item.metadata ?? null,
        }))
        .sort((a, b) => a.sourceKey.localeCompare(b.sourceKey)),
    });
    const secret = process.env.ACADEMIC_PLAN_SIGNING_SECRET;
    if (!secret) {
      if (process.env.NODE_ENV === 'production') {
        throw new BadRequestException(
          'Academic planning signing is not configured.',
        );
      }
    }
    const signingSecret =
      secret ?? 'medtrack-academic-plan-development-signing-key';
    return createHmac('sha256', signingSecret).update(canonical).digest('hex');
  }

  private stableStringify(value: unknown): string {
    const normalize = (input: unknown): unknown => {
      if (Array.isArray(input)) return input.map(normalize);
      if (input && typeof input === 'object') {
        return Object.keys(input as Record<string, unknown>)
          .sort()
          .reduce<Record<string, unknown>>((result, key) => {
            result[key] = normalize((input as Record<string, unknown>)[key]);
            return result;
          }, {});
      }
      return input;
    };
    return JSON.stringify(normalize(value));
  }

  private safeSignatureEquals(expected: string, received: string): boolean {
    const expectedBuffer = Buffer.from(expected, 'hex');
    const receivedBuffer = Buffer.from(received, 'hex');
    return (
      expectedBuffer.length === receivedBuffer.length &&
      timingSafeEqual(expectedBuffer, receivedBuffer)
    );
  }
}

class NotFoundExceptionForPlanning extends BadRequestException {
  constructor(resource: string) {
    super(`${resource} not found.`);
  }
}
