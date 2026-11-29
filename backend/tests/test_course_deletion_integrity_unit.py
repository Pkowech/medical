from ts_runtime import run_typescript


def test_published_courses_and_question_linked_courses_cannot_be_hard_deleted():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { BadRequestException } = require('@nestjs/common');
const { CoursesService } =
  require('./src/modules/education/courses/services/courses.service.ts');

function makeService(status, questionTopicCount) {
  let deleted = false;
  const service = Object.create(CoursesService.prototype);
  service.logger = {
    warn: () => undefined,
    error: () => undefined,
    log: () => undefined,
  };
  service.canManageCourse = async () => true;
  service.prisma = {
    course: {
      findUnique: async () => ({
        id: 'course-1',
        status,
        createdById: 'owner-1',
      }),
      delete: async () => { deleted = true; },
    },
    learningPathModule: { findMany: async () => [] },
    courseEnrollment: { count: async () => 0 },
    progress: { count: async () => 0 },
    curriculumCourse: { count: async () => 0 },
    question: { count: async () => 0 },
    questionTopic: { count: async () => questionTopicCount },
  };
  return {
    service,
    wasDeleted: () => deleted,
  };
}

(async () => {
  const published = makeService('published', 0);
  await assert.rejects(
    published.service.remove('course-1', 'user-1'),
    error => error instanceof BadRequestException,
  );
  assert.equal(published.wasDeleted(), false);

  const questionLinked = makeService('archived', 1);
  await assert.rejects(
    questionLinked.service.remove('course-1', 'user-1'),
    error => error instanceof BadRequestException,
  );
  assert.equal(questionLinked.wasDeleted(), false);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
