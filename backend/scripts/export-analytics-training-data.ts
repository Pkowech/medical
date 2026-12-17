import 'dotenv/config';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSeedPrisma } from '../prisma/seeds/seed-db';
import {
  FEATURE_NAMES,
  FEATURE_SCHEMA_VERSION,
  formatTrainingCsv,
  pseudonymousUuid,
  validateFeatureVector,
} from '../src/modules/ai-analytics/utils/training-data-export';

const MINIMUM_BURN_SAMPLES = 100;
const MINIMUM_BURN_CLASS_SAMPLES = 50;

type TrainingRow = Parameters<typeof formatTrainingCsv>[0][number];

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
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
        actualPassed: true,
        actualOutcomeDate: true,
        featureSnapshot: true,
      },
    });

    const rows: TrainingRow[] = [];
    for (const [index, prediction] of predictions.entries()) {
      const features = prediction.featureSnapshot;
      const target = prediction.actualScore;
      if (
        target === null ||
        !Number.isFinite(target) ||
        target < 0 ||
        target > 1
      ) {
        throw new Error(
          `Stored training observation ${index + 1} violates the v5 feature or target schema`,
        );
      }
      try {
        validateFeatureVector(features);
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : 'invalid feature vector';
        throw new Error(
          `Stored training observation ${index + 1} is invalid: ${reason}`,
        );
      }
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          prediction.userId,
        )
      ) {
        throw new Error(
          `Stored training observation ${index + 1} has an invalid learner UUID`,
        );
      }
      rows.push({
        features,
        target,
        actualPassed: prediction.actualPassed,
        outcomeObservedAt: prediction.actualOutcomeDate?.toISOString() ?? null,
        userId: prediction.userId,
        observedAt: prediction.predictionDate.toISOString(),
      });
    }

    const linfaRows = rows.map((row) => ({
      ...row,
      userId: pseudonymousUuid(row.userId, pseudonymKey),
    }));
    const linfaCsv = formatTrainingCsv(linfaRows, 'target');
    writeFileSync(
      path.join(outputDirectory, 'linfa-performance.csv'),
      linfaCsv,
      {
        flag: 'wx',
        mode: 0o600,
      },
    );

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
    const learnerCounts = [...byLearner.entries()].map(
      ([userId, learnerRows]) => {
        const burnCandidatesRows = learnerRows.filter(
          (row): row is TrainingRow & { actualPassed: boolean; outcomeObservedAt: string } =>
            typeof row.actualPassed === 'boolean' &&
            typeof row.outcomeObservedAt === 'string',
        );
        const positiveLabels = burnCandidatesRows.filter(
          (row) => row.actualPassed,
        ).length;
        const negativeLabels = burnCandidatesRows.length - positiveLabels;
        if (
          burnCandidatesRows.length >= MINIMUM_BURN_SAMPLES &&
          positiveLabels >= MINIMUM_BURN_CLASS_SAMPLES &&
          negativeLabels >= MINIMUM_BURN_CLASS_SAMPLES
        ) {
          const csv = formatTrainingCsv(burnCandidatesRows, 'label');
          const relativePath = path.join('burn', `${userId}.csv`);
          writeFileSync(path.join(outputDirectory, relativePath), csv, {
            flag: 'wx',
            mode: 0o600,
          });
          burnCandidates.push({
            userId,
            path: relativePath,
            rows: burnCandidatesRows.length,
            positiveLabels,
            negativeLabels,
            sha256: sha256(csv),
          });
        }
        return {
          groupId: pseudonymousUuid(userId, pseudonymKey),
          rows: learnerRows.length,
          burnLabeledRows: burnCandidatesRows.length,
          positiveLabels,
          negativeLabels,
        };
      },
    );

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
      burnLabelSource: 'observed assessment isPassed outcome',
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
  const message =
    error instanceof Error ? error.message : 'Unknown export failure';
  console.error(message);
  process.exitCode = 1;
});
