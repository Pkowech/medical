from ts_runtime import run_typescript


def test_question_bank_filters_transform_and_reject_invalid_values():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { QuestionBankFilterDto } =
  require('./src/common/dto/question-bank.dto.ts');

const filters = plainToInstance(QuestionBankFilterDto, {
  search: '  cardio  ',
  tags: 'heart, cardiac',
  page: '2',
  limit: '40',
  isActive: 'false',
  sortOrder: 'asc',
});
assert.equal(filters.search, 'cardio');
assert.deepEqual(filters.tags, ['heart', 'cardiac']);
assert.equal(filters.page, 2);
assert.equal(filters.limit, 40);
assert.equal(filters.isActive, false);
assert.equal(filters.sortOrder, 'ASC');
assert.deepEqual(validateSync(filters), []);

const invalidFilters = plainToInstance(QuestionBankFilterDto, {
  isActive: 'sometimes',
  sortBy: 'notAQuestionField',
});
assert.ok(validateSync(invalidFilters).some(error => error.property === 'isActive'));
assert.ok(validateSync(invalidFilters).some(error => error.property === 'sortBy'));

const omittedArrays = plainToInstance(QuestionBankFilterDto, {});
assert.deepEqual(validateSync(omittedArrays), []);
"""
    )


def test_quiz_attempt_answer_dto_accepts_single_and_multiple_option_ids():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { plainToInstance } = require('class-transformer');
const { validateSync } = require('class-validator');
const { SaveQuizAttemptAnswerDto } =
  require('./src/common/dto/assessment.dto.ts');

for (const selectedOption of ['option-1', ['option-1', 'option-2']]) {
  const answer = plainToInstance(SaveQuizAttemptAnswerDto, {
    questionId: 'question-1',
    selectedOption,
  });
  assert.deepEqual(validateSync(answer), []);
}

const invalidAnswer = plainToInstance(SaveQuizAttemptAnswerDto, {
  questionId: 'question-1',
  selectedOption: ['option-1', 42],
});
assert.ok(validateSync(invalidAnswer).some(error => error.property === 'selectedOption'));
"""
    )


def test_weakness_quiz_fallback_excludes_already_selected_questions():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { QuizGenerationService } =
  require('./src/modules/education/assessment/services/quiz-generation.service.ts');

const service = Object.create(QuizGenerationService.prototype);
const questionQueries = [];
service.prisma = {
  userResponse: {
    findMany: async () => [{ questionId: 'recent-question' }],
  },
  question: {
    findMany: async ({ where, take }) => {
      questionQueries.push(where);
      if (questionQueries.length === 1) {
        return [
          { id: 'selected-1', unitId: 'unit-1' },
          { id: 'selected-2', unitId: 'unit-1' },
        ];
      }
      const excludedIds = where.id.notIn;
      return [
        { id: 'selected-1', unitId: 'unit-1' },
        { id: 'selected-2', unitId: 'unit-1' },
        { id: 'fallback-1', unitId: 'unit-1' },
      ]
        .filter(question => !excludedIds.includes(question.id))
        .slice(0, take);
    },
  },
};

