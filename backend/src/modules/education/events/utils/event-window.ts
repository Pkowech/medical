export interface EventWindow {
  date: Date;
  endDate: Date;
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
  return events.find(event => event.date < endDate && event.endDate > startDate);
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
