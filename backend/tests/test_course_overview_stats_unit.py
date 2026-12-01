from ts_runtime import run_typescript


def test_course_overview_uses_active_enrollments_and_valid_study_sessions():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { CoursesService } =
  require('./src/modules/education/courses/services/courses.service.ts');

let enrollmentQuery;
let studySessionQuery;
let scoreQuery;
let activityQuery;
const service = Object.create(CoursesService.prototype);
service.prisma = {
  courseEnrollment: {
    findMany: async query => {
      enrollmentQuery = query;
      return [
        { status: 'active' },
        { status: 'completed' },
      ];
    },
  },
  studySession: {
    aggregate: async query => {
      studySessionQuery = query;
      return { _sum: { duration: 95 } };
    },
  },
  quizAttempt: {
    aggregate: async query => {
      scoreQuery = query;
      return { _avg: { percentage: 82.46 } };
    },
  },
  userActivity: {
    findMany: async query => {
      activityQuery = query;
      const current = new Date();
      const todayUtc = Date.UTC(
        current.getUTCFullYear(),
        current.getUTCMonth(),
        current.getUTCDate(),
        12,
      );
      return [
        { createdAt: new Date(todayUtc) },
        { createdAt: new Date(todayUtc - 24 * 60 * 60 * 1000) },
      ];
    },
  },
};
service.logger = { log: () => {}, error: () => {} };

(async () => {
  const stats = await service.getUserCourseStats('student-1');
  assert.deepEqual(enrollmentQuery.where.status.in, ['active', 'completed']);
  assert.deepEqual(studySessionQuery.where, {
    userId: 'student-1',
    isValid: true,
    endTime: { not: null },
    duration: { not: null },
  });
  assert.deepEqual(scoreQuery.where, {
    userId: 'student-1',
    completedAt: { not: null },
  });
  assert.deepEqual(activityQuery.where.userId, 'student-1');
  assert.equal(stats.totalEnrolled, 2);
  assert.equal(stats.inProgress, 1);
  assert.equal(stats.completed, 1);
  assert.equal(stats.hoursSpent, 1.6);
  assert.equal(stats.avgScore, 82.5);
  assert.equal(stats.streak, 2);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