(async () => {
  const questions = await service.selectTargetedQuestions(
    'topic-1',
    3,
    'user-1',
  );
  assert.deepEqual(questions.map(question => question.id), [
    'selected-1',
    'selected-2',
    'fallback-1',
  ]);
  assert.deepEqual(questionQueries[1].id.notIn, ['selected-1', 'selected-2']);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_question_bank_search_matches_partial_tags_case_insensitively():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { QuestionBankService } =
  require('./src/modules/education/assessment/services/question-bank.service.ts');

const service = Object.create(QuestionBankService.prototype);
let tagSearchParameters;
let questionWhere;
service.prisma = {
  questionModerationCase: { findMany: async () => [] },
  $queryRaw: async (query, searchTerm) => {
    tagSearchParameters = { query, searchTerm };
    return [{ id: 'tagged-question' }];
  },
  question: {
    findMany: async ({ where }) => {
      questionWhere = where;
      return [];
    },
    count: async ({ where }) => {
      assert.equal(where, questionWhere);
      return 1;
    },
  },
};
service.redisService = {
  get: async () => null,
  set: async () => undefined,
};
service.config = { questionCacheTTL: 60 };

(async () => {
  const result = await service.findQuestions({ search: '  Cardio  ' });
  assert.equal(tagSearchParameters.searchTerm, 'Cardio');
  assert.ok(
    tagSearchParameters.query.join('').includes('unnest(q.tags)'),
  );
  assert.deepEqual(questionWhere.OR[1], { id: { in: ['tagged-question'] } });
  assert.equal(result.pagination.total, 1);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_creating_same_question_twice_does_not_return_stale_cached_question():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { QuestionBankService } =
  require('./src/modules/education/assessment/services/question-bank.service.ts');

const service = Object.create(QuestionBankService.prototype);
let createdCount = 0;
const invalidatedPatterns = [];
service.prisma = {
  $queryRaw: async () => [],
  $transaction: async callback => callback({
    question: {
      create: async () => ({ id: `question-${++createdCount}` }),
      findUnique: async ({ where }) => ({ id: where.id }),
    },
    option: { createMany: async () => undefined },
    questionVersion: { create: async () => undefined },
    questionAuditEvent: { create: async () => undefined },
  }),
};
service.redisService = {
  get: async () => {
    throw new Error('Question creation must not read a stale create cache');
  },
  delPattern: async pattern => {
    invalidatedPatterns.push(pattern);
  },
  del: async () => undefined,
};

const input = {
  questionText: 'A sufficiently long question for validation?',
  type: 'multiple_choice',
  difficulty: 'medium',
  category: 'general',
  options: [
    { text: 'Correct', isCorrect: true },
    { text: 'Incorrect', isCorrect: false },
  ],
};

(async () => {
  const first = await service.createQuestion(input, 'author-1');
  const second = await service.createQuestion(input, 'author-1');
  assert.equal(first.id, 'question-1');
  assert.equal(second.id, 'question-2');
  assert.equal(createdCount, 2);
  assert.ok(invalidatedPatterns.includes('adaptive_quiz_questions:*'));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_editing_question_creates_a_new_immutable_version():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { QuestionBankService } =
  require('./src/modules/education/assessment/services/question-bank.service.ts');

const question = {
  id: 'question-1',
  createdBy: 'editor-1',
  text: 'Original question text?',
  type: 'multiple_choice',
  difficulty: 'medium',
  category: 'general',
  explanation: 'Original explanation',
  choices: null,
  conceptsCovered: [],
  tags: [],
  points: 1,
  metadata: null,
  courseId: null,
  unitId: 'unit-1',
  topicIds: ['topic-1'],
  quizQuestions: [],
  options: [
    { id: 'option-1', text: 'Old correct', isCorrect: true, order: 0 },
    { id: 'option-2', text: 'Old incorrect', isCorrect: false, order: 1 },
  ],
};
let createdVersion;
const tx = {
  $queryRaw: async () => [],
  question: {
    findUnique: async () => question,
    update: async ({ data }) => Object.assign(question, data),
    findUniqueOrThrow: async () => question,
  },
  option: {
    deleteMany: async ({ where }) => {
      question.options = question.options.filter(
        option => !where.id.notIn || where.id.notIn.includes(option.id),
      );
    },
    update: async ({ where, data }) => {
      Object.assign(question.options.find(option => option.id === where.id), data);
    },
    create: async ({ data }) => question.options.push({
      id: 'option-3',
      ...data,
    }),
  },
  quizAttempt: { count: async () => 0 },
  questionVersion: {
    findFirst: async () => ({ version: 1 }),
    create: async ({ data }) => {
      createdVersion = data;
      return { id: 'version-2', ...data };
    },
  },
  questionAuditEvent: { create: async () => undefined },
};

const service = Object.create(QuestionBankService.prototype);
service.prisma = {
  $queryRaw: async () => [],
  question: {
    findUnique: async () => ({
      createdBy: 'editor-1',
      courseId: null,
      unit: { courseId: null },
    }),
  },
  $transaction: async callback => callback(tx),
};
service.redisService = {
  delPattern: async () => undefined,
  del: async () => undefined,
};

(async () => {
  await service.updateQuestion(
    'question-1',
    {
      questionText: 'Updated question text?',
      options: [
        { id: 'option-1', text: 'Updated correct', isCorrect: true },
        { id: 'option-2', text: 'Updated incorrect', isCorrect: false },
      ],
    },
    'editor-1',
  );
  assert.equal(createdVersion.version, 2);
  assert.equal(createdVersion.text, 'Updated question text?');
  assert.equal(createdVersion.status, 'draft');
  assert.deepEqual(createdVersion.optionsSnapshot, [
    { text: 'Updated correct', isCorrect: true, order: 0 },
    { text: 'Updated incorrect', isCorrect: false, order: 1 },
  ]);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_explanation_override_creates_a_new_question_version():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { InstructorOverrideService } =
  require('./src/modules/education/courses/services/instructor-override.service.ts');

const question = {
  id: 'question-1',
  text: 'Question text?',
  type: 'multiple_choice',
  difficulty: 'medium',
  category: 'general',
  explanation: 'Original explanation',
  choices: null,
  conceptsCovered: [],
  tags: [],
  points: 1,
  options: [{ text: 'Answer', isCorrect: true, order: 0 }],
};
let createdVersion;
const tx = {
  $queryRaw: async () => [],
  instructorOverride: { create: async () => undefined },
  question: {
    update: async ({ data }) => Object.assign(question, data),
    findUniqueOrThrow: async () => question,
  },
  questionVersion: {
    findFirst: async () => ({ version: 1 }),
    create: async ({ data }) => {
      createdVersion = data;
      return { id: 'version-2', ...data };
    },
  },
  questionAuditEvent: { create: async () => undefined },
};

const service = Object.create(InstructorOverrideService.prototype);
service.prisma = {
  question: {
    findUnique: async () => ({
      unitId: 'unit-1',
      topicIds: [],
      quizQuestions: [],
    }),
  },
  $transaction: async callback => callback(tx),
  userResponse: { findMany: async () => [] },
};
service.redisService = { delPattern: async () => undefined, del: async () => undefined };
service.logger = { log: () => undefined, error: () => undefined };

(async () => {
  await service.applyOverride({
    instructorId: 'instructor-1',
    questionId: 'question-1',
    action: 'update_explanation',
    newExplanation: 'Revised explanation',
  });
  assert.equal(createdVersion.version, 2);
  assert.equal(createdVersion.explanation, 'Revised explanation');
  assert.equal(createdVersion.status, 'draft');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_ai_generated_question_drafts_receive_initial_versions():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { MaterialQuestionGenerationService } =
  require('./src/modules/education/assessment/services/material-question-generation.service.ts');

const versions = [];
const auditEvents = [];
const tx = {
  $queryRaw: async () => [],
  question: {
    create: async () => ({ id: `question-${versions.length + 1}` }),
    findUniqueOrThrow: async ({ where }) => ({
      id: where.id,
      text: 'Generated question text?',
      type: 'multiple_choice',
      difficulty: 'medium',
      category: 'general',
      explanation: 'Generated explanation',
      choices: null,
      conceptsCovered: [],
      tags: [],
      points: 1,
      options: [
        { text: 'Correct', isCorrect: true, order: 0 },
        { text: 'Incorrect', isCorrect: false, order: 1 },
      ],
    }),
  },
  questionVersion: {
    findFirst: async () => null,
    create: async ({ data }) => {
      versions.push(data);
      return { id: `version-${versions.length}`, ...data };
    },
  },
  questionAuditEvent: {
    create: async ({ data }) => auditEvents.push(data),
  },
};

const service = Object.create(MaterialQuestionGenerationService.prototype);
service.anthropic = {};
service.logger = { log: () => undefined };
service.prisma = {
  unit: {
    findUnique: async () => ({
      id: 'unit-1',
      courseId: 'course-1',
      isPublished: true,
      course: { status: 'published' },
    }),
  },
  question: { findMany: async () => [] },
  topic: { findMany: async () => [{ id: 'topic-1', name: 'Topic' }] },
  material: {
    findMany: async () => [{
      id: 'material-1',
      title: 'Source',
      content: 'Published source content',
      metadata: { shareWithCourse: true },
    }],
  },
  $transaction: async callback => callback(tx),
};
service.generateQuestions = async (_materials, _topics, count) =>
  Array.from({ length: count }, (_, index) => ({
    text: `Generated question number ${index + 1}?`,
    explanation: 'Source-grounded explanation',
    difficulty: 'medium',
    topicId: 'topic-1',
    options: [
      { text: 'Correct', isCorrect: true },
      { text: 'Incorrect one', isCorrect: false },
      { text: 'Incorrect two', isCorrect: false },
      { text: 'Incorrect three', isCorrect: false },
    ],
  }));

(async () => {
  const createdCount = await service.ensureDraftQuestionsForUnit(
    'unit-1',
    'learner-1',
    false,
  );
  assert.equal(createdCount, 5);
  assert.equal(versions.length, 5);
  assert.ok(versions.every(version => version.version === 1));
  assert.ok(versions.every(version => version.status === 'draft'));
  assert.ok(versions.every(version => version.changeNote === 'AI-generated draft'));
  assert.equal(auditEvents.length, 5);
  assert.ok(auditEvents.every(event => event.actorId === null));
  assert.ok(auditEvents.every(event => event.actorType === 'system'));
  assert.ok(auditEvents.every(event => event.actorLabel === 'system-auto-generation'));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
