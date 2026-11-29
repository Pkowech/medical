from ts_runtime import run_typescript


def test_unit_progress_uses_partial_completion_and_mastery_without_exceeding_bounds():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const {
  getTopicCompletionPercentage,
  getUnitCompletionPercentage,
} = require('./src/features/courses/utils/course-progress.ts');

assert.equal(
  getTopicCompletionPercentage({
    progressPercentage: 0,
    completionPercentage: 35,
  }),
  35,
);
assert.equal(
  getTopicCompletionPercentage({
    progressPercentage: 25,
    completionPercentage: 40,
  }),
  40,
);
assert.equal(
  getTopicCompletionPercentage({
    masteryUnlocked: true,
    completionPercentage: 0,
  }),
  100,
);
assert.equal(
  getUnitCompletionPercentage([
    { completionPercentage: 20 },
    { progressPercentage: 40 },
  ]),
  30,
);
assert.equal(getUnitCompletionPercentage([], true), 100);
assert.equal(getUnitCompletionPercentage([]), 0);
assert.equal(
  getTopicCompletionPercentage({
    progressPercentage: Number.NaN,
    completionPercentage: 140,
  }),
  100,
);
"""
    )
