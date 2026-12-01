import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findLearningPathForUnit,
  findRelatedLearningGoal,
  getMissedStudySessions,
  getWeakTopics,
} from './adaptiveReplanning';
import type { LearningGoal } from '@/shared/types/learningGoalsInterface';
import type { LearningPathProgress } from '@/shared/types/learningInterface';
import type { ScheduleEvent } from '@/shared/types/studyInterface';

const now = new Date('2026-12-02T12:00:00.000Z');

test('missed-session proposals include only ended, incomplete study sessions for this unit', () => {
  const events = [
    { id: 'missed', type: 'study', date: new Date('2026-12-01T10:00:00.000Z'), endDate: new Date('2026-12-01T10:45:00.000Z'), unitId: 'unit-1' },
    { id: 'completed', type: 'study', date: new Date('2026-12-01T09:00:00.000Z'), endDate: new Date('2026-12-01T09:45:00.000Z'), unitId: 'unit-1', completed: true },
    { id: 'cancelled', type: 'study', date: new Date('2026-12-01T08:00:00.000Z'), endDate: new Date('2026-12-01T08:45:00.000Z'), unitId: 'unit-1', status: 'cancelled' },
    { id: 'in-progress', type: 'study', date: new Date('2026-12-02T11:00:00.000Z'), endDate: new Date('2026-12-02T12:30:00.000Z'), unitId: 'unit-1' },
    { id: 'future', type: 'study', date: new Date('2026-12-03T10:00:00.000Z'), endDate: new Date('2026-12-03T10:45:00.000Z'), topicId: 'topic-1' },
    { id: 'deadline', type: 'deadline', date: new Date('2026-12-01T07:00:00.000Z'), endDate: new Date('2026-12-01T07:45:00.000Z'), unitId: 'unit-1' },
    { id: 'other-unit', type: 'study', date: new Date('2026-12-01T07:00:00.000Z'), endDate: new Date('2026-12-01T07:45:00.000Z'), unitId: 'unit-2' },
  ] as ScheduleEvent[];

  assert.deepEqual(
    getMissedStudySessions(events, 'unit-1', new Set(['topic-1']), now).map(({ id }) => id),
    ['missed'],
  );
});

test('weak topics require failed mastery attempts and preserve attempt counts', () => {
  assert.deepEqual(
    getWeakTopics([
      { title: 'Cardiology', lessons: [{ id: 'topic-1', title: 'ECG', failedAttempts: 2 }] },
      { title: 'Renal', lessons: [{ id: 'topic-2', title: 'AKI', failedAttempts: 0 }] },
    ]),
    [{ id: 'topic-1', title: 'ECG', failedAttempts: 2 }],
  );
});

test('unit-linked path and active goal are selected for replanning', () => {
  const path = {
    id: 'path-active',
    status: 'inProgress',
    learningPath: {
      id: 'path-active',
      phases: [{ modules: [{ type: 'unit', unitId: 'unit-1' }] }],
    },
  } as LearningPathProgress;
  const completedPath = {
    ...path,
    id: 'path-completed',
    status: 'completed',
    learningPath: { ...path.learningPath, id: 'path-completed' },
  } as LearningPathProgress;
  const goals = [
    { id: 'goal-old', status: 'completed', learningPathId: 'path-active' },
    { id: 'goal-active', status: 'active', learningPathId: 'path-active', courseId: 'course-1' },
  ] as LearningGoal[];

  assert.equal(findLearningPathForUnit([completedPath, path], 'unit-1'), path);
  assert.equal(findRelatedLearningGoal(goals, 'course-1', 'path-active')?.id, 'goal-active');
});
