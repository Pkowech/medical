from ts_runtime import run_typescript


def test_schedule_events_reject_missing_or_inconsistent_related_resources():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const {
  BadRequestException,
  NotFoundException,
} = require('@nestjs/common');
const { EventsService } =
  require('./src/modules/education/events/services/events.service.ts');

const service = Object.create(EventsService.prototype);
service.logger = { log: () => undefined };
let eventWriteAttempted = false;
service.prisma = {
  learningGoal: {
    findFirst: async ({ where }) => {
      assert.deepEqual(where, { id: 'foreign-goal', userId: 'user-1' });
      return null;
    },
  },
  course: {
    findUnique: async () => ({ id: 'course-1' }),
  },
  unit: {
    findUnique: async () => ({ id: 'unit-1', courseId: 'course-1' }),
  },
  topic: {
    findUnique: async () => ({
      id: 'topic-1',
      unitId: 'unit-2',
      unit: { courseId: 'course-1' },
    }),
  },
  scheduleEvent: {
    findMany: async () => [],
    create: async () => {
      eventWriteAttempted = true;
      return {};
    },
  },
};

(async () => {
  const validWindow = {
    title: 'Study',
    date: '2026-01-01T10:00:00.000Z',
    endDate: '2026-01-01T11:00:00.000Z',
  };
  await assert.rejects(
    service.create('user-1', { ...validWindow, goalId: 'foreign-goal' }),
    error => error instanceof NotFoundException,
  );
  await assert.rejects(
    service.create('user-1', {
      ...validWindow,
      courseId: 'course-1',
      unitId: 'unit-1',
      topicId: 'topic-1',
    }),
    error => error instanceof BadRequestException,
  );
  assert.equal(eventWriteAttempted, false);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
