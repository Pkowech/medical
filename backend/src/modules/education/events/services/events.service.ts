// backend/src/modules/education/events/services/events.service.ts
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { CreateEventDto, UpdateEventDto } from '../dto/create-event.dto';
import { ScheduleEvent } from '@prisma/client';
import {
  findOverlappingEvent,
  isValidEventWindow,
  validateRecurrencePattern,
} from '../utils/event-window';

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, data: CreateEventDto): Promise<ScheduleEvent> {
    this.logger.log(`Creating event for user ${userId}: ${data.title}`);

    const date = new Date(data.date);
    const endDate = new Date(data.endDate);
    if (!isValidEventWindow(date, endDate)) {
      throw new BadRequestException(
        'The event end time must be after its start time.',
      );
    }
    await this.validateRelatedResources(userId, data);
    try {
      validateRecurrencePattern(
        data.isRecurring ?? false,
        data.recurrencePattern,
        date,
      );
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid recurrence pattern.',
      );
    }
    if (typeof data.sourceKey === 'string' && data.sourceKey.trim()) {
      const existing = await this.prisma.scheduleEvent.findUnique({
        where: { sourceKey: data.sourceKey.trim() },
      });
      if (existing) {
        if (existing.userId !== userId) {
          throw new ForbiddenException('This generated event belongs to another user.');
        }
        return existing;
      }
    }

    const overlappingEvents = await this.prisma.scheduleEvent.findMany({
      where: {
        OR: [{ userId }, { userId: null }],
        AND: [
          {
            OR: [
              { date: { lt: endDate }, endDate: { gt: date } },
              { isRecurring: true, date: { lt: endDate } },
            ],
          },
        ],
        completed: false,
        status: { notIn: ['completed', 'cancelled'] },
      },
      select: {
        title: true,
        date: true,
        endDate: true,
        isRecurring: true,
        recurrencePattern: true,
        metadata: true,
      },
    });
    const conflict = findOverlappingEvent(overlappingEvents, date, endDate);
    if (conflict) {
      throw new BadRequestException(
        `This session overlaps with "${(conflict as typeof conflict & { title: string }).title}" scheduled for ${conflict.date.toISOString()}.`,
      );
    }
    const status = data.status ?? (data.completed ? 'completed' : 'pending');
    const completed =
      data.status === undefined ? (data.completed ?? false) : status === 'completed';

    const createData = {
        userId,
        sourceKey:
          typeof data.sourceKey === 'string' && data.sourceKey.trim()
            ? data.sourceKey.trim()
            : undefined,
        seriesId: data.isRecurring
          ? (data.seriesId?.trim() || data.sourceKey?.trim() || undefined)
          : null,
        title: data.title,
        description: data.description,
        date,
        endDate,
        type: data.type,
        location: data.location,
        timeZone: data.timeZone,
        instructor: data.instructor,
        completed,
        allDay: data.allDay ?? false,
        priority: data.priority ?? 1,
        status,
        category: data.category ?? 'academic',
        color: data.color ?? '#6366F1',
        isRecurring: data.isRecurring ?? false,
        recurrencePattern:
          data.isRecurring ? data.recurrencePattern : null,
        reminders: data.reminders ?? [15, 1440],
        attendees: data.attendees ?? [],
        metadata: data.metadata,
        topicId: data.topicId,
        courseId: data.courseId,
        learningPathId: data.learningPathId,
        unitId: data.unitId,
        goalId: data.goalId,
        studySessionId: data.studySessionId,
      };

    try {
      if (typeof (this.prisma as any).$transaction === 'function') {
        return await (this.prisma as any).$transaction(
          async (tx: any) => {
            const concurrentEvents = await tx.scheduleEvent.findMany({
              where: {
                OR: [{ userId }, { userId: null }],
                AND: [
                  {
                    OR: [
                      { date: { lt: endDate }, endDate: { gt: date } },
                      { isRecurring: true, date: { lt: endDate } },
                    ],
                  },
                ],
                completed: false,
                status: { notIn: ['completed', 'cancelled'] },
              },
              select: {
                title: true,
                date: true,
                endDate: true,
                isRecurring: true,
                recurrencePattern: true,
                metadata: true,
              },
            });
            const concurrentConflict = findOverlappingEvent(
              concurrentEvents,
              date,
              endDate,
            );
            if (concurrentConflict) {
              throw new BadRequestException(
                `This session overlaps with "${(concurrentConflict as typeof concurrentConflict & { title: string }).title}" scheduled for ${concurrentConflict.date.toISOString()}.`,
              );
            }
            return tx.scheduleEvent.create({ data: createData });
          },
          { isolationLevel: 'Serializable' },
        );
      }

      return await this.prisma.scheduleEvent.create({ data: createData });
    } catch (error) {
      const sourceKey =
        typeof data.sourceKey === 'string' ? data.sourceKey.trim() : '';
      if (
        !sourceKey ||
        !error ||
        typeof error !== 'object' ||
        !('code' in error) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }

      const existing = await this.prisma.scheduleEvent.findUnique({
        where: { sourceKey },
      });
      if (!existing) throw error;
      if (existing.userId !== userId) {
        throw new ForbiddenException(
          'This generated event belongs to another user.',
        );
      }
      return existing;
    }
  }

  async findAll(
    userId: string,
    startDate?: Date,
    endDate?: Date,
  ): Promise<ScheduleEvent[]> {
    if (
      (startDate && Number.isNaN(startDate.getTime())) ||
      (endDate && Number.isNaN(endDate.getTime()))
    ) {
      throw new BadRequestException('A valid event date range is required');
    }
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException(
        'The event range end must be after its start',
      );
    }

    const events = await this.prisma.scheduleEvent.findMany({
      where: {
        AND: [
          { OR: [{ userId }, { userId: null }] },
          ...(startDate || endDate
            ? [
                {
                  OR: [
                    {
                      ...(startDate ? { endDate: { gt: startDate } } : {}),
                      ...(endDate ? { date: { lt: endDate } } : {}),
                    },
                    { isRecurring: true, ...(endDate ? { date: { lt: endDate } } : {}) },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: { date: 'asc' },
    });

    return events.filter((event) => {
      if (event.isRecurring && startDate) {
        const pattern = event.recurrencePattern as { endDate?: unknown } | null;
        const recurrenceEnd =
          pattern?.endDate instanceof Date
            ? pattern.endDate
            : typeof pattern?.endDate === 'string'
              ? new Date(pattern.endDate)
              : undefined;
        if (
          recurrenceEnd &&
          Number.isFinite(recurrenceEnd.getTime()) &&
          recurrenceEnd.getTime() + (event.endDate.getTime() - event.date.getTime()) <=
            startDate.getTime()
        ) {
          return false;
        }
      }
      const metadata = event.metadata;
      return !(
        metadata &&
        typeof metadata === 'object' &&
        !Array.isArray(metadata) &&
        ('goalId' in metadata || metadata.createdFromGoal === true)
      );
    });
  }

  async findOne(id: string, userId: string): Promise<ScheduleEvent> {
    const event = await this.prisma.scheduleEvent.findFirst({
      where: {
        id,
        OR: [{ userId }, { userId: null }],
      },
    });

    if (!event) {
      throw new NotFoundException(`Event with ID ${id} not found`);
    }

    return event;
  }

  async update(
    id: string,
    userId: string,
    data: UpdateEventDto,
  ): Promise<ScheduleEvent> {
    const event = await this.findOne(id, userId);

    if (event.userId !== userId) {
      throw new ForbiddenException('You do not have permission to update this event');
    }

    if (event.isRecurring && data.updateScope === 'single') {
      if (!data.occurrenceDate) {
        throw new BadRequestException('occurrenceDate is required for a single-occurrence edit.');
      }
      const occurrenceDate = new Date(data.occurrenceDate);
      if (Number.isNaN(occurrenceDate.getTime())) {
        throw new BadRequestException('A valid occurrenceDate is required.');
      }
      const baseMetadata =
        event.metadata && typeof event.metadata === 'object' && !Array.isArray(event.metadata)
          ? event.metadata as Record<string, unknown>
          : {};
      const overrides =
        baseMetadata.occurrenceOverrides && typeof baseMetadata.occurrenceOverrides === 'object'
          ? baseMetadata.occurrenceOverrides as Record<string, unknown>
          : {};
      overrides[occurrenceDate.toISOString()] = {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.date !== undefined ? { date: data.date } : {}),
        ...(data.endDate !== undefined ? { endDate: data.endDate } : {}),
        ...(data.location !== undefined ? { location: data.location } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.completed !== undefined ? { completed: data.completed } : {}),
        ...(data.status === 'cancelled' ? { cancelled: true } : {}),
      };
      return this.prisma.scheduleEvent.update({
        where: { id },
        data: { metadata: { ...baseMetadata, occurrenceOverrides: overrides } as any },
      });
    }

    // Build update object dynamically to only include provided fields
    const updateData: Record<string, unknown> = {};

    if (data.title !== undefined) {
      updateData.title = data.title;
    }
    if (data.description !== undefined) {
      updateData.description = data.description;
    }
    if (data.date !== undefined) {
      updateData.date = new Date(data.date);
    }
    if (data.endDate !== undefined) {
      updateData.endDate = new Date(data.endDate);
    }
    if (data.type !== undefined) {
      updateData.type = data.type;
    }
    if (data.location !== undefined) {
      updateData.location = data.location;
    }
    if (data.timeZone !== undefined) {
      updateData.timeZone = data.timeZone;
    }
    if (data.instructor !== undefined) {
      updateData.instructor = data.instructor;
    }
    if (data.allDay !== undefined) {
      updateData.allDay = data.allDay;
    }
    if (data.priority !== undefined) {
      updateData.priority = data.priority;
    }
    if (data.status !== undefined) {
      updateData.status = data.status;
    }
    if (data.category !== undefined) {
      updateData.category = data.category;
    }
    if (data.color !== undefined) {
      updateData.color = data.color;
    }
    if (data.sourceKey !== undefined) {
      updateData.sourceKey =
        typeof data.sourceKey === 'string' && data.sourceKey.trim()
          ? data.sourceKey.trim()
          : null;
    }
    if (data.seriesId !== undefined) {
      updateData.seriesId = data.seriesId.trim() || null;
    }
    if (data.isRecurring !== undefined) {
      updateData.isRecurring = data.isRecurring;
    }
    if (data.recurrencePattern !== undefined) {
      updateData.recurrencePattern = data.recurrencePattern;
    }
    if (data.reminders !== undefined) {
      updateData.reminders = data.reminders;
    }
    if (data.attendees !== undefined) {
      updateData.attendees = data.attendees;
    }
    if (data.metadata !== undefined) {
      updateData.metadata = data.metadata;
    }
    if (data.topicId !== undefined) {
      updateData.topicId = data.topicId;
    }
    if (data.courseId !== undefined) {
      updateData.courseId = data.courseId;
    }
    if (data.learningPathId !== undefined) {
      updateData.learningPathId = data.learningPathId;
    }
    if (data.unitId !== undefined) {
      updateData.unitId = data.unitId;
    }
    if (data.goalId !== undefined) {
      updateData.goalId = data.goalId;
    }
    if (data.studySessionId !== undefined) {
      updateData.studySessionId = data.studySessionId;
    }

    const date = data.date !== undefined ? new Date(data.date) : event.date;
    const endDate =
      data.endDate !== undefined ? new Date(data.endDate) : event.endDate;
    if (!isValidEventWindow(date, endDate)) {
      throw new BadRequestException(
        'The event end time must be after its start time.',
      );
    }
    this.validateStatus(data.status);

    await this.validateRelatedResources(userId, {
      courseId: data.courseId !== undefined ? data.courseId : event.courseId,
      unitId: data.unitId !== undefined ? data.unitId : event.unitId,
      topicId: data.topicId !== undefined ? data.topicId : event.topicId,
      learningPathId:
        data.learningPathId !== undefined
          ? data.learningPathId
          : event.learningPathId,
      goalId: data.goalId !== undefined ? data.goalId : event.goalId,
      studySessionId:
        data.studySessionId !== undefined
          ? data.studySessionId
          : event.studySessionId,
    });
    try {
      validateRecurrencePattern(
        data.isRecurring ?? event.isRecurring,
        data.recurrencePattern ?? event.recurrencePattern,
        date,
      );
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid recurrence pattern.',
      );
    }

    const effectiveStatus =
      data.status ??
      (data.completed === undefined
        ? event.status
        : data.completed
          ? 'completed'
          : event.status === 'completed'
            ? 'pending'
            : event.status);
    const effectiveCompleted =
      data.status === undefined
        ? (data.completed ?? event.completed)
        : data.status === 'completed';
    if (data.status !== undefined || data.completed !== undefined) {
      updateData.status = effectiveStatus;
      updateData.completed = effectiveCompleted;
    }
    if (
      !effectiveCompleted &&
      effectiveStatus !== 'completed' &&
      effectiveStatus !== 'cancelled'
    ) {
      const overlappingEvents = await this.prisma.scheduleEvent.findMany({
        where: {
          id: { not: id },
          OR: [{ userId }, { userId: null }],
          AND: [
            {
              OR: [
                { date: { lt: endDate }, endDate: { gt: date } },
                { isRecurring: true, date: { lt: endDate } },
              ],
            },
          ],
          completed: false,
          status: { notIn: ['completed', 'cancelled'] },
        },
        select: {
          title: true,
          date: true,
          endDate: true,
          isRecurring: true,
          recurrencePattern: true,
          metadata: true,
        },
      });
      const conflict = findOverlappingEvent(overlappingEvents, date, endDate);
      if (conflict) {
        throw new BadRequestException(
          `This session overlaps with "${(conflict as typeof conflict & { title: string }).title}" scheduled for ${conflict.date.toISOString()}.`,
        );
      }
    }

    if (typeof (this.prisma as any).$transaction === 'function') {
      return (this.prisma as any).$transaction(
        async (tx: any) => {
          if (
            !effectiveCompleted &&
            effectiveStatus !== 'completed' &&
            effectiveStatus !== 'cancelled'
          ) {
            const concurrentEvents = await tx.scheduleEvent.findMany({
              where: {
                id: { not: id },
                OR: [{ userId }, { userId: null }],
                AND: [
                  {
                    OR: [
                      { date: { lt: endDate }, endDate: { gt: date } },
                      { isRecurring: true, date: { lt: endDate } },
                    ],
                  },
                ],
                completed: false,
                status: { notIn: ['completed', 'cancelled'] },
              },
              select: {
                title: true,
                date: true,
                endDate: true,
                isRecurring: true,
                recurrencePattern: true,
                metadata: true,
              },
            });
            const concurrentConflict = findOverlappingEvent(
              concurrentEvents,
              date,
              endDate,
            );
            if (concurrentConflict) {
              throw new BadRequestException(
                `This session overlaps with "${(concurrentConflict as typeof concurrentConflict & { title: string }).title}" scheduled for ${concurrentConflict.date.toISOString()}.`,
              );
            }
          }
          return tx.scheduleEvent.update({ where: { id }, data: updateData });
        },
        { isolationLevel: 'Serializable' },
      );
    }

    return this.prisma.scheduleEvent.update({
      where: { id },
      data: updateData,
    });
  }

  async remove(id: string, userId: string): Promise<void> {
    const event = await this.findOne(id, userId);

    if (event.userId !== userId) {
      throw new ForbiddenException('You do not have permission to delete this event');
    }

    await this.prisma.scheduleEvent.delete({
      where: { id },
    });
  }

  private validateStatus(status: string | undefined): void {
    if (
      status !== undefined &&
      !['pending', 'in_progress', 'completed', 'cancelled'].includes(status)
    ) {
      throw new BadRequestException(
        'Event status must be pending, in_progress, completed, or cancelled.',
      );
    }
  }

  private validateRecurrence(
    isRecurring: boolean | undefined,
    recurrencePattern: unknown,
  ): void {
    if (!isRecurring) return;
    if (!recurrencePattern || typeof recurrencePattern !== 'object') {
      throw new BadRequestException('A recurring event requires a recurrence pattern.');
    }
    const pattern = recurrencePattern as {
      frequency?: unknown;
      endDate?: unknown;
      daysOfWeek?: unknown;
    };
    if (!['daily', 'weekly', 'monthly', 'yearly'].includes(String(pattern.frequency))) {
      throw new BadRequestException('Invalid recurrence frequency.');
    }
    if (
      pattern.frequency === 'weekly' &&
      (!Array.isArray(pattern.daysOfWeek) ||
        pattern.daysOfWeek.length === 0 ||
        pattern.daysOfWeek.some((day) =>
          typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6,
        ))
    ) {
      throw new BadRequestException(
        'Weekly recurrence requires at least one valid day of week.',
      );
    }
    if (pattern.endDate !== undefined && pattern.endDate !== null) {
      const endDateValue =
        typeof pattern.endDate === 'string' ||
        typeof pattern.endDate === 'number'
          ? pattern.endDate
          : null;
      if (endDateValue === null) {
        throw new BadRequestException('Invalid recurrence end date.');
      }
      const endDate = new Date(endDateValue);
      if (Number.isNaN(endDate.getTime())) {
        throw new BadRequestException('Invalid recurrence end date.');
      }
    }
  }

  private async validateRelatedResources(
    userId: string,
    references: {
      courseId?: string | null;
      unitId?: string | null;
      topicId?: string | null;
      learningPathId?: string | null;
      goalId?: string | null;
      studySessionId?: string | null;
    },
  ): Promise<void> {
    const [course, unit, topic, learningPath, goal, studySession] =
      await Promise.all([
        references.courseId
          ? this.prisma.course.findUnique({
              where: { id: references.courseId },
              select: { id: true },
            })
          : undefined,
        references.unitId
          ? this.prisma.unit.findUnique({
              where: { id: references.unitId },
              select: { id: true, courseId: true },
            })
          : undefined,
        references.topicId
          ? this.prisma.topic.findUnique({
              where: { id: references.topicId },
              select: {
                id: true,
                unitId: true,
                unit: { select: { courseId: true } },
              },
            })
          : undefined,
        references.learningPathId
          ? this.prisma.learningPath.findUnique({
              where: { id: references.learningPathId },
              select: { id: true },
            })
          : undefined,
        references.goalId
          ? this.prisma.learningGoal.findFirst({
              where: { id: references.goalId, userId },
              select: { id: true },
            })
          : undefined,
        references.studySessionId
          ? this.prisma.studySession.findFirst({
              where: { id: references.studySessionId, userId },
              select: {
                id: true,
                topicId: true,
                topic: {
                  select: {
                    id: true,
                    unitId: true,
                    unit: { select: { courseId: true } },
                  },
                },
              },
            })
          : undefined,
      ]);

    if (references.courseId && !course) {
      throw new NotFoundException('The related course was not found.');
    }
    if (references.unitId && !unit) {
      throw new NotFoundException('The related unit was not found.');
    }
    if (references.topicId && !topic) {
      throw new NotFoundException('The related topic was not found.');
    }
    if (references.learningPathId && !learningPath) {
      throw new NotFoundException('The related learning path was not found.');
    }
    if (
      references.learningPathId &&
      typeof (this.prisma as any).learningPathProgress?.findFirst === 'function'
    ) {
      const progress = await (this.prisma as any).learningPathProgress.findFirst({
        where: {
          learningPathId: references.learningPathId,
          userId,
        },
        select: { id: true },
      });
      if (!progress) {
        throw new ForbiddenException(
          'You do not have access to the related learning path.',
        );
      }
    }
    if (references.goalId && !goal) {
      throw new NotFoundException('The related learning goal was not found.');
    }
    if (references.studySessionId && !studySession) {
      throw new NotFoundException('The related study session was not found.');
    }
    if (unit && topic && topic.unitId !== unit.id) {
      throw new BadRequestException(
        'The related topic does not belong to the selected unit.',
      );
    }
    if (course && unit && unit.courseId !== course.id) {
      throw new BadRequestException(
        'The related unit does not belong to the selected course.',
      );
    }
    if (course && topic && topic.unit.courseId !== course.id) {
      throw new BadRequestException(
        'The related topic does not belong to the selected course.',
      );
    }
    if (studySession && topic && studySession.topicId && studySession.topicId !== topic.id) {
      throw new BadRequestException(
        'The related study session does not belong to the selected topic.',
      );
    }
    if (studySession && unit && studySession.topic?.unitId && studySession.topic.unitId !== unit.id) {
      throw new BadRequestException(
        'The related study session does not belong to the selected unit.',
      );
    }
    if (studySession && course && studySession.topic?.unit.courseId && studySession.topic.unit.courseId !== course.id) {
      throw new BadRequestException(
        'The related study session does not belong to the selected course.',
      );
    }
  }
}
