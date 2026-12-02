import json
from pathlib import Path

from ts_runtime import run_typescript


FIXTURE_PATH = (
    Path(__file__).resolve().parents[2]
    / "shared_fixtures"
    / "course-progress-history.json"
)


def test_database_course_progress_matches_shared_cross_service_history():
    fixture = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    run_typescript(
        f"""
const assert = require('node:assert/strict');
const {{ ProgressService }} =
  require('./src/modules/education/courses/services/progress.service.ts');
const fixture = {json.dumps(fixture)};
const service = Object.create(ProgressService.prototype);
const unitQueries = [];
const materialQueries = [];
service.prisma = {{
  unit: {{
    findMany: async query => {{
      unitQueries.push(query);
      return [...fixture.units, {{
        id: 'unit-unpublished',
        isPublished: false,
        topics: [{{ id: 'unpublished-unit-topic', status: 'published', isMandatory: true }}],
      }}]
        .filter(unit => unit.isPublished !== false)
        .map(unit => ({{
        id: unit.id,
        isPublished: true,
        topics: unit.topics.filter(topic => topic.status === 'published'),
      }}));
    }},
  }},
  progress: {{
    findMany: async query => {{
      if (query.where.materialId?.in) return [];
      if (query.where.topicId?.not === null) return fixture.topicProgress;
      return fixture.unitProgress;
    }},
  }},
  material: {{
    findMany: async query => {{
      materialQueries.push(query);
      return query.where.status === 'published'
        ? []
        : [{{ id: 'archived-material', unitId: 'unit-empty-partial' }}];
    }},
  }},
}};
service.logger = {{ warn: () => {{}} }};

(async () => {{
  const result = await service.calculateCourseProgressFromDatabase(
    fixture.userId,
    fixture.courseId,
  );
  assert.deepEqual(unitQueries[0].where, {{
    courseId: fixture.courseId,
    isPublished: true,
  }});
  assert.deepEqual(unitQueries[0].select.topics.where, {{ status: 'published' }});
  assert.equal(materialQueries[0].where.status, 'published');
  assert.deepEqual(
    {{
      percentage: result.percentage,
      completedUnits: result.completedUnits,
      totalUnits: result.totalUnits,
      completedTopics: result.completedTopics,
      totalTopics: result.totalTopics,
    }},
    {{
      percentage: fixture.expected.percentage,
      completedUnits: fixture.expected.completedUnits,
      totalUnits: fixture.expected.totalUnits,
      completedTopics: 3,
      totalTopics: 4,
    }},
  );

  service.courseAnalyticsService = {{
    calculateCourseProgress: async () => ({{
      progressPercentage: 0,
      completedUnits: 0,
      totalUnits: fixture.units.length,
    }}),
  }};
  const liveProgress = await service.calculateCourseProgress(
    fixture.userId,
    fixture.courseId,
  );
  assert.equal(liveProgress.percentage, fixture.expected.percentage);

  const enrollments = [0, 1, 100].map(percentage => ({{
    userId: fixture.userId,
    courseId: `course-${{percentage}}`,
    enrolledAt: new Date(),
    course: {{
      id: `course-${{percentage}}`,
      title: 'Course',
      name: 'Course',
      status: 'published',
    }},
    percentage,
  }}));
  service.prisma.courseEnrollment = {{
    findMany: async () => enrollments,
  }};
  service.calculateCourseProgressBatchFromDatabase = async (_userId, courseIds) =>
    new Map(courseIds.map(courseId => [courseId, {{
      percentage: Number(courseId.split('-').at(-1)),
      completedUnits: 0,
      totalUnits: 1,
      completedTopics: 0,
      totalTopics: 1,
    }}]));
  service.redisService = {{ get: async () => null, set: async () => undefined }};
  service.calculateCourseProgress = async (_userId, courseId) => ({{
    percentage: Number(courseId.split('-').at(-1)),
    completedUnits: 0,
    totalUnits: 1,
  }});
  const statusResults = await service.getCourseProgress(fixture.userId);
  assert.deepEqual(
    statusResults.map(course => course.status),
    ['notStarted', 'inProgress', 'completed'],
  );
}})().catch(error => {{
  console.error(error);
  process.exitCode = 1;
}});
"""
    )
