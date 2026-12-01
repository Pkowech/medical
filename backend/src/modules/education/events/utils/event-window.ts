export interface EventWindow {
  date: Date;
  endDate: Date;
  isRecurring?: boolean;
  recurrencePattern?: unknown;
  metadata?: unknown;
}

export function isValidEventWindow(startDate: Date, endDate: Date): boolean {
  return (
    Number.isFinite(startDate.getTime()) &&
    Number.isFinite(endDate.getTime()) &&
    endDate > startDate
  );
}

export function findOverlappingEvent<T extends EventWindow>(
  events: T[],
  startDate: Date,
  endDate: Date,
): T | undefined {
  return events.find(event => {
    if (!event.isRecurring) {
      return event.date < endDate && event.endDate > startDate;
    }
    if (!event.recurrencePattern) return false;

    const pattern = event.recurrencePattern as {
      frequency?: unknown;
      endDate?: unknown;
      daysOfWeek?: unknown;
    };
    const frequency = pattern.frequency;
    if (!['daily', 'weekly', 'monthly', 'yearly'].includes(String(frequency))) {
      return false;
    }

    const duration = event.endDate.getTime() - event.date.getTime();
    const recurrenceEnd =
      pattern.endDate instanceof Date
        ? pattern.endDate
        : typeof pattern.endDate === 'string'
          ? new Date(pattern.endDate)
          : undefined;
    if (recurrenceEnd && !Number.isFinite(recurrenceEnd.getTime())) return false;

    const metadata =
      event.metadata && typeof event.metadata === 'object' && !Array.isArray(event.metadata)
        ? event.metadata as Record<string, unknown>
        : {};
    const cancelled = new Set(
      Array.isArray(metadata.cancelledOccurrences)
        ? metadata.cancelledOccurrences.filter((value): value is string => typeof value === 'string')
        : [],
    );
    const overrides =
      metadata.occurrenceOverrides && typeof metadata.occurrenceOverrides === 'object'
        ? metadata.occurrenceOverrides as Record<string, { cancelled?: unknown }>
        : {};

    const cursor = new Date(event.date);
    const searchFrom = new Date(startDate.getTime() - duration);
    if (cursor < searchFrom) {
      const elapsed = searchFrom.getTime() - cursor.getTime();
      if (frequency === 'daily') {
        cursor.setDate(cursor.getDate() + Math.floor(elapsed / 86_400_000));
      } else if (frequency === 'weekly') {
        cursor.setDate(cursor.getDate() + Math.floor(elapsed / 604_800_000) * 7);
      } else if (frequency === 'monthly') {
        const months =
          (searchFrom.getFullYear() - cursor.getFullYear()) * 12 +
          searchFrom.getMonth() - cursor.getMonth();
        advanceMonth(cursor, Math.max(0, months), event.date.getDate());
      } else {
        advanceYear(
          cursor,
          Math.max(0, searchFrom.getFullYear() - cursor.getFullYear()),
          event.date.getMonth(),
          event.date.getDate(),
        );
      }
    }

    const configuredDays =
      Array.isArray(pattern.daysOfWeek) && pattern.daysOfWeek.length > 0
        ? pattern.daysOfWeek.filter(
            (day): day is number =>
              Number.isInteger(day) && Number(day) >= 0 && Number(day) <= 6,
          )
        : [event.date.getDay()];
    const days = configuredDays.length > 0 ? configuredDays : [event.date.getDay()];
    const anchorMonth = event.date.getMonth();
    const anchorDay = event.date.getDate();
    if (frequency === 'weekly' && cursor.getTime() !== event.date.getTime()) {
      const nextDay = days
        .map(day => (day - cursor.getDay() + 7) % 7)
        .sort((left, right) => left - right)[0];
      cursor.setDate(cursor.getDate() + nextDay);
    }
    while (
      cursor < endDate &&
      (!recurrenceEnd || cursor <= recurrenceEnd)
    ) {
      const occurrenceKey = cursor.toISOString();
      if (!cancelled.has(occurrenceKey) && !overrides[occurrenceKey]?.cancelled) {
        const occurrenceEnd = new Date(cursor.getTime() + duration);
        if (cursor < endDate && occurrenceEnd > startDate) return true;
      }

      if (frequency === 'daily') {
        cursor.setDate(cursor.getDate() + 1);
      } else if (frequency === 'weekly') {
        const nextDay = days
          .map(day => (day - cursor.getDay() + 7) % 7 || 7)
          .sort((left, right) => left - right)[0];
        cursor.setDate(cursor.getDate() + nextDay);
      } else if (frequency === 'monthly') {
        advanceMonth(cursor, 1, anchorDay);
      } else {
        advanceYear(cursor, 1, anchorMonth, anchorDay);
      }
    }

    return false;
  });
}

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

export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export function validateRecurrencePattern(
  isRecurring: boolean,
  recurrencePattern: unknown,
  startDate: Date,
): void {
  if (!isRecurring) return;
  if (!recurrencePattern || typeof recurrencePattern !== 'object' || Array.isArray(recurrencePattern)) {
    throw new Error('A recurrence pattern is required for recurring events.');
  }

  const pattern = recurrencePattern as Record<string, unknown>;
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(String(pattern.frequency))) {
    throw new Error('Recurrence frequency must be daily, weekly, monthly, or yearly.');
  }

  if (pattern.endDate !== undefined && pattern.endDate !== null) {
    const endDate =
      pattern.endDate instanceof Date
        ? pattern.endDate
        : typeof pattern.endDate === 'string'
          ? new Date(pattern.endDate)
          : null;
    if (!endDate || !Number.isFinite(endDate.getTime())) {
      throw new Error('Recurrence end date must be a valid date.');
    }
    if (endDate < startDate) {
      throw new Error('Recurrence end date must not be before the event start.');
    }
  }

  if (pattern.daysOfWeek !== undefined) {
    if (
      !Array.isArray(pattern.daysOfWeek) ||
      pattern.daysOfWeek.length === 0 ||
      pattern.daysOfWeek.some(
        day => !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6,
      ) ||
      new Set(pattern.daysOfWeek).size !== pattern.daysOfWeek.length
    ) {
      throw new Error('Recurrence daysOfWeek must contain unique integers from 0 to 6.');
    }
  }
}
