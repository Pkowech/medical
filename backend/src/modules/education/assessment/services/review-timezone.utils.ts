import { BadRequestException } from '@nestjs/common';

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

export function localDateKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const year = part('year');
  const month = part('month');
  const day = part('day');
  if (!year || !month || !day) {
    throw new BadRequestException('Could not determine the local review date');
  }
  return `${year}-${month}-${day}`;
}

export function dueAtLocalTime(
  reviewedAt: Date,
  intervalDays: number,
  timeZone: string,
): Date {
  const localParts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(reviewedAt);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(localParts.find((part) => part.type === type)?.value);
  const targetDate = new Date(
    Date.UTC(value('year'), value('month') - 1, value('day') + intervalDays, 9),
  );
  const targetUtcParts = {
    year: targetDate.getUTCFullYear(),
    month: targetDate.getUTCMonth() + 1,
    day: targetDate.getUTCDate(),
    hour: 9,
  };
  const desiredLocalAsUtc = Date.UTC(
    targetUtcParts.year,
    targetUtcParts.month - 1,
    targetUtcParts.day,
    targetUtcParts.hour,
  );
  let candidate = desiredLocalAsUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const observedParts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(candidate));
    const observed = (type: Intl.DateTimeFormatPartTypes) =>
      Number(observedParts.find((part) => part.type === type)?.value);
    const observedAsUtc = Date.UTC(
      observed('year'),
      observed('month') - 1,
      observed('day'),
      observed('hour'),
      observed('minute'),
      observed('second'),
    );
    const correction = desiredLocalAsUtc - observedAsUtc;
    candidate += correction;
    if (correction === 0) break;
  }
  return new Date(candidate);
}
