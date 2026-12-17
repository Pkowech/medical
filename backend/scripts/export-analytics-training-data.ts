import 'dotenv/config';
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSeedPrisma } from '../prisma/seeds/seed-db';

const FEATURE_SCHEMA_VERSION = 'linfa_performance_features_v5';
const FEATURE_NAMES = [
  'completed_materials',
  'average_score',
  'study_time',
  'difficulty_preference',
  'learning_style',
  'engagement_level',
  'quiz_performance',
  'material_interaction',
] as const;
const PASSING_SCORE_THRESHOLD = 0.7;
const MINIMUM_BURN_SAMPLES = 100;
const MINIMUM_BURN_CLASS_SAMPLES = 50;

type TrainingRow = {
  features: number[];
  target: number;
  userId: string;
  observedAt: string;
};

function toCsv(rows: TrainingRow[], targetName: 'target' | 'label'): string {
  const header = [...FEATURE_NAMES, targetName, ...(targetName === 'target' ? ['user_id'] : ['observed_at'])];
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(
      [
        ...row.features,
        targetName === 'label'
          ? Number(row.target >= PASSING_SCORE_THRESHOLD)
          : row.target,
        targetName === 'target' ? row.userId : row.observedAt,
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function pseudonymousUuid(userId: string, key: string): string {
  const bytes = createHmac('sha256', key).update(userId, 'utf8').digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function main(): Promise<void> {
  const requestedOutputDirectory = process.argv[2];
  if (!requestedOutputDirectory) {
    throw new Error(
      'Usage: pnpm analytics:export-training-data <new-output-directory>',
    );
  }
  const pseudonymKey = process.env.ANALYTICS_TRAINING_PSEUDONYM_KEY;
  if (!pseudonymKey || pseudonymKey.length < 32) {
    throw new Error(
      'Set ANALYTICS_TRAINING_PSEUDONYM_KEY to a stable secret of at least 32 characters before exporting.',
    );
  }
  const outputDirectory = path.resolve(requestedOutputDirectory);
  mkdirSync(path.dirname(outputDirectory), { recursive: true });
  mkdirSync(outputDirectory, { recursive: false, mode: 0o700 });

  const { pool, prisma } = createSeedPrisma();
  try {
    const predictions = await prisma.predictionValidation.findMany({
      where: {
        actualScore: { not: null },
        featureSchemaVersion: FEATURE_SCHEMA_VERSION,
      },
      orderBy: [{ predictionDate: 'asc' }, { id: 'asc' }],
      select: {
        userId: true,
        predictionDate: true,
        actualScore: true,
        featureSnapshot: true,
      },
    });

    const rows: TrainingRow[] = [];
    for (const [index, prediction] of predictions.entries()) {
      const features = prediction.featureSnapshot;
      const target = prediction.actualScore;
      if (
        !Array.isArray(features) ||
        features.length !== FEATURE_NAMES.length ||
        !features.every(
          (value): value is number =>
            typeof value === 'number' && Number.isFinite(value),
        ) ||
        target === null ||
        !Number.isFinite(target) ||
        target < 0 ||
        target > 1
      ) {
        throw new Error(
          `Stored training observation ${index + 1} violates the v5 feature or target schema`,
        );
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(prediction.userId)) {
        throw new Error(`Stored training observation ${index + 1} has an invalid learner UUID`);
      }
      rows.push({
        features,
        target,
        userId: prediction.userId,
        observedAt: prediction.predictionDate.toISOString(),
      });
    }

    const linfaRows = rows.map((row) => ({
      ...row,
      userId: pseudonymousUuid(row.userId, pseudonymKey),
    }));
    const linfaCsv = toCsv(linfaRows, 'target');
    writeFileSync(path.join(outputDirectory, 'linfa-performance.csv'), linfaCsv, {
      flag: 'wx',
      mode: 0o600,
    });

    const byLearner = new Map<string, TrainingRow[]>();
    for (const row of rows) {
      const learnerRows = byLearner.get(row.userId) ?? [];
      learnerRows.push(row);
      byLearner.set(row.userId, learnerRows);
    }

    const burnDirectory = path.join(outputDirectory, 'burn');
    mkdirSync(burnDirectory, { mode: 0o700 });
    const burnCandidates: Array<{
      userId: string;
      path: string;
      rows: number;
      positiveLabels: number;
      negativeLabels: number;
      sha256: string;
    }> = [];
    const learnerCounts = [...byLearner.entries()].map(([userId, learnerRows]) => {
      const positiveLabels = learnerRows.filter(
        (row) => row.target >= PASSING_SCORE_THRESHOLD,
      ).length;
      const negativeLabels = learnerRows.length - positiveLabels;
      if (
        learnerRows.length >= MINIMUM_BURN_SAMPLES &&
        positiveLabels >= MINIMUM_BURN_CLASS_SAMPLES &&
        negativeLabels >= MINIMUM_BURN_CLASS_SAMPLES
      ) {
        const csv = toCsv(learnerRows, 'label');
        const relativePath = path.join('burn', `${userId}.csv`);
        writeFileSync(path.join(outputDirectory, relativePath), csv, {
          flag: 'wx',
          mode: 0o600,
        });
        burnCandidates.push({
          userId,
          path: relativePath,
          rows: learnerRows.length,
          positiveLabels,
          negativeLabels,
          sha256: sha256(csv),
        });
      }
      return {
        groupId: pseudonymousUuid(userId, pseudonymKey),
        rows: learnerRows.length,
        positiveLabels,
        negativeLabels,
      };
    });

    const manifest = {
      exportedAt: new Date().toISOString(),
      featureSchemaVersion: FEATURE_SCHEMA_VERSION,
      source: 'prediction_validations with matched future outcomes',
      linfaLearnerIds: 'HMAC-SHA256 pseudonymous UUIDs',
      burnLearnerIds: 'application UUIDs; restricted per-learner files',
      linfa: {
        path: 'linfa-performance.csv',
        rows: rows.length,
        learnerCount: byLearner.size,
        sha256: sha256(linfaCsv),
      },
      burnPassingScoreThreshold: PASSING_SCORE_THRESHOLD,
      burnCandidates,
      learners: learnerCounts,
    };
    writeFileSync(
      path.join(outputDirectory, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { flag: 'wx', mode: 0o600 },
    );
    console.log(
      `Exported ${rows.length} outcome-linked feature snapshots from ${byLearner.size} learners to ${outputDirectory}. Burn candidates meeting per-learner sample gates: ${burnCandidates.length}.`,
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown export failure';
  console.error(message);
  process.exitCode = 1;
});
