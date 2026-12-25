from ts_runtime import run_typescript


def test_learning_progress_route_requires_content_and_retry_contract():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningController } =
  require('./src/modules/education/courses/controllers/learning.controller.ts');

const controller = Object.create(LearningController.prototype);
let forwarded;
controller.learningService = {
  updateProgress: async (userId, data) => {
    forwarded = { userId, data };
    return { success: true };
  },
};
const request = { user: { id: 'user-1' } };
const courseOnlyUpdate = {
  courseId: 'course-1',
  progress: 10,
  timeSpent: 0,
};
const contentUpdate = {
  ...courseOnlyUpdate,
  topicId: 'topic-1',
};

(async () => {
  await assert.rejects(
    controller.updateProgress(
      courseOnlyUpdate,
      request,
      '1760000000000',
      'retry-1',
      '0',
    ),
    /Course progress is derived/,
  );
  await assert.rejects(
    controller.updateProgress(contentUpdate, request, '1760000000000'),
    /X-Idempotency-Key is required/,
  );
  await controller.updateProgress(
    contentUpdate,
    request,
    '1760000000000',
    'retry-1',
    '0',
  );
  assert.equal(forwarded.userId, 'user-1');
  assert.equal(forwarded.data.topicId, 'topic-1');
  assert.equal(forwarded.data.idempotencyKey, 'retry-1');
  assert.equal(forwarded.data.expectedRevision, 0);
  assert.equal(forwarded.data.clientTimestamp, 1760000000000);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_topic_quiz_reviews_seed_attempted_questions_once():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { QuizReviewIngestionService } =
  require('./src/modules/education/assessment/services/quiz-review-ingestion.service.ts');
const questions = new Map([
  ['question-1', {
    id: 'question-1',
    text: 'Question one?',
    explanation: 'Answer one',
    difficulty: 'medium',
    tags: [],
    options: [{ isCorrect: true, text: 'Option one' }],
  }],
  ['question-2', {
    id: 'question-2',
    text: 'Question two?',
    explanation: 'Answer two',
    difficulty: 'medium',
    tags: [],
    options: [{ isCorrect: true, text: 'Option two' }],
  }],
]);
const cards = new Map();
const progress = new Map();
const results = new Set();
const qualities = [];
const tx = {
  question: {
    findFirst: async ({ where }) => questions.get(where.id) ?? null,
  },
  flashcard: {
    upsert: async ({ where, create }) => {
      if (!cards.has(where.questionId)) {
        cards.set(where.questionId, {
          id: `card-${where.questionId}`,
          ...create,
        });
      }
      return cards.get(where.questionId);
    },
  },
  flashcardResult: {
    createMany: async ({ data, skipDuplicates }) => {
      assert.equal(skipDuplicates, true);
      let count = 0;
      for (const result of data) {
        if (results.has(result.sourceKey)) continue;
        results.add(result.sourceKey);
        count += 1;
      }
      return { count };
    },
  },
  userFlashcardProgress: {
    upsert: async ({ where, create }) => {
      const key = `${where.userId_flashcardId.userId}:${where.userId_flashcardId.flashcardId}`;
      if (!progress.has(key)) {
        progress.set(key, { id: `progress-${key}`, ...create });
      }
      return progress.get(key);
    },
    update: async ({ where, data }) => {
      const row = [...progress.values()].find(item => item.id === where.id);
      Object.assign(row, data);
      return row;
    },
  },
};
const service = Object.create(QuizReviewIngestionService.prototype);
service.prisma = { $transaction: async callback => callback(tx) };
service.redisService = { del: async () => {} };
service.sm2Algorithm = {
  reviewCard: (_card, quality) => {
    qualities.push(quality);
    return {
      updated: {
        easeFactor: 2.5,
        interval: quality >= 3 ? 1 : 0,
        repetitions: quality >= 3 ? 1 : 0,
        correctStreak: quality >= 3 ? 1 : 0,
        nextReviewDate: new Date(),
      },
    };
  },
};

(async () => {
  const answers = [
    { questionId: 'question-1', isCorrect: true },
    { questionId: 'question-2', isCorrect: false },
  ];
  assert.equal(
    await service.recordTopicQuizReviews('user-1', 'topic-1', answers, 'attempt-1'),
    2,
  );
  assert.equal(cards.size, 2);
  assert.equal(progress.size, 2);
  assert.deepEqual(qualities, [4, 2]);

  assert.equal(
    await service.recordTopicQuizReviews('user-1', 'topic-1', answers, 'attempt-1'),
    0,
  );
  assert.equal(qualities.length, 2);
  assert.equal(results.size, 2);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_unit_flashcard_scope_includes_questions_linked_through_topics():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { FlashcardSchedulingService } =
  require('./src/modules/education/assessment/services/flashcard-scheduling.service.ts');
const service = Object.create(FlashcardSchedulingService.prototype);
let capturedWhere;
let capturedQuery;
service.prisma = {
  userFlashcardProgress: {
    findMany: async query => {
      capturedQuery = query;
      const { where } = query;
      capturedWhere = where;
      return [];
    },
  },
};

(async () => {
  await service.getDueCards('user-1', {
    courseId: 'course-1',
    unitId: 'unit-1',
    topicId: 'topic-1',
  });
  assert.equal(capturedQuery.take, 51);
  assert.deepEqual(capturedQuery.orderBy, [
    { nextReview: 'asc' },
    { id: 'asc' },
  ]);
  const scope = capturedWhere.flashcard.question.is.AND;
  assert.deepEqual(scope[0], { topicIds: { has: 'topic-1' } });
  assert.deepEqual(scope[1].OR, [
    { unitId: 'unit-1' },
    { topicLinks: { some: { topic: { is: { unitId: 'unit-1' } } } } },
  ]);
  assert.deepEqual(scope[2].OR, [
    { courseId: 'course-1' },
    { unit: { is: { courseId: 'course-1' } } },
    {
      topicLinks: {
        some: {
          topic: {
            is: { unit: { is: { courseId: 'course-1' } } },
          },
        },
      },
    },
  ]);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_due_flashcard_pages_use_a_stable_cursor_and_bound_results():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { FlashcardSchedulingService } =
  require('./src/modules/education/assessment/services/flashcard-scheduling.service.ts');
const service = Object.create(FlashcardSchedulingService.prototype);
const rows = Array.from({ length: 3 }, (_, index) => ({
  id: `00000000-0000-4000-8000-00000000000${index + 1}`,
  nextReview: new Date(`2026-01-0${index + 1}T00:00:00.000Z`),
  flashcard: { id: `card-${index + 1}` },
}));
const queries = [];
service.prisma = {
  userFlashcardProgress: {
    findMany: async query => {
      queries.push(query);
      const after = query.where.OR?.[1];
      const eligible = after
        ? rows.filter(row =>
            row.nextReview > after.nextReview ||
            (row.nextReview.getTime() === after.nextReview.getTime() &&
              row.id > after.id),
          )
        : rows;
      return eligible.slice(0, query.take);
    },
  },
};

(async () => {
  const firstPage = await service.getDueCards('learner-1', { limit: 2 });
  assert.equal(firstPage.items.length, 2);
  assert.ok(firstPage.nextCursor);
  assert.equal(queries[0].take, 3);
  assert.deepEqual(queries[0].orderBy, [
    { nextReview: 'asc' },
    { id: 'asc' },
  ]);
  const nextPage = await service.getDueCards('learner-1', {
    limit: 2,
    cursor: firstPage.nextCursor,
  });
  assert.equal(nextPage.items.length, 1);
  assert.equal(nextPage.nextCursor, null);
  assert.equal(queries[1].where.OR[0].nextReview.gt.toISOString(),
    rows[1].nextReview.toISOString());
  assert.equal(queries[1].where.OR[1].id.gt, rows[1].id);
  await assert.rejects(
    service.getDueCards('learner-1', { limit: 101 }),
    /page size must be between/i,
  );
  await assert.rejects(
    service.getDueCards('learner-1', { cursor: 'invalid' }),
    /cursor is invalid/i,
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_flashcard_sync_retries_reuse_standalone_cards_and_progress():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { FlashcardSyncService } =
  require('./src/modules/education/assessment/services/flashcard-sync.service.ts');
const service = Object.create(FlashcardSyncService.prototype);
const flashcards = new Map();
const progress = new Map();
let transactions = 0;
let invalidations = 0;
const tx = {
  flashcard: {
    findUnique: async ({ where }) => flashcards.get(where.contentHash) ?? null,
    findFirst: async () => null,
    upsert: async ({ where, create }) => {
      let card = flashcards.get(where.contentHash);
      if (!card) {
        card = { id: `flashcard-${flashcards.size + 1}`, ...create };
        flashcards.set(where.contentHash, card);
      }
      return card;
    },
  },
  userFlashcardProgress: {
    findUnique: async ({ where }) =>
      progress.get(`${where.userId_flashcardId.userId}:${where.userId_flashcardId.flashcardId}`) ?? null,
    update: async ({ where, data }) => {
      const state = Array.from(progress.values()).find(
        item => item.id === where.id,
      );
      Object.assign(state, data);
      return state;
    },
    upsert: async ({ where, create }) => {
      const key = `${where.userId_flashcardId.userId}:${where.userId_flashcardId.flashcardId}`;
      let state = progress.get(key);
      if (!state) {
        state = { id: `progress-${progress.size + 1}`, ...create };
        progress.set(key, state);
      }
      return state;
    },
  },
};
service.prisma = {
  $transaction: async callback => {
    transactions++;
    return callback(tx);
  },
};
service.redisService = { del: async () => { invalidations++; } };

(async () => {
  const input = {
    front: '  Clinical finding  ',
    back: 'Diagnosis',
    tags: ['cardiology', 'clinical'],
  };
  const first = await service.syncCards('learner-1', [input, input]);
  const retry = await service.syncCards('learner-1', [{
    ...input,
    tags: [...input.tags].reverse(),
  }]);
  assert.equal(first.length, 1);
  assert.equal(first[0].id, retry[0].id);
  assert.equal(flashcards.size, 1);
  assert.equal(progress.size, 1);
  assert.equal(Array.from(progress.values())[0].interval, 0);
  assert.equal(Array.from(progress.values())[0].correctStreak, 0);
  assert.equal(transactions, 2);
  assert.equal(invalidations, 2);
  await assert.rejects(
    service.syncCards('learner-1', [{ front: 'Only a front' }]),
    /requires a question ID or non-empty front and back/i,
  );
  assert.equal(transactions, 2);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_flashcard_sync_dto_rejects_oversized_and_client_scheduling_fields():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { plainToInstance } = require('class-transformer');
const { validate } = require('class-validator');
const { SyncFlashcardsDto } =
  require('./src/common/dto/flashcard.dto.ts');

(async () => {
  const oversized = plainToInstance(SyncFlashcardsDto, {
    cards: Array.from({ length: 101 }, () => ({
      front: 'Question',
      back: 'Answer',
    })),
  });
  const oversizedErrors = await validate(oversized);
  assert.ok(
    oversizedErrors.some(error =>
      Object.keys(error.constraints ?? {}).includes('arrayMaxSize'),
    ),
  );

  const clientScheduling = plainToInstance(SyncFlashcardsDto, {
    cards: [{
      front: 'Question',
      back: 'Answer',
      easeFactor: 0.5,
      interval: -1,
    }],
  });
  const errors = await validate(clientScheduling, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const fields = errors
    .flatMap(error => error.children ?? [])
    .flatMap(error => error.children ?? [])
    .map(error => error.property);
  assert.ok(fields.includes('easeFactor'));
  assert.ok(fields.includes('interval'));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_flashcard_session_counters_are_not_accepted_from_the_client():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { FlashcardsService } =
  require('./src/modules/education/assessment/services/flashcards.service.ts');
const service = Object.create(FlashcardsService.prototype);
let updateData;
service.prisma = {
  flashcardReviewSession: {
    findFirst: async () => ({ id: 'session-1', status: 'active' }),
    updateMany: async ({ data }) => {
      updateData = data;
      return { count: 1 };
    },
  },
};

(async () => {
  const result = await service.completeReviewSession(
    'learner-1',
    'session-1',
    { cardsShown: 500000, cardsReviewed: 500000 },
  );
  assert.equal(result.status, 'completed');
  assert.deepEqual(Object.keys(updateData).sort(), ['completedAt', 'status']);
  assert.equal(updateData.status, 'completed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_learning_progress_requires_active_enrollment_and_matching_topic():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');

function createService(enrollment, topic) {
  const service = Object.create(ProgressService.prototype);
  service.prisma = {
    courseEnrollment: { findUnique: async () => enrollment },
    topic: { findUnique: async () => topic },
  };
  service.logger = { error: () => {}, warn: () => {}, log: () => {} };
  return service;
}

const update = {
  courseId: 'course-1',
  topicId: 'topic-1',
  status: 'inProgress',
  progressPercentage: 10,
  clientTimestamp: 1760000000000,
  idempotencyKey: 'enrollment-test',
};

(async () => {
  await assert.rejects(
    createService({ status: 'dropped' }).updateUnitMaterialTopicProgress(
      'user-1',
      update,
    ),
    /active course enrollment is required/,
  );
  await assert.rejects(
    createService(
      { status: 'active' },
      { unitId: 'unit-1', unit: { courseId: 'another-course' } },
    ).updateUnitMaterialTopicProgress('user-1', update),
    /associations do not match the selected topic/,
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_xapi_retry_reconciles_progress_after_statement_was_saved():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { XapiService } =
  require('./src/modules/education/courses/services/xapi.service.ts');
const service = Object.create(XapiService.prototype);
const materialId = '123e4567-e89b-12d3-a456-426614174000';
const occurredAt = new Date('2026-03-01T10:00:00.000Z');
const statement = {
  id: 'statement-1',
  timestamp: occurredAt.toISOString(),
  verb: { id: 'https://adlnet.gov/expapi/verbs/completed' },
  object: { id: `https://example.test/material/${materialId}` },
};
let storedStatement;
let createCount = 0;
const progressWrites = [];
service.metrics = {
  totalStatementsProcessed: 0,
  duplicatesDetected: 0,
  canonicalHashesComputed: 0,
  failedProcessing: 0,
};
service.metricsService = {
  recordXapiProcessed: () => {},
  recordXapiDuplicate: () => {},
  updateXapiDuplicateRate: () => {},
  recordXapiProcessingFailure: () => {},
};
service.events = { emit: () => {} };
service.logger = { debug: () => {}, warn: () => {}, log: () => {} };
service.prisma = {
  xapiStatement: {
    findUnique: async () => storedStatement,
    create: async ({ data }) => {
      createCount++;
      storedStatement = {
        id: 'saved-statement',
        userId: 'user-1',
        materialId,
        statementId: data.statementId,
        raw: data.raw,
        occurredAt,
      };
      return storedStatement;
    },
  },
  material: {
    findUnique: async () => ({
      id: materialId,
      topicId: 'topic-1',
      unitId: 'unit-1',
    }),
  },
  unit: {
    findUnique: async () => ({ id: 'unit-1', courseId: 'course-1' }),
  },
};
service.progressService = {
  updateUnitMaterialTopicProgress: async (_userId, update) => {
    progressWrites.push(update);
    if (progressWrites.length === 1) {
      throw new Error('temporary progress persistence failure');
    }
  },
};

(async () => {
  await assert.rejects(service.saveStatement(statement, 'user-1'));
  const saved = await service.saveStatement(statement, 'user-1');
  assert.equal(saved.id, 'saved-statement');
  assert.equal(createCount, 1);
  assert.equal(progressWrites.length, 2);
  assert.equal(
    progressWrites[0].idempotencyKey,
    progressWrites[1].idempotencyKey,
  );
  assert.equal(progressWrites[0].clientTimestamp, occurredAt.getTime());
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_learning_path_progress_is_idempotent_and_outbox_backed():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningPathProgressService } =
  require('./src/modules/education/courses/services/learning-path-progress.service.ts');
const service = Object.create(LearningPathProgressService.prototype);
const originalProgress = {
  id: 'path-progress-1',
  userId: 'user-1',
  learningPathId: 'path-1',
  status: 'inProgress',
  overallProgressPercentage: 0,
  completedAt: null,
  lastAccessedAt: new Date('2026-03-01T10:00:00.000Z'),
  totalTimeSpentMinutes: 0,
  streakDays: 0,
  lastActivityDate: new Date('2026-03-01T10:00:00.000Z'),
  moduleProgress: [{
    moduleId: 'module-1',
    phaseId: 'phase-1',
    status: 'notStarted',
    progressPercentage: 0,
    timeSpentMinutes: 0,
    attempts: 0,
  }],
  phaseProgress: [{
    phaseId: 'phase-1',
    status: 'notStarted',
    progressPercentage: 0,
    modulesCompleted: [],
    modules: [],
    completed: false,
  }],
  milestonesAchieved: [],
  analytics: {},
  learningPath: {
    phases: [{
      id: 'phase-1',
      modules: [{ id: 'module-1', order: 1 }],
    }],
  },
};
let storedProgress = originalProgress;
let storedActivity;
let updateCount = 0;
const outboxEvents = [];
service.createProgressStructure = () => ({
  moduleProgress: [{
    moduleId: 'module-1',
    phaseId: 'phase-1',
    status: 'notStarted',
    progressPercentage: 0,
    timeSpentMinutes: 0,
    attempts: 0,
  }],
  phaseProgress: [{
    phaseId: 'phase-1',
    status: 'notStarted',
    progressPercentage: 0,
    modulesCompleted: [],
    modules: [],
    completed: false,
  }],
});
service.updatePhaseProgress = async () => {};
service.calculateOverallProgress = () => 50;
service.updateStreak = () => {};
service.checkMilestoneAchievements = async () => [];
service.addStudySession = () => {};
service.prisma = {
  learningPathProgress: {
    findFirst: async () => structuredClone(storedProgress),
  },
  $transaction: async callback => callback({
    userActivity: {
      createMany: async ({ data }) => {
        if (storedActivity) return { count: 0 };
        storedActivity = data[0];
        return { count: 1 };
      },
      findUnique: async () => storedActivity
        ? { details: storedActivity.details }
        : null,
    },
    learningPathProgress: {
      update: async ({ data }) => {
        updateCount++;
        storedProgress = { ...storedProgress, ...data };
        return storedProgress;
      },
      findUniqueOrThrow: async () => storedProgress,
    },
    applicationOutboxEvent: {
      upsert: async ({ create }) => {
        outboxEvents.push(create);
      },
    },
  }),
};
const emitted = [];
service.eventEmitter = { emit: (...args) => emitted.push(args) };

(async () => {
  const update = {
    moduleId: 'module-1',
    progressPercentage: 50,
    timeSpentMinutes: 10,
    idempotencyKey: 'request-1',
    clientTimestamp: 1772368800000,
  };
  await service.updateProgress('user-1', 'path-1', update);
  await service.updateProgress('user-1', 'path-1', update);
  assert.equal(updateCount, 1);
  assert.equal(storedProgress.totalTimeSpentMinutes, 10);
  assert.equal(storedActivity.sourceKey,
    'learning-path-progress:user-1:path-1:request-1');
  assert.equal(outboxEvents.length, 1);
  assert.equal(outboxEvents[0].eventType, 'learning-path.progress.updated');
  assert.deepEqual(emitted, []);
  await assert.rejects(
    service.updateProgress('user-1', 'path-1', {
      ...update,
      timeSpentMinutes: 11,
    }),
    /idempotency key was already used for a different/i,
  );
  assert.equal(updateCount, 1);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_flashcard_review_retry_does_not_repeat_sm2_or_activity():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { FlashcardsService } =
  require('./src/modules/education/assessment/services/flashcards.service.ts');
const service = Object.create(FlashcardsService.prototype);
let progress = {
  id: 'flashcard-progress-1',
  userId: 'user-1',
  flashcardId: 'flashcard-1',
  updatedAt: new Date('2026-03-01T00:00:00.000Z'),
  easeFactor: 2.5,
  interval: 1,
  repetitions: 1,
  correctStreak: 1,
  nextReview: new Date('2026-03-02T00:00:00.000Z'),
  lastReview: new Date('2026-03-01T00:00:00.000Z'),
};
let storedActivity;
let resultCount = 0;
let reviewCount = 0;
service.prisma = {
  $transaction: async callback => callback({
    user: {
      findUnique: async () => ({ preferences: null }),
    },
    userFlashcardProgress: {
      findFirst: async () => ({ ...progress }),
      updateMany: async ({ data }) => {
        progress = { ...progress, ...data };
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({ ...progress }),
    },
    userActivity: {
      createMany: async ({ data }) => {
        if (storedActivity) return { count: 0 };
        storedActivity = data[0];
        return { count: 1 };
      },
      findUnique: async () => storedActivity
        ? { details: storedActivity.details }
        : null,
      update: async ({ data }) => {
        storedActivity = { ...storedActivity, ...data };
      },
    },
    flashcardResult: {
      create: async ({ data }) => {
        resultCount++;
        return { id: 'flashcard-result-1', ...data };
      },
    },
  }),
};
service.sm2Algorithm = {
  reviewCard: () => {
    reviewCount++;
    return {
      updated: {
        easeFactor: 2.6,
        interval: 3,
        repetitions: 2,
        correctStreak: 2,
        nextReviewDate: new Date('2026-03-04T00:00:00.000Z'),
      },
    };
  },
};
service.redisService = { del: async () => {} };
service.logger = { log: () => {} };

(async () => {
  await service.updateCard('flashcard-progress-1', 4, 'user-1', 'review-1');
  await service.updateCard('flashcard-progress-1', 4, 'user-1', 'review-1');
  assert.equal(reviewCount, 1);
  assert.equal(resultCount, 1);
  assert.equal(progress.repetitions, 2);
  assert.equal(
    storedActivity.sourceKey,
    'flashcard-review:user-1:review-1',
  );
  await assert.rejects(
    service.updateCard('flashcard-progress-1', 2, 'user-1', 'review-1'),
    /idempotency key was already used for a different/i,
  );
  assert.equal(reviewCount, 1);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_auto_quiz_completion_notification_has_stable_retry_key():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { WeaknessOrchestrationService } =
  require('./src/modules/education/assessment/services/weakness-orchestration.service.ts');
const service = Object.create(WeaknessOrchestrationService.prototype);
const notificationCalls = [];
service.prisma = {
  autoGeneratedQuiz: {
    findUnique: async () => ({ topic: { name: 'Cardiology' } }),
    update: async () => {},
  },
  userSkillState: { findUnique: async () => ({ pKnown: 0.5 }) },
};
service.notificationService = {
  create: async (...args) => notificationCalls.push(args),
};
service.eventEmitter = { emit: () => {} };
service.logger = { log: () => {}, error: () => {} };

(async () => {
  await service.onAutoQuizComplete({
    userId: 'user-1',
    quizId: 'quiz-1',
    score: 4,
    maxScore: 5,
    timestamp: new Date('2026-03-01T10:00:00.000Z'),
  });
  assert.equal(
    notificationCalls[0][6],
    'auto-quiz-mastery-improved:user-1:quiz-1',
  );
  assert.equal(notificationCalls.length, 1);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_weakness_generated_quiz_notification_uses_assessment_route():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { WeaknessOrchestrationService } =
  require('./src/modules/education/assessment/services/weakness-orchestration.service.ts');
const notificationCalls = [];
const service = Object.create(WeaknessOrchestrationService.prototype);
service.weaknessChainService = {
  detectWeaknessChains: async () => [{
    riskLevel: 'HIGH',
    weakTopic: { id: 'topic-1', name: 'Cardiology', pKnown: 0.4 },
  }],
};
service.quizGenerationService = {
  generateQuizForWeakness: async () => ({ id: 'generated-quiz-1' }),
};
service.notificationService = {
  create: async (...args) => notificationCalls.push(args),
};
service.prisma = {
  autoGeneratedQuiz: {
    findFirst: async () => null,
    create: async () => undefined,
  },
};
service.logger = { log: () => undefined, debug: () => undefined, error: () => undefined };

(async () => {
  await service.onAssessmentComplete({
    userId: 'student-1',
    score: 40,
    maxScore: 100,
    timestamp: new Date(),
  });
  assert.equal(notificationCalls.length, 1);
  assert.equal(notificationCalls[0][3].actionUrl, '/assessment/generated-quiz-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
