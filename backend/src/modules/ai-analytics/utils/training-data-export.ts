import { createHmac } from 'node:crypto';

export const FEATURE_SCHEMA_VERSION = 'linfa_performance_features_v5';
export const FEATURE_NAMES = [
  'completed_materials',
  'average_score',
  'study_time',
  'difficulty_preference',
  'learning_style',
  'engagement_level',
  'quiz_performance',
  'material_interaction',
] as const;

export type TrainingRow = {
  features: number[];
  target: number;
  actualPassed: boolean | null;
  outcomeObservedAt: string | null;
  userId: string;
  observedAt: string;
};

type FeatureSnapshotSource = {
  features?: readonly number[];
  featureSchemaVersion?: string;
};

/**
 * Select the prediction snapshot, or a same-schema gRPC fallback, for capture.
 */
export function selectTrainingFeatureSnapshot(
  primary?: FeatureSnapshotSource,
  fallback?: FeatureSnapshotSource,
):
  | {
      features: number[];
      featureSchemaVersion: typeof FEATURE_SCHEMA_VERSION;
    }
  | undefined {
  for (const candidate of [primary, fallback]) {
    if (
      !candidate ||
      candidate.featureSchemaVersion !== FEATURE_SCHEMA_VERSION ||
      !candidate.features
    ) {
      continue;
    }
    const features = [...candidate.features];
    try {
      validateFeatureVector(features);
      return { features, featureSchemaVersion: FEATURE_SCHEMA_VERSION };
    } catch {
      // A malformed primary snapshot may still be recovered through the RPC fallback.
    }
  }
  return undefined;
}

export function validateFeatureVector(
  features: unknown,
): asserts features is number[] {
  if (
    !Array.isArray(features) ||
    features.length !== FEATURE_NAMES.length ||
    !features.every(
      (value): value is number =>
        typeof value === 'number' && Number.isFinite(value),
    )
  ) {
    throw new Error(
      'Feature snapshot must contain eight finite numeric values',
    );
  }

  if (features[0] < 0 || features[2] < 0) {
    throw new Error('completed_materials and study_time must be non-negative');
  }
  if (!inRange(features[1], 0, 100) || !inRange(features[6], 0, 100)) {
    throw new Error(
      'average_score and quiz_performance must be percentages in [0, 100]',
    );
  }
  if (
    [features[3], features[4], features[5], features[7]].some(
      (value) => !inRange(value, 0, 1),
    )
  ) {
    throw new Error(
      'difficulty_preference, learning_style, engagement_level, and material_interaction must be in [0, 1]',
    );
  }
}

export function pseudonymousUuid(userId: string, key: string): string {
  const bytes = createHmac('sha256', key)
    .update(userId, 'utf8')
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function formatTrainingCsv(
  rows: TrainingRow[],
  targetName: 'target' | 'label',
): string {
  const header = [
    ...FEATURE_NAMES,
    targetName,
    ...(targetName === 'target' ? ['user_id'] : ['observed_at']),
  ];
  const lines = [header.join(',')];
  for (const row of rows) {
    validateFeatureVector(row.features);
    if (!Number.isFinite(row.target) || row.target < 0 || row.target > 1) {
      throw new Error('Training target must be finite and in [0, 1]');
    }
    if (targetName === 'label' && typeof row.actualPassed !== 'boolean') {
      throw new Error('Burn labels must use the observed assessment pass outcome');
    }
    if (targetName === 'label' && !row.outcomeObservedAt) {
      throw new Error('Burn rows must include the observed assessment completion time');
    }
    lines.push(
      [
        ...row.features,
        targetName === 'label' ? Number(row.actualPassed) : row.target,
        targetName === 'target' ? row.userId : row.outcomeObservedAt,
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

function inRange(value: number, minimum: number, maximum: number): boolean {
  return value >= minimum && value <= maximum;
}
