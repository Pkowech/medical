import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FEATURE_NAMES,
  formatTrainingCsv,
  pseudonymousUuid,
  validateFeatureVector,
} from '../src/modules/ai-analytics/utils/training-data-export';

const validFeatures = [3, 78, 120, 0.5, 0.25, 0.8, 82, 0.4];

test('v5 feature snapshots enforce the same semantic ranges as Rust', () => {
  assert.doesNotThrow(() => validateFeatureVector(validFeatures));
  assert.throws(
    () => validateFeatureVector([3, 101, 120, 0.5, 0.25, 0.8, 82, 0.4]),
    /percentages in \[0, 100\]/,
  );
  assert.throws(
    () => validateFeatureVector([3, 78, 120, 0.5, 0.25, 1.1, 82, 0.4]),
    /must be in \[0, 1\]/,
  );
  assert.throws(
    () => validateFeatureVector([3, 78, -1, 0.5, 0.25, 0.8, 82, 0.4]),
    /non-negative/,
  );
  assert.throws(
    () => validateFeatureVector([3, 78, 120, 0.5, Number.NaN, 0.8, 82, 0.4]),
    /eight finite numeric values/,
  );
});

test('Linfa CSV preserves canonical v5 feature names and target order', () => {
  const csv = formatTrainingCsv(
    [
      {
        features: validFeatures,
        target: 0.82,
        userId: '00000000-0000-0000-0000-000000000001',
        observedAt: '2026-12-17T00:00:00.000Z',
      },
    ],
    'target',
  );

  assert.equal(csv.split('\n')[0], `${FEATURE_NAMES.join(',')},target,user_id`);
  assert.equal(
    csv.split('\n')[1],
    `${validFeatures.join(',')},0.82,00000000-0000-0000-0000-000000000001`,
  );
});

test('Burn CSV derives the configured binary passing label', () => {
  const csv = formatTrainingCsv(
    [
      {
        features: validFeatures,
        target: 0.69,
        userId: '00000000-0000-0000-0000-000000000001',
        observedAt: '2026-12-17T00:00:00.000Z',
      },
      {
        features: validFeatures,
        target: 0.7,
        userId: '00000000-0000-0000-0000-000000000001',
        observedAt: '2026-12-18T00:00:00.000Z',
      },
    ],
    'label',
  );

  assert.equal(
    csv.split('\n')[0],
    `${FEATURE_NAMES.join(',')},label,observed_at`,
  );
  assert.match(csv, /,0,2026-12-17T00:00:00\.000Z/);
  assert.match(csv, /,1,2026-12-18T00:00:00\.000Z/);
});

test('learner pseudonyms are stable for one key and different across keys', () => {
  const userId = '00000000-0000-0000-0000-000000000001';
  const pseudonym = pseudonymousUuid(
    userId,
    'stable-test-key-at-least-32-characters',
  );

  assert.equal(
    pseudonym,
    pseudonymousUuid(userId, 'stable-test-key-at-least-32-characters'),
  );
  assert.notEqual(
    pseudonym,
    pseudonymousUuid(userId, 'rotated-test-key-at-least-32-characters'),
  );
  assert.match(
    pseudonym,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
});
