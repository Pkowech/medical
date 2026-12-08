# Analytics model training and deployment

Backend-to-analytics traffic uses gRPC. Model training runs offline through the `train_model` binary; no gRPC request trains or promotes a model. The legacy HTTP training and UCI benchmark routes return `410 Gone`.

## Shared artifact storage

Set `RUST_ANALYTICS_MODEL_DIR` to a persistent, writable directory. The Compose deployment mounts `analytics_models` at `/var/lib/rust_analytics/models`, which is also the default `LINFA_MODEL_PATH` parent. Keep the trainer and running service pointed at the same mounted volume. The production image includes `/usr/local/bin/train_model` for one-off jobs; run it with the same environment and mounted model volume as the service. Give the job a read-only database credential only when it needs to register a logistic model.

## Burn logistic model

Prepare a headerless CSV with exactly eight finite numeric features followed by a binary label (`0` or `1`). Include at least ten rows and at least two examples of each label. Feature columns must match the Rust gRPC prediction feature extraction order: completed materials, average quiz score (percentage), study time (minutes), difficulty preference, learning style encoding, engagement level, quiz performance, and material interaction.

```sh
/usr/local/bin/train_model <user-uuid> <dataset.csv>
```

The trainer hashes the CSV and uses a seeded, stratified 80/20 holdout (seed `42`). It fits mean/standard-deviation normalization on the training split only, then evaluates accuracy, balanced accuracy, and log loss against the majority-class and smoothed training-prior baselines. A candidate is promoted only if its accuracy meets or beats the majority-class baseline, its balanced accuracy is above 0.5, and its log loss is strictly better than the training-prior baseline. Versioned artifacts and JSON evaluation metadata are written under `RUST_ANALYTICS_MODEL_DIR/logistic_regression/<user-uuid>/`. Promotion updates the `ml_models` registry row only after the candidate passes evaluation; prior versioned artifacts remain available for rollback.

The compatibility RPC `PredictBurnModel` loads the registered logistic artifact and performs inference through Burn's Flex CPU tensor backend. Empty feature lists are supported: Rust extracts the eight features from the user record. Existing v1 and pre-JSON artifacts remain readable without normalization; newly trained v2 artifacts carry the scaler used at training time. Burn currently executes inference; the custom logistic optimizer trains the weights offline.

## Linfa performance model

Prepare a headerless CSV with the same eight feature columns followed by a finite target in `[0, 1]`. Use the same feature order as above. The deterministic trainer uses an 80/20 holdout (seed `42`), learns normalization from the training split, and compares holdout MAE with the training-mean baseline. Promotion requires strictly lower MAE. It writes the model to the supplied path and a neighboring `.metadata.json` containing the input hash, split sizes, seed, feature count, and evaluation scores.

```sh
/usr/local/bin/train_model linfa performance.csv /var/lib/rust_analytics/models/linfa/performance.json
```

Set `LINFA_MODEL_PATH` to that artifact and `LINFA_ENABLED=true` to blend its clamped estimate with the BKT and recent-quiz prediction. `LINFA_WEIGHT` controls its share (default `0.4`, clamped to `[0, 1]`). Linfa v1 artifacts remain readable without a scaler. If Linfa is disabled, missing, or invalid, the gRPC prediction falls back to BKT and quiz history and increments fallback/failure metrics.

## Rollback and audit

The logistic registry stores the active artifact path. Use the version from the candidate metadata to select an earlier artifact:

```sh
/usr/local/bin/train_model rollback <user-uuid> <version>
```

Retain the versioned artifact, its metadata, and the source CSV (or its managed immutable copy) for each production promotion. The SHA-256 in metadata lets operators verify the training input. Linfa promotion writes atomically to the configured path and preserves a metadata sidecar; retain previous artifact versions externally if rollback is required.

## Runtime signals

The Prometheus metrics endpoint exposes Burn prediction/failure counts, Linfa prediction/failure/fallback counts, and successful Polars batch user counts. Alert on sustained model failures or unexpected fallback increases, and monitor artifact mount health and database connectivity separately. The gRPC `ProcessAnalyticsForUsers` response includes per-user Polars summaries and rejects batches over 500 or with malformed UUIDs.

## Scope and validation limits

These gates are minimum operational checks, not evidence of clinical or educational validity. Promotion still requires dataset ownership/privacy review, representative time-based or external validation where appropriate, and an operator review of subgroup performance. Production readiness also depends on running the database-backed gRPC integration checks and observing the service with real deployment data; these cannot be proven by isolated unit tests.
