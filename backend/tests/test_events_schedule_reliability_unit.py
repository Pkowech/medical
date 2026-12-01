from ts_runtime import run_typescript


def test_recurring_event_overlap_uses_occurrences_and_occurrence_cancellations():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { findOverlappingEvent } =
  require('./src/modules/education/events/utils/event-window.ts');

const series = {
  date: new Date('2026-01-05T10:00:00.000Z'),
  endDate: new Date('2026-01-05T11:00:00.000Z'),
  isRecurring: true,
  recurrencePattern: {
    frequency: 'weekly',
    daysOfWeek: [1],
    endDate: '2026-01-31T23:59:59.999Z',
  },
};
const secondOccurrence = {
  start: new Date('2026-01-12T10:15:00.000Z'),
  end: new Date('2026-01-12T10:45:00.000Z'),
};

assert.equal(
  findOverlappingEvent([series], secondOccurrence.start, secondOccurrence.end),
  series,
);
assert.equal(
  findOverlappingEvent([series], new Date('2026-01-12T11:00:00.000Z'),
    new Date('2026-01-12T12:00:00.000Z')),
  undefined,
);

const cancelledSeries = {
  ...series,
  metadata: {
    occurrenceOverrides: {
      '2026-01-12T10:00:00.000Z': { cancelled: true },
    },
  },
};
assert.equal(
  findOverlappingEvent([cancelledSeries], secondOccurrence.start, secondOccurrence.end),
  undefined,
);
"""
    )


def test_event_range_fetch_includes_recurring_series_started_before_range():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { EventsService } =
  require('./src/modules/education/events/services/events.service.ts');

const service = Object.create(EventsService.prototype);
const recurringEvent = {
  id: 'series-1',
  userId: 'user-1',
  title: 'Weekly study',
  date: new Date('2026-01-05T10:00:00.000Z'),
  endDate: new Date('2026-01-05T11:00:00.000Z'),
  isRecurring: true,
  recurrencePattern: { frequency: 'weekly', daysOfWeek: [1] },
  metadata: null,
};
let query;
service.prisma = {
  scheduleEvent: {
    findMany: async args => {
      query = args;
      return [recurringEvent];
    },
  },
};

(async () => {
  const result = await service.findAll(
    'user-1',
    new Date('2026-02-01T00:00:00.000Z'),
    new Date('2026-03-01T00:00:00.000Z'),
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].id, 'series-1');
  assert.ok(query.where.AND[1].OR.some(clause => clause.isRecurring === true));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_event_create_preserves_source_key_series_and_timezone():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { EventsService } =
  require('./src/modules/education/events/services/events.service.ts');

const service = Object.create(EventsService.prototype);
service.logger = { log: () => undefined };
let saved;
service.prisma = {
  scheduleEvent: {
    findUnique: async () => null,
    findMany: async () => [],
    create: async ({ data }) => {
      saved = data;
      return data;
    },
  },
};

(async () => {
  await service.create('user-1', {
    title: 'Generated study',
    date: '2026-03-01T10:00:00.000Z',
    endDate: '2026-03-01T11:00:00.000Z',
    sourceKey: '  planner:user-1:session-1  ',
    seriesId: '  planner-series-1  ',
    timeZone: 'Europe/Athens',
    isRecurring: true,
    recurrencePattern: { frequency: 'daily' },
  });
  assert.equal(saved.sourceKey, 'planner:user-1:session-1');
  assert.equal(saved.seriesId, 'planner-series-1');
  assert.equal(saved.timeZone, 'Europe/Athens');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_concurrent_source_key_retries_return_the_existing_event():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { EventsService } =
  require('./src/modules/education/events/services/events.service.ts');

const service = Object.create(EventsService.prototype);
service.logger = { log: () => undefined };
const existing = { id: 'existing-event', userId: 'user-1' };
let lookups = 0;
service.prisma = {
  scheduleEvent: {
    findUnique: async () => ++lookups === 1 ? null : existing,
    findMany: async () => [],
    create: async () => {
      throw Object.assign(new Error('duplicate key'), { code: 'P2002' });
    },
  },
};

(async () => {
  const result = await service.create('user-1', {
    title: 'Retry',
    date: '2026-03-01T10:00:00.000Z',
    endDate: '2026-03-01T11:00:00.000Z',
    sourceKey: 'planner:user-1:retry',
  });
  assert.equal(result, existing);
  assert.equal(lookups, 2);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
