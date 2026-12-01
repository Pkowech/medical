import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import {
  GoalLifecycleStatus,
  ProgressStatus,
} from '@prisma/client';
import {
  AcademicPlanningApprovalDto,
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
};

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
    const proposalId = `academic-plan:${userId}:${scope.kind}:${scope.id}`;
    const items: any[] = [];
    let cursor = new Date(startDate);
    cursor.setMinutes(0, 0, 0);
    if (cursor.getDay() === 0) cursor.setDate(cursor.getDate() + 1);
    if (cursor.getDay() === 6) cursor.setDate(cursor.getDate() + 2);

    for (const resource of resources) {
      let remaining = this.workloadMinutes(resource);
      let sessionIndex = 1;
      while (remaining > 0) {
        const duration = Math.min(sessionMinutes, remaining);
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
          title: `${resource.title} — study session ${sessionIndex}`,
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
            blueprintWeight: resource.blueprintWeight ?? null,
            courseId: resource.courseId ?? null,
            unitId: resource.unitId ?? null,
            topicId: resource.topicId ?? null,
            learningPathId: resource.learningPathId ?? null,
          },
        });
        occupied.push({ start: slot, end, title: resource.title });
        remaining -= duration;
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
    };

    return {
      proposalId,
      approvalStatus: 'preview',
      scope: { kind: scope.kind, id: scope.id },
      startDate: startDate.toISOString(),
      targetDate: targetDate.toISOString(),
      workload,
      items,
    };
  }

  async approve(
    userId: string,
    approval: AcademicPlanningApprovalDto,
  ): Promise<Record<string, unknown>> {
    if (!approval.proposalId || !Array.isArray(approval.items)) {
      throw new BadRequestException('A proposal ID and item list are required.');
    }
    if (approval.items.length === 0) {
      throw new BadRequestException('At least one proposed study session is required.');
    }

    const scopeId =
      approval.learningPathId ??
      approval.courseId ??
      approval.unitId ??
      approval.topicId;
    if (!scopeId) {
      throw new BadRequestException(
        'The approval must include a learningPathId, courseId, unitId, or topicId.',
      );
    }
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

    await this.prisma.$transaction(async (tx) => {
      await tx.scheduleEvent.deleteMany({
        where: { userId, sourceKey: { startsWith: prefix } },
      });
      await tx.learningGoal.deleteMany({
        where: { userId, sourceKey: { startsWith: prefix } },
      });
      await tx.deadline.deleteMany({
        where: { userId, sourceKey: { startsWith: prefix } },
      });

      for (const item of approval.items) {
        const planningMetadata: Record<string, unknown> =
          (item.metadata as Record<string, unknown> | undefined) ?? {};
        const metadata: Record<string, unknown> = {
          ...planningMetadata,
          approvalStatus: 'approved',
          academicPlanningProposalId: planningScope.proposalId,
        };
        await tx.scheduleEvent.upsert({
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
        approvedEvents++;

        const goalSourceKey =
          item.goalSourceKey ??
          `${planningScope.proposalId}:goal:${item.kind}:${item.resourceId}`;
        const goalTargetDate =
          new Date(item.endDate).getTime() > Date.now()
            ? new Date(item.endDate)
            : new Date();
        await tx.learningGoal.upsert({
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
        approvedGoals++;

        if (item.deadlineSourceKey && item.kind === 'unit') {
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
        }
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

  private findNextSlot(
    cursor: Date,
    duration: number,
    targetDate: Date,
    occupied: Array<{ start: Date; end: Date }>,
    weeklyCapacityMinutes: number,
    items: any[],
  ): Date | null {
    const candidate = new Date(cursor);
    let guard = 0;
    while (candidate < targetDate && guard++ < 366) {
      if (candidate.getDay() === 0 || candidate.getDay() === 6) {
        candidate.setDate(candidate.getDate() + 1);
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
        candidate.setHours(9, 0, 0, 0);
        const end = new Date(candidate.getTime() + duration * 60 * 1000);
        const hasConflict = occupied.some(
          (event) =>
            candidate < event.end &&
            end > event.start,
        );
        if (!hasConflict && end <= targetDate) return new Date(candidate);
      }
      candidate.setDate(candidate.getDate() + 1);
      candidate.setHours(9, 0, 0, 0);
    }
    return null;
  }

  private weekStart(date: Date): Date {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return start;
  }
}

class NotFoundExceptionForPlanning extends BadRequestException {
  constructor(resource: string) {
    super(`${resource} not found.`);
  }
}
