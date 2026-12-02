import { apiService } from '@/features/auth/services/apiClient';
import { flashcardApi } from '@/features/assessment/services/flashcardApi';
import type { ScheduleEvent } from '@/shared/types/studyInterface';
import { getUtcDateKey } from '@/shared/utils/date-only';
import { learningGoalsService } from '../../services/learningGoalsService';
import {
  getAggregateScheduleState,
  type ScheduleResultSourceState,
  type ScheduleSourceState,
} from './scheduleSourceState';
export type { ScheduleEvent as Event };
export type { ScheduleEvent };
export type { ScheduleResultSourceState } from './scheduleSourceState';

export interface ScheduleFetchResult {
  events: ScheduleEvent[];
  errors: string[];
  sourceStates: ScheduleResultSourceStates;
}

export type ScheduleResultSource =
  | 'calendar'
  | 'scheduleEvents'
  | 'studySessions'
  | 'goals'
  | 'studyGroups'
  | 'deadlines'
  | 'reviews';
export type ScheduleResultSourceStates = Partial<Record<ScheduleResultSource, ScheduleResultSourceState>>;

export const getScheduleErrorMessage = (error: unknown, fallback: string): string => {
  if (typeof error === 'string' && error.trim()) return error;
  if (!error || typeof error !== 'object' || !('message' in error)) return fallback;

  const { message } = error as { message?: unknown };
  if (typeof message === 'string' && message.trim()) return message;
  if (Array.isArray(message)) {
    const messages = message.filter((item): item is string => typeof item === 'string');
    if (messages.length > 0) return messages.join(' ');
  }
  return fallback;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Serialize errors safely for logging so we show useful fields
 * (message, stack, status, code, details, rawResponse) instead of
 * printing an often-empty object.
 */
function serializeError(err: unknown): Record<string, unknown> {
  const e = err as any;
  const out: Record<string, unknown> = {};
  try {
    out.message = e?.message ?? (typeof e === 'string' ? e : String(e));
    if (e?.stack) out.stack = e.stack;
    if (e?.status) out.status = e.status;
    if (e?.code) out.code = e.code;
    if (e?.details) out.details = e.details;
    if (e?.rawResponse) out.rawResponse = e.rawResponse;
    // include enumerable keys for debugging
    try {
      out.keys = Object.keys(e || {});
    } catch {}
  } catch {
    out.message = String(err);
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const parseDate = (dateVal: unknown): Date | null => {
  if (dateVal == null) return null;
  const d = new Date(dateVal as Date | string | number);
  return isNaN(d.getTime()) ? null : d;
};

const parseCalendarDate = (dateVal: unknown): Date | null => {
  if (typeof dateVal === 'string' || dateVal instanceof Date) {
    const dateKey = getUtcDateKey(dateVal);
    if (dateKey) {
      const [year, month, day] = dateKey.split('-').map(Number);
      return new Date(year, month - 1, day, 12);
    }
  }
  return parseDate(dateVal);
};

const safeString = (val: unknown, fallback = ''): string => {
  if (val == null) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return fallback;
  }
};

const expandRecurringEvents = (
  events: ScheduleEvent[],
  startDate?: Date,
  endDate?: Date
): ScheduleEvent[] => {
  const rangeStart = startDate ?? new Date();
  const rangeEnd = endDate ?? new Date(rangeStart.getTime() + 365 * 24 * 60 * 60 * 1000);

  return events.flatMap(event => {
    if (!event.isRecurring || !event.recurrencePattern) return [event];
    const pattern = event.recurrencePattern;
    const instances: ScheduleEvent[] = [];
    const duration = Math.max(0, event.endDate.getTime() - event.date.getTime());
    const limit = pattern.endDate
      ? new Date(Math.min(pattern.endDate.getTime(), rangeEnd.getTime()))
      : rangeEnd;
    const cursor = new Date(event.date);
    const monthlyAnchorDay = cursor.getDate();
    const searchFrom = new Date(rangeStart.getTime() - duration);
    if (cursor < searchFrom) {
      const elapsed = searchFrom.getTime() - cursor.getTime();
      if (pattern.frequency === 'daily') {
        cursor.setDate(cursor.getDate() + Math.floor(elapsed / 86_400_000));
      } else if (pattern.frequency === 'weekly') {
        cursor.setDate(cursor.getDate() + Math.floor(elapsed / 604_800_000) * 7);
      } else if (pattern.frequency === 'monthly') {
        const months =
          (searchFrom.getFullYear() - cursor.getFullYear()) * 12 +
          searchFrom.getMonth() - cursor.getMonth();
        advanceMonth(cursor, Math.max(0, months), monthlyAnchorDay);
      } else {
        advanceYear(cursor, Math.max(0, searchFrom.getFullYear() - cursor.getFullYear()),
          event.date.getMonth(), monthlyAnchorDay);
      }
    }
    const configuredDays = pattern.daysOfWeek?.filter(
      day => Number.isInteger(day) && day >= 0 && day <= 6
    );
    const recurrenceDays = configuredDays?.length ? configuredDays : [event.date.getDay()];
    if (pattern.frequency === 'weekly' && cursor.getTime() !== event.date.getTime()) {
      const nextDay = recurrenceDays
        .map(day => (day - cursor.getDay() + 7) % 7)
        .sort((left, right) => left - right)[0];
      cursor.setDate(cursor.getDate() + nextDay);
    }

    while (cursor <= limit) {
      if (cursor < rangeEnd && new Date(cursor.getTime() + duration) > rangeStart) {
        const start = new Date(cursor);
        const metadata =
          event.metadata && typeof event.metadata === 'object'
            ? event.metadata as Record<string, unknown>
            : {};
        const cancelledOccurrences = Array.isArray(metadata.cancelledOccurrences)
          ? metadata.cancelledOccurrences as string[]
          : [];
        const overrides =
          metadata.occurrenceOverrides && typeof metadata.occurrenceOverrides === 'object'
            ? metadata.occurrenceOverrides as Record<string, Record<string, unknown>>
            : {};
        const override = overrides[start.toISOString()];
        if (cancelledOccurrences.includes(start.toISOString()) || override?.cancelled) {
          // cancelled: do not emit an instance
        } else {
        instances.push({
          ...event,
          ...(override?.title ? { title: String(override.title) } : {}),
          ...(override?.description ? { description: String(override.description) } : {}),
          ...(override?.location ? { location: String(override.location) } : {}),
          ...(override?.status ? { status: String(override.status) } : {}),
          ...(typeof override?.completed === 'boolean' ? { completed: override.completed } : {}),
          id: `${event.id}:${start.toISOString()}`,
          recurrenceInstance: {
            eventId: event.id,
            baseDate: new Date(event.date),
            baseEndDate: new Date(event.endDate),
          },
          date: start,
          endDate: new Date(start.getTime() + duration),
          ...(override?.date ? { date: new Date(String(override.date)) } : {}),
          ...(override?.endDate ? { endDate: new Date(String(override.endDate)) } : {}),
        });
        }
      }
      if (pattern.frequency === 'daily') {
        cursor.setDate(cursor.getDate() + 1);
      } else if (pattern.frequency === 'weekly') {
        const currentIndex = cursor.getDay();
        const nextDay = recurrenceDays
          .map(day => (day - currentIndex + 7) % 7 || 7)
          .sort((a, b) => a - b)[0];
        cursor.setDate(cursor.getDate() + nextDay);
      } else if (pattern.frequency === 'monthly') {
        advanceMonth(cursor, 1, monthlyAnchorDay);
      } else {
        advanceYear(cursor, 1, event.date.getMonth(), monthlyAnchorDay);
      }
    }

    return instances;
  });
};

function advanceMonth(date: Date, months: number, anchorDay: number): void {
  const target = new Date(date);
  target.setDate(1);
  target.setMonth(target.getMonth() + months);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(anchorDay, lastDay));
  date.setTime(target.getTime());
}

function advanceYear(date: Date, years: number, anchorMonth: number, anchorDay: number): void {
  const target = new Date(date);
  target.setDate(1);
  target.setFullYear(target.getFullYear() + years);
  target.setMonth(anchorMonth, 1);
  const lastDay = new Date(target.getFullYear(), anchorMonth + 1, 0).getDate();
  target.setDate(Math.min(anchorDay, lastDay));
  date.setTime(target.getTime());
}

const scheduleService = {
  async getSessions(
    userId?: string,
    _startDate?: Date,
    _endDate?: Date
  ): Promise<ScheduleFetchResult> {
    const sourceNames = [
      'schedule events',
      'study sessions',
      'goals',
      'study groups',
      'deadlines',
      'reviews',
    ];
    const results = await Promise.allSettled([
      this.getRawEvents(_startDate, _endDate),
      this.getStudySessions(userId, _startDate, _endDate),
      this.getGoals(userId, _startDate, _endDate),
      this.getStudyGroups(_startDate, _endDate),
      this.getDeadlines(userId, _startDate, _endDate),
      this.getScheduledReviews(userId, _startDate, _endDate),
    ]);

    const errors = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return [];
      console.error(`Error fetching ${sourceNames[index]}:`, result.reason);
      const reason = result.reason as { status?: number; response?: { status?: number }; message?: string };
      const status = reason?.status ?? reason?.response?.status;
      if (status === 403) {
        return [`${sourceNames[index]} is access restricted (403).`];
      }
      if (status === 400) {
        return [`${sourceNames[index]} returned an invalid request (400).`];
      }
      return [`${sourceNames[index]} could not be loaded${status ? ` (${status})` : ''}.`];
    });
    const sourceKeys = [
      'scheduleEvents',
      'studySessions',
      'goals',
      'studyGroups',
      'deadlines',
      'reviews',
    ] as const;
    const sourceStates: ScheduleFetchResult['sourceStates'] = {};
    results.forEach((result, index) => {
      const key = sourceKeys[index];
      sourceStates[key] =
        result.status === 'rejected'
          ? 'unavailable'
          : result.value.length === 0
            ? 'empty'
            : 'available';
    });
    const resolvedSourceStates = sourceKeys
      .map(key => sourceStates[key])
      .filter((state): state is ScheduleSourceState => state !== undefined);
    sourceStates.calendar = getAggregateScheduleState(resolvedSourceStates);
    const goalEvents = results[2].status === 'fulfilled' ? results[2].value : [];
    const goalEventKeys = new Set(
      goalEvents.map(event =>
        `goal:${event.sourceId ?? event.goalId ?? event.id}:${event.date.toISOString().slice(0, 10)}`
      )
    );
    const allEvents = results.flatMap((result, index) => {
      if (result.status !== 'fulfilled') return [];
      if (index !== 0) return result.value;
      return result.value.filter(event => {
        if (event.goalId && event.type !== 'study') return false;
        const key = `goal:${event.sourceId ?? event.goalId ?? event.id}:${event.date.toISOString().slice(0, 10)}`;
        return event.type !== 'goal' || !goalEventKeys.has(key);
      });
    });

    const expandedEvents = expandRecurringEvents(allEvents, _startDate, _endDate);
    const seen = new Set<string>();
    const events = expandedEvents.filter(event => {
      if (!event.id) return true;
      const sourceIdentity = event.sourceKey ?? event.sourceId ?? event.id;
      const occurrence = event.recurrenceInstance ? `:${event.date.toISOString()}` : '';
      const identity = `${event.sourceType ?? 'unknown'}:${sourceIdentity}${occurrence}`;
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    });

    return { events, errors, sourceStates };
  },

  async getScheduledReviews(
    userId?: string,
    startDate?: Date,
    endDate?: Date
  ): Promise<ScheduleEvent[]> {
    if (!userId || !startDate || !endDate) return [];

    try {
      const reviews = await flashcardApi.getScheduledReviews(userId, startDate, endDate);
      return reviews
        .map(review => {
          const date = new Date(`${review.date}T00:00:00`);
          return {
            id: `review:${review.date}:${review.courseId ?? 'general'}:${review.topicId ?? 'general'}`,
            title: review.title,
            description: review.description,
            date,
            endDate: date,
            type: 'review',
            category: 'academic',
            location: review.courseId ? 'Course review' : 'Spaced repetition',
            allDay: true,
            courseId: review.courseId,
            unitId: review.unitId,
            topicId: review.topicId,
            completed: false,
            sourceType: 'review' as const,
            sourceId: `review:${review.date}:${review.courseId ?? 'general'}:${review.topicId ?? 'general'}`,
          };
        })
        .filter(review => !Number.isNaN(review.date.getTime()));
    } catch (error) {
      console.error('Error fetching scheduled course reviews:', serializeError(error));
      throw error;
    }
  },

  async getDeadlines(
    userId?: string,
    _startDate?: Date,
    _endDate?: Date
  ): Promise<ScheduleEvent[]> {
    try {
      const endpoint = '/deadlines';
      const response = await apiService.get(endpoint, {
        params: {
          ...(_startDate ? { startDate: _startDate.toISOString() } : {}),
          ...(_endDate ? { endDate: _endDate.toISOString() } : {}),
        },
      });
      const raw = response as unknown;
      const maybeData =
        raw && typeof raw === 'object' ? (raw as { data?: unknown }).data : undefined;
      const data = Array.isArray(raw)
        ? (raw as unknown[])
        : Array.isArray(maybeData)
          ? (maybeData as unknown[])
          : maybeData
            ? ([maybeData] as unknown[])
            : [];

      return data
        .map((deadline: unknown) => {
          const d = deadline as { [k: string]: unknown };
          const parsedDate = parseCalendarDate(d.dueDate ?? d.date);
          if (!parsedDate) return null;

          if (_startDate && parsedDate < _startDate) return null;
          if (_endDate && parsedDate > _endDate) return null;

          return {
            id: safeString(d.id),
            title: `Deadline: ${safeString(d.title)}`,
            description: safeString(d.description ?? ''),
            date: parsedDate,
            endDate: parsedDate,
            type: safeString(d.type, 'exam'),
            location: 'Academic Portal',
            completed: !!d.completed,
            sourceType: 'deadline',
            sourceId: safeString(d.id),
          } as ScheduleEvent;
        })
        .filter(Boolean) as ScheduleEvent[];
    } catch (error) {
      console.error('Error fetching deadlines:', serializeError(error));
      throw error;
    }
  },

  async getRawEvents(_startDate?: Date, _endDate?: Date): Promise<ScheduleEvent[]> {
    try {
      const response = await apiService.get('/events', {
        params: {
          ...(_startDate ? { startDate: _startDate.toISOString() } : {}),
          ...(_endDate ? { endDate: _endDate.toISOString() } : {}),
        },
      });
      const raw = response as unknown;
      const maybeData =
        raw && typeof raw === 'object' ? (raw as { data?: unknown }).data : undefined;
      const data = Array.isArray(raw)
        ? (raw as unknown[])
        : Array.isArray(maybeData)
          ? (maybeData as unknown[])
          : maybeData
            ? ([maybeData] as unknown[])
            : [];

      return data
        .map((session: unknown) => {
          const s = session as { [k: string]: unknown };
          const dateRaw = s.date ?? s.startDate;
          const endDateRaw = s.endDate;
          const parsedDate = parseDate(dateRaw);
          if (!parsedDate) return null;

          const metadata =
            s.metadata && typeof s.metadata === 'object' && !Array.isArray(s.metadata)
              ? (s.metadata as Record<string, unknown>)
              : {};

          return {
            id: safeString(s.id),
            title: safeString(s.title, 'Untitled ScheduleEvent'),
            description: safeString(s.description ?? s.notes ?? ''),
            date: parsedDate,
            endDate: parseDate(endDateRaw) ?? new Date(parsedDate.getTime() + 3600000),
            type: safeString(s.type, 'study'),
            location: safeString(s.location, ''),
            instructor: typeof s.instructor === 'string' ? s.instructor : null,
            completed: !!s.completed || !!metadata.completed,
            status: safeString(s.status, 'pending'),
            allDay: !!s.allDay,
            metadata,
            sourceType: 'appointment',
            sourceId: safeString(s.id),
            sourceKey: typeof s.sourceKey === 'string' ? s.sourceKey : null,
            seriesId: typeof s.seriesId === 'string' ? s.seriesId : null,
            timeZone: typeof s.timeZone === 'string' ? s.timeZone : null,
            courseId:
              typeof s.courseId === 'string'
                ? s.courseId
                : typeof metadata.courseId === 'string'
                  ? metadata.courseId
                  : null,
            topicId:
              typeof s.topicId === 'string'
                ? s.topicId
                : typeof metadata.topicId === 'string'
                  ? metadata.topicId
                  : null,
            learningPathId:
              typeof s.learningPathId === 'string'
                ? s.learningPathId
                : typeof metadata.learningPathId === 'string'
                  ? metadata.learningPathId
                  : null,
            goalId:
              typeof s.goalId === 'string'
                ? s.goalId
                : typeof metadata.goalId === 'string'
                  ? metadata.goalId
                  : undefined,
            unitId:
              typeof s.unitId === 'string'
                ? s.unitId
                : typeof metadata.unitId === 'string'
                  ? metadata.unitId
                  : null,
            studySessionId:
              typeof s.studySessionId === 'string'
                ? s.studySessionId
                : typeof metadata.studySessionId === 'string'
                  ? metadata.studySessionId
                  : undefined,
            isRecurring: !!s.isRecurring,
            recurrencePattern:
              s.recurrencePattern && typeof s.recurrencePattern === 'object'
                ? {
                    ...(s.recurrencePattern as ScheduleEvent['recurrencePattern']),
                    endDate: (s.recurrencePattern as { endDate?: unknown }).endDate
                      ? (parseDate((s.recurrencePattern as { endDate: unknown }).endDate) ??
                        undefined)
                      : undefined,
                  }
                : undefined,
          } as ScheduleEvent;
        })
        .filter(Boolean) as ScheduleEvent[];
    } catch (error) {
      console.error('Error fetching raw events:', serializeError(error));
      throw error;
    }
  },

  async getStudySessions(
    userId?: string,
    _startDate?: Date,
    _endDate?: Date
  ): Promise<ScheduleEvent[]> {
    try {
      const response = await apiService.get('/study/sessions', {
        params: {
          ...(_startDate ? { startDate: _startDate.toISOString() } : {}),
          ...(_endDate ? { endDate: _endDate.toISOString() } : {}),
        },
      });
      const raw = response as unknown;
      const maybeData =
        raw && typeof raw === 'object' ? (raw as { data?: unknown }).data : undefined;
      const data = Array.isArray(raw)
        ? (raw as unknown[])
        : Array.isArray(maybeData)
          ? (maybeData as unknown[])
          : maybeData
            ? ([maybeData] as unknown[])
            : [];

      return data
        .map((session: unknown) => {
          const s = session as { [k: string]: unknown };
          const parsedDate = parseDate(s.startTime ?? s.startDate);
          if (!parsedDate) return null;

          const duration = typeof s.duration === 'number' ? s.duration : Number(s.duration ?? 60);

          const topicTitle =
            s.topic && typeof s.topic === 'object'
              ? (s.topic as { title?: unknown }).title
              : undefined;
          return {
            id: safeString(s.id),
            title: safeString(topicTitle ?? 'Study Session'),
            description: safeString(s.notes ?? ''),
            date: parsedDate,
            endDate: parseDate(s.endTime) ?? new Date(parsedDate.getTime() + duration * 60000),
            type: 'study',
            location: 'Virtual Classroom',
            completed: !!s.endTime,
            sourceType: 'study_session',
            sourceId: safeString(s.id),
            courseId: typeof s.courseId === 'string' ? s.courseId : null,
            topicId: typeof s.topicId === 'string' ? s.topicId : null,
          } as ScheduleEvent;
        })
        .filter(Boolean) as ScheduleEvent[];
    } catch (error) {
      console.error('Error fetching study sessions:', serializeError(error));
      throw error;
    }
  },

  async getGoals(userId?: string, _startDate?: Date, _endDate?: Date): Promise<ScheduleEvent[]> {
    try {
      const data = await learningGoalsService.getGoals();

      return data
        .map((goal: unknown) => {
          const g = goal as { [k: string]: unknown };
          const parsedDate = parseCalendarDate(g.targetDate);
          if (!parsedDate) return null;
          if (['completed', 'cancelled', 'dropped', 'skipped'].includes(safeString(g.status))) {
            return null;
          }

          if (_startDate && parsedDate < _startDate) return null;
          if (_endDate && parsedDate > _endDate) return null;

          return {
            id: safeString(g.id),
            title: `Goal: ${safeString(g.title)}`,
            description: safeString(g.description ?? ''),
            date: parsedDate,
            endDate: parsedDate,
            type: 'goal',
            location: safeString(g.category, 'Personal'),
            completed: safeString(g.status) === 'completed',
            sourceType: 'goal',
            sourceId: safeString(g.id),
            courseId: typeof g.courseId === 'string' ? g.courseId : null,
            goalId: safeString(g.id),
          } as ScheduleEvent;
        })
        .filter(Boolean) as ScheduleEvent[];
    } catch (error) {
      console.error('Error fetching learning goals:', serializeError(error));
      throw error;
    }
  },

  async getStudyGroups(_startDate?: Date, _endDate?: Date): Promise<ScheduleEvent[]> {
    try {
      const response = await apiService.get('/study-groups/my-groups', {
        params: {
          ...(_startDate ? { startDate: _startDate.toISOString() } : {}),
          ...(_endDate ? { endDate: _endDate.toISOString() } : {}),
        },
      });
      const raw = response as unknown;
      const maybeData =
        raw && typeof raw === 'object' ? (raw as { data?: unknown }).data : undefined;
      const data = Array.isArray(raw)
        ? (raw as unknown[])
        : Array.isArray(maybeData)
          ? (maybeData as unknown[])
          : maybeData
            ? ([maybeData] as unknown[])
            : [];

      return data
        .map((group: unknown) => {
          const g = group as { [k: string]: unknown };
          const parsedDate = parseDate(g.nextMeeting);
          if (!parsedDate) return null;

          if (_startDate && parsedDate < _startDate) return null;
          if (_endDate && parsedDate > _endDate) return null;

          return {
            id: safeString(g.id),
            title: `Group: ${safeString(g.name)}`,
            description: safeString(g.description ?? ''),
            date: parsedDate,
            endDate: parsedDate,
            type: 'group',
            location: safeString(g.type, 'Social'),
            completed: false,
            sourceType: 'study_group',
            sourceId: safeString(g.id),
          } as ScheduleEvent;
        })
        .filter(Boolean) as ScheduleEvent[];
    } catch (error) {
      console.error('Error fetching study groups:', serializeError(error));
      throw error;
    }
  },

  async getEventById(id: string): Promise<ScheduleEvent> {
    try {
      const response = await apiService.get(`/events/${id}`);
      const raw = response as unknown;
      const data =
        raw && typeof raw === 'object' && 'data' in (raw as object)
          ? ((raw as { data?: unknown }).data ?? raw)
          : raw;

      const d = data as { [k: string]: unknown };
      return {
        id: safeString(d.id),
        title: safeString(d.title),
        description: safeString(d.description ?? ''),
        date: new Date(safeString(d.date, String(Date.now()))),
        endDate: new Date(safeString(d.endDate, String(Date.now()))),
        type: safeString(d.type),
        location: safeString(d.location),
        instructor: typeof d.instructor === 'string' ? d.instructor : null,
        courseId: typeof d.courseId === 'string' ? d.courseId : null,
        topicId: typeof d.topicId === 'string' ? d.topicId : null,
        learningPathId: typeof d.learningPathId === 'string' ? d.learningPathId : null,
        unitId: typeof d.unitId === 'string' ? d.unitId : null,
        goalId: typeof d.goalId === 'string' ? d.goalId : undefined,
        studySessionId: typeof d.studySessionId === 'string' ? d.studySessionId : undefined,
        sourceType: 'appointment',
        sourceId: safeString(d.id),
        sourceKey: typeof d.sourceKey === 'string' ? d.sourceKey : null,
        seriesId: typeof d.seriesId === 'string' ? d.seriesId : null,
        timeZone: typeof d.timeZone === 'string' ? d.timeZone : null,
        status: safeString(d.status, 'pending'),
        completed: Boolean(d.completed),
      } as ScheduleEvent;
    } catch (error) {
      console.error('Error fetching event by ID:', error);
      throw error;
    }
  },

  async createEvent(event: Omit<ScheduleEvent, 'id'>): Promise<ScheduleEvent> {
    try {
      const payload = {
        title: event.title,
        description: event.description || '',
        date: event.date.toISOString(),
        endDate: event.endDate.toISOString(),
        type: event.type || 'study',
        location: event.location || '',
        instructor: event.instructor,
        completed: event.completed,
        allDay: event.allDay,
        priority: event.priority,
        status: event.status,
        category: event.category,
        color: event.color,
        isRecurring: event.isRecurring,
        recurrencePattern: event.recurrencePattern
          ? {
              ...event.recurrencePattern,
              endDate: event.recurrencePattern.endDate
                ? event.recurrencePattern.endDate.toISOString()
                : undefined,
            }
          : undefined,
        reminders: event.reminders,
        attendees: event.attendees,
        metadata: event.metadata,
        courseId: event.courseId,
        topicId: event.topicId,
        learningPathId: event.learningPathId,
        unitId: event.unitId,
        goalId: event.goalId,
        studySessionId: event.studySessionId,
        sourceKey: event.sourceKey,
        seriesId: event.seriesId,
        timeZone: event.timeZone,
      };

      const response = await apiService.post('/events', payload);
      const raw = response as unknown;
      const data =
        raw && typeof raw === 'object' && 'data' in (raw as object)
          ? ((raw as { data?: unknown }).data ?? raw)
          : raw;

      const d = data as { [k: string]: unknown };
      const dateRaw = d.date ?? d.startDate;
      const endDateRaw = d.endDate;

      if (!dateRaw) {
        console.warn('scheduleService: Create response missing date fields:', Object.keys(d));
      }

      return {
        id: safeString(d.id),
        title: safeString(d.title, 'Untitled ScheduleEvent'),
        description: safeString(d.description ?? d.notes ?? ''),
        date: new Date(safeString(dateRaw ?? event.date, String(event.date))),
        endDate: new Date(
          safeString(
            endDateRaw ??
              event.endDate ??
              new Date(safeString(dateRaw ?? event.date, String(event.date))).getTime() + 3600000,
            String(event.endDate)
          )
        ),
        type: safeString(d.type, 'study'),
        location: safeString(d.location, ''),
        instructor: typeof d.instructor === 'string' ? d.instructor : null,
        completed: Boolean(d.completed),
        allDay: Boolean(d.allDay),
        status: safeString(d.status, 'pending'),
        courseId: typeof d.courseId === 'string' ? d.courseId : null,
        topicId: typeof d.topicId === 'string' ? d.topicId : null,
        learningPathId: typeof d.learningPathId === 'string' ? d.learningPathId : null,
        sourceType: 'appointment',
        sourceId: safeString(d.id),
        sourceKey: typeof d.sourceKey === 'string' ? d.sourceKey : event.sourceKey,
        seriesId: typeof d.seriesId === 'string' ? d.seriesId : event.seriesId,
        timeZone: typeof d.timeZone === 'string' ? d.timeZone : event.timeZone,
      } as ScheduleEvent;
    } catch (error) {
      // Provide richer debug output when requests fail
      try {
        const e = error as unknown as Record<string, unknown>;
        console.error('Error creating event:', serializeError(e), {
          details: e?.details,
          rawResponse: e?.rawResponse,
        });
      } catch {
        console.error('Error creating event (secondary):', String(error));
      }
      throw error;
    }
  },

  async updateEvent(id: string, event: Partial<Omit<ScheduleEvent, 'id'>>): Promise<ScheduleEvent> {
    try {
      const payload = { ...event } as { [k: string]: unknown };
      delete payload.id;
      delete payload.recurrenceInstance;
      if (event.date) payload.date = (event.date as Date).toISOString();
      if (event.endDate) payload.endDate = (event.endDate as Date).toISOString();
      if (event.recurrencePattern) {
        payload.recurrencePattern = {
          ...event.recurrencePattern,
          endDate: event.recurrencePattern.endDate
            ? event.recurrencePattern.endDate.toISOString()
            : undefined,
        };
      }

      const response = await apiService.patch(`/events/${id}`, payload);
      const raw = response as unknown;
      const data =
        raw && typeof raw === 'object' && 'data' in (raw as object)
          ? ((raw as { data?: unknown }).data ?? raw)
          : raw;

      const d = data as { [k: string]: unknown };
      return {
        id: safeString(d.id),
        title: safeString(d.title, event.title ?? ''),
        description: safeString(d.description, event.description ?? ''),
        date: parseDate(d.date) ?? (event.date as Date),
        endDate: parseDate(d.endDate) ?? (event.endDate as Date),
        type: safeString(d.type, event.type ?? 'study'),
        location: safeString(d.location, event.location ?? ''),
        instructor: typeof d.instructor === 'string' ? d.instructor : (event.instructor ?? null),
        completed: d.completed === undefined ? event.completed : Boolean(d.completed),
        allDay: d.allDay === undefined ? event.allDay : Boolean(d.allDay),
        priority: typeof d.priority === 'number' ? d.priority : event.priority,
        status: safeString(d.status, event.status ?? 'pending'),
        category: safeString(d.category, event.category ?? 'academic'),
        color: typeof d.color === 'string' ? d.color : event.color,
        courseId: typeof d.courseId === 'string' ? d.courseId : (event.courseId ?? null),
        unitId: typeof d.unitId === 'string' ? d.unitId : (event.unitId ?? null),
        topicId: typeof d.topicId === 'string' ? d.topicId : (event.topicId ?? null),
        learningPathId:
          typeof d.learningPathId === 'string' ? d.learningPathId : (event.learningPathId ?? null),
        sourceKey: typeof d.sourceKey === 'string' ? d.sourceKey : event.sourceKey,
        seriesId: typeof d.seriesId === 'string' ? d.seriesId : event.seriesId,
        timeZone: typeof d.timeZone === 'string' ? d.timeZone : event.timeZone,
        goalId: typeof d.goalId === 'string' ? d.goalId : event.goalId,
        studySessionId:
          typeof d.studySessionId === 'string' ? d.studySessionId : event.studySessionId,
        metadata:
          d.metadata && typeof d.metadata === 'object'
            ? (d.metadata as Record<string, unknown>)
            : event.metadata,
      } as ScheduleEvent;
    } catch (error) {
      console.error('Error updating event:', error);
      throw error;
    }
  },

  async deleteEvent(id: string): Promise<void> {
    try {
      await apiService.delete(`/events/${id}`);
    } catch (error) {
      console.error('Error deleting event:', error);
      throw error;
    }
  },
};

export default scheduleService;
