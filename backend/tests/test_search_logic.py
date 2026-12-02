from ts_runtime import run_typescript


def test_search_enforces_pagination_visibility_and_personal_context():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { SearchService } = require('./src/infrastructure/search/services/search.service.ts');

const statements = [];
const parameters = [];
const transaction = {
  $executeRawUnsafe: async (sql, ...values) => {
    statements.push(sql);
    parameters.push(values);
  },
  $queryRawUnsafe: async (sql, ...values) => {
    statements.push(sql);
    parameters.push(values);
    if (sql.includes('SELECT entity_id')) {
      return [{
        id: 'quiz-1',
        type: 'quiz',
        title: 'Topic practice',
        description: null,
        metadata: { courseId: 'course-1', unitId: 'unit-1', topicId: 'topic-1' },
        snippet: 'practice',
        total_count: 1,
        fts_relevance: 0.8,
        trgm_relevance: 0.1,
      }];
    }
    return [{ type: 'quiz', count: 1 }];
  },
};

const service = Object.create(SearchService.prototype);
service.prisma = {
  $transaction: async (callback, options) => {
    assert.equal(options.maxWait, 1000);
    assert.equal(options.timeout, 6000);
    return callback(transaction);
  },
};
service.synonymService = {
  expandQuery: async query => ({ expandedQuery: query, matches: [] }),
};
service.aiAnalytics = { trackEvent: async () => undefined };
service.logger = { debug: () => undefined, error: () => undefined, warn: () => undefined };

(async () => {
  const response = await service.search({
    query: 'heart attack',
    page: 1,
    limit: 20,
    type: 'all',
    contextType: 'topic',
    courseContextId: 'topic-1',
  }, 'learner-1');

  assert.equal(response.total, 1);
  assert.equal(response.results[0].metadata.topicId, 'topic-1');
  assert.match(statements[0], /SET LOCAL statement_timeout = '5000ms'/);
  assert.match(statements[1], /metadata->>'topicId' = \$3/);
  assert.match(statements[1], /entity_type IN \('course', 'unit', 'topic', 'material', 'quiz'\)/);
  assert.match(statements[1], /u\.is_published = TRUE/);
  assert.match(statements[1], /t\.status = 'published'/);
  assert.match(statements[1], /m\.status = 'published'/);
  assert.match(statements[1], /q\.is_published = TRUE/);
  assert.match(statements[1], /ep\.status = 'published'/);
  assert.match(statements[1], /LIMIT \$5 OFFSET \$6/);
  assert.deepEqual(parameters[1].slice(0, 4), [
    'heart attack',
    'heart attack',
    'topic-1',
    'learner-1',
  ]);
  assert.match(statements[2], /metadata->>'topicId' = \$3/);
  await assert.rejects(
    service.search({ query: 'heart', page: 1001, limit: 20 }, 'learner-1'),
    error => error.getStatus() === 400,
  );
  await assert.rejects(
    service.search({ query: 'heart', page: 1, limit: 20, type: 'user' }, 'learner-1'),
    error => error.getStatus() === 400,
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_search_sync_retries_and_deletes_unpublished_and_stale_entries():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const {
  GlobalSearchSyncService,
} = require('./src/infrastructure/search/services/global-search-sync.service.ts');

const deleted = [];
let courseFetchCount = 0;
const service = Object.create(GlobalSearchSyncService.prototype);
service.logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
service.delay = async () => undefined;
service.prisma = {
  course: {
    findUnique: async () => {
      courseFetchCount += 1;
      if (courseFetchCount < 3) throw new Error('temporary database failure');
      return { id: 'course-1', name: 'Course', title: null, description: null, tags: [], status: 'published', updatedAt: new Date('2026-01-01T00:00:00Z') };
    },
    findMany: async () => [],
  },
  unit: { findMany: async () => [] },
  topic: { findMany: async () => [] },
  material: { findMany: async () => [] },
  quiz: { findMany: async () => [] },
  globalSearchIndex: {
    findUnique: async () => null,
    findMany: async ({ where }) => where.entityType === 'unit'
      ? [{ id: 'unit_deleted', entityId: 'deleted-unit' }]
      : [],
    upsert: async () => undefined,
    deleteMany: async args => { deleted.push(args.where); return { count: 1 }; },
  },
  $executeRawUnsafe: async () => 1,
};

(async () => {
  await service.syncEntity('course', 'course-1');
  assert.equal(courseFetchCount, 3);

  service.prisma.course.findUnique = async () => ({
    id: 'draft-course',
    name: 'Draft',
    title: null,
    description: null,
    tags: [],
    status: 'draft',
    updatedAt: new Date(),
  });
  await service.syncEntity('course', 'draft-course');
  assert.ok(deleted.some(where => where.id === 'course_draft-course'));

  await service.syncAll();
  assert.ok(deleted.some(where => where.id && where.id.in?.includes('unit_deleted')));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_partial_sync_failure_does_not_prune_stale_entries():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const {
  GlobalSearchSyncService,
} = require('./src/infrastructure/search/services/global-search-sync.service.ts');

const deletions = [];
const service = Object.create(GlobalSearchSyncService.prototype);
service.logger = { log: () => undefined, warn: () => undefined, error: () => undefined };
service.delay = async () => undefined;
service.prisma = {
  course: {
    findMany: async () => [{ id: 'unavailable-course' }],
    findUnique: async () => { throw new Error('database unavailable'); },
  },
  unit: { findMany: async () => [] },
  topic: { findMany: async () => [] },
  material: { findMany: async () => [] },
  quiz: { findMany: async () => [] },
  globalSearchIndex: {
    deleteMany: async args => { deletions.push(args.where); return { count: 1 }; },
    findMany: async () => [],
  },
};

(async () => {
  await assert.rejects(service.syncAll(), /reconciliation incomplete/);
  assert.equal(deletions.some(where => where.id?.in), false);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
