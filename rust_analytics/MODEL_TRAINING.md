# Analytics model training and deployment

Backend-to-analytics traffic uses gRPC. Model training runs offline through the `train_model` binary; no gRPC request trains or promotes a model. The legacy HTTP training and UCI benchmark routes return `410 Gone`.

## Training data boundary

Course notes, past papers, and marking keys are learning content; they do not contain the learner activity and outcome pairs expected by the Burn and Linfa predictors. Do not turn the model's eight input features or its labels into synthetic values from question text or answer keys. Burn needs per-learner activity features paired with an observed binary outcome, and Linfa needs the same activity features paired with an observed score in `[0, 1]`. A marking key is an answer reference, not an observed learner score. Use these course files for a separate content search or question practice workflow; validate the performance models with authorized, de-identified learner records and a held-out cohort or time period.

## Collecting outcome-linked training snapshots

The `PredictPerformance` gRPC response carries the exact Linfa v5 feature vector used for its optional Linfa inference, tagged with `feature_schema_version`. Set `ANALYTICS_TRAINING_DATA_CAPTURE=true` on the backend to persist that vector with a prediction. Capture is off by default. Completed topic quizzes link their score and configured pass result to the latest pending prediction for that learner and topic created no later than the attempt’s completion time. The quiz completion timestamp is retained for chronological evaluation, and the unique attempt ID makes repeated quiz-submission events idempotent. After predictions have been matched to observed assessment results, set a stable `ANALYTICS_TRAINING_PSEUDONYM_KEY` of at least 32 characters and export the labeled rows into a new, empty directory:

````sh
pnpm analytics:export-training-data ./restricted-model-data/run-001
```

The exporter writes `linfa-performance.csv` with the observed score as the normalized target and stable HMAC pseudonymous learner UUIDs for group splitting. It writes `burn/<learner-uuid>.csv` only for learners with at least 100 rows and 50 labels in each class. Burn labels use the observed `isPassed` result from each submitted quiz, calculated using that quiz's configured passing score. Per-learner Burn files retain application UUIDs because Burn artifacts are addressed by learner UUID. Burn still applies its stricter chronological split checks; Linfa applies its minimum sample and learner-group checks. `manifest.json` records row counts, pseudonymous Linfa learner groups, schema version, and CSV hashes. Protect the export directory because Burn files contain learner UUIDs and scores; retain the exported data with promoted model metadata as the training-data audit record. Reuse the same pseudonym key for every Linfa export in a model comparison. Apply the Prisma migration before enabling capture.

## Shared artifact storage

Set `RUST_ANALYTICS_MODEL_DIR` to a persistent, writable directory. The Compose deployment mounts `analytics_models` at `/var/lib/rust_analytics/models`, which is also the default `LINFA_MODEL_PATH` parent. Keep the trainer and running service pointed at the same mounted volume. The production image includes `/usr/local/bin/train_model`; run it in an environment that can access the same durable model directory as the service. Give the job a database credential only when it needs to register a logistic model. Burn artifacts and an `active.json` pointer are both stored on the model volume; inference uses the database registry first and falls back to the volume manifest if the registry row or table is unavailable. Linfa uses its active artifact path on that same persistent volume. Changing databases therefore preserves both models only if the volume is retained or copied and the new service uses the same model directory.

The Render deployment must have a persistent disk attached at `/var/lib/rust_analytics/models`; the deploy workflow checks for this mount before updating the service image. After deployment, the readiness gate requires a verified active Linfa artifact whenever Linfa is enabled; set `LINFA_ENABLED=false` only when intentionally operating without Linfa. Burn remains user-specific, so the gate rejects corrupt active Burn pointers but does not require a Burn artifact for every user. Render does not expose a service disk to one-off jobs, so do not train or promote models in a Render one-off job. Run training where the durable model directory is mounted, or use a deployment-specific process that writes and promotes artifacts on the service disk. Render's persistent disk belongs to one service instance, so keep the Rust Analytics service at one instance and account for brief downtime during deploys. The Render disk must remain attached when replacing the database or moving the service, and any model migration between services must copy the complete model directory before switching traffic.

Configure the backend's `ANALYTICS_GRPC_URL` (or `RUST_ANALYTICS_GRPC_URL`) to the Rust Analytics service's internal hostname and gRPC port from Render's Connect panel, such as `<internal-hostname>:50051`. Keep both services in the same Render workspace and region, and set the same `RUST_ANALYTICS_API_KEY` on both services. Do not point the backend at the public `.onrender.com` hostname for gRPC; production backend startup rejects that public target. Render private networking supports service-to-service traffic over arbitrary ports and protocols, while the public `onrender.com` address is intended for public web traffic. Keep `/health`, `/ready`, and `/metrics` on the HTTP listener for service operations; application requests from the backend use gRPC. The legacy business HTTP routes are disabled by default; set `RUST_ANALYTICS_LEGACY_HTTP_API=true` only during a controlled migration that still has a caller using them.

Every backend gRPC call receives a transport deadline capped by `RUST_GRPC_MAX_CALL_MS` (default `30000`, allowed range `100`â€“`120000` ms); individual analytics operations may apply shorter RxJS timeouts. BKT updates are retried only when the caller provides a stable `event_id`, which Rust uses to deduplicate updates. Without an event ID the backend makes one attempt, because a timeout cannot prove that Rust did not commit the state change.

## Burn logistic model

Prepare a CSV with finite numeric feature values, a binary label (`0` or `1`), and an RFC 3339 `observed_at` timestamp. The exact ordered header is `completed_materials,average_score,study_time,difficulty_preference,learning_style,engagement_level,quiz_performance,material_interaction,label,observed_at`. Use non-negative counts and study minutes; `average_score` and `quiz_performance` must be percentages in `[0, 100]`; `difficulty_preference`, `learning_style`, `engagement_level`, and `material_interaction` must be in `[0, 1]`. Sort rows by timestamp ascending. Include at least 100 rows and 50 examples of each label; the latest 20% must contain at least ten examples of each class, and the first 80% at least twenty. When user preference JSON contains numeric `difficultyPreference` and `learningStyle` values, both must use the same `[0, 1]` encoding as training; absent or invalid values use `0.5` at inference. Categorical profile labels are not implicitly converted to numeric values.

````sh
/usr/local/bin/train_model <user-uuid> <dataset.csv>
# with DATABASE_URL unset, this saves a validated, inactive candidate
/usr/local/bin/train_model promote <user-uuid> <version>
```

The exporter records each quiz attempt’s completion time and only links predictions made by then. Burn’s observed_at therefore orders its chronological 80/20 holdout by outcome time, training on earlier observations and evaluating on the latest outcomes. The trainer hashes the CSV. It fits mean/standard-deviation normalization on the training split only, then evaluates accuracy, balanced accuracy, and log loss against the majority-class and smoothed training-prior baselines. A candidate is promoted only if its accuracy meets or beats the majority-class baseline, its balanced accuracy is above 0.5, and its log loss is strictly better than the training-prior baseline. Newly trained v3 artifacts store the exact feature names and scaler; each has a matching JSON evaluation sidecar with hashes for both the training CSV and model artifact, the `chronological_80_20_v1` split strategy, split metrics, feature schema, and prior active path. Runtime loading verifies the artifact checksum against this sidecar; a missing or mismatched v3 sidecar makes the model unavailable. Existing v1 and v2 artifacts remain readable without checksum sidecars. Artifacts are written under `RUST_ANALYTICS_MODEL_DIR/logistic_regression/<user-uuid>/`. If `DATABASE_URL` is unset, the trainer saves a validated candidate and sidecar without registering it; use `train_model promote <user-uuid> <version>` from an environment with the artifact on the durable model volume and a migrated database to activate it. Promotion verifies the artifact checksum, revalidates candidate metadata and evaluation gates, and probes inference before updating the `ml_models` registry row; rollback likewise probes the selected artifact before updating the registry. Prior versioned artifacts remain available for rollback.

The compatibility RPC `PredictBurnModel` loads the registered logistic artifact and performs inference through Burn's Flex CPU tensor backend. Empty feature lists are supported: Rust extracts the eight features from the user record. Existing v1 and pre-JSON artifacts remain readable without normalization; v2 artifacts carry scaling metadata, and newly trained v3 artifacts also bind the scaler to the named eight-feature schema. Burn currently executes inference; the custom logistic optimizer trains the weights offline.

## Linfa performance model

Prepare a CSV with the same eight ordered feature names followed by `target,user_id`. The gRPC `GetUserFeatureVector` returns the v5 vector and a `feature_schema_version` field so data collectors can verify the input semantics. `average_score` is the learner's all-time completed-quiz mean; `quiz_performance` is the mean of the five most recent completed quizzes, so the v5 inputs do not contain the duplicated score column used by v4. Compute both from activity available before the target outcome. Use non-negative counts and study minutes; both score fields must be percentages in `[0, 100]`; `difficulty_preference`, `learning_style`, `engagement_level`, and `material_interaction` must be in `[0, 1]`. Keep preference values consistent with the numeric `[0, 1]` values stored in `users.preferences`; absent or invalid preference values use `0.5` at inference. Categorical profile labels are not converted to numeric values. `user_id` must be a valid learner UUID. Include at least 100 rows from at least 25 distinct learners; every learner's rows stay together in the deterministic 80/20 grouped holdout (seed `42`), preventing learner leakage between training and validation and ensuring at least five held-out learners. Targets must be finite and in `[0, 1]`. The trainer compares learner-macro holdout MAE with the training-mean baseline using `[0, 1]`-clamped predictions, matching the value the gRPC serving path blends into its response. It first computes each held-out learner's mean absolute error, then gives each learner equal weight in the aggregate so high-activity learners do not dominate promotion. Promotion requires strictly lower learner-macro MAE. Metadata records the v5 feature schema, grouped split strategy, `learner_macro_mae_v1` metric, clamped-output semantics, number of held-out learners, and SHA-256 checksum of the artifact. It writes a versioned v5 artifact and matching metadata, then atomically publishes a single active manifest that points to that immutable artifact. Inference and readiness resolve the manifest and verify the v4/v5 checksum; existing v1â€“v4 artifacts remain readable with their historical feature semantics. The prior legacy active file is archived on first promotion, and versioned files are retained for rollback:

````sh
/usr/local/bin/train_model linfa performance.csv /var/lib/rust_analytics/models/linfa/performance.json
```

Roll back by using a version listed in the sibling versioned artifact filename. Rollback atomically switches the same active manifest:

````sh
/usr/local/bin/train_model linfa-rollback /var/lib/rust_analytics/models/linfa/performance.json <version>
```

Set `LINFA_MODEL_PATH` to the active artifact slot and `LINFA_ENABLED=true` to blend its clamped estimate with the BKT and recent-quiz prediction. `LINFA_WEIGHT` controls its share (default `0.4`, clamped to `[0, 1]`). If the sibling `<stem>.active.json` manifest is absent, the configured path is treated as a legacy active artifact. Linfa v1 artifacts remain readable without a scaler. If Linfa is disabled, missing, or invalid, the gRPC prediction falls back to BKT and quiz history and increments fallback/failure metrics.

## Repairing a Burn pointer after promotion failure

Burn promotion updates the active ml_models row and then publishes the model-volume pointer. If the command reports that pointer publication failed after registration, the database row is already active and serving can use it while the artifact path remains valid. Restore database-to-volume portability by running the snapshot command from an environment with the active database and the service's persistent model volume mounted:

```sh
/usr/local/bin/train_model snapshot-active
```

The command stages each active registry artifact and republishes its user pointer. It fails if an active artifact is missing or unreadable; restore the source artifact before retrying. Do not replace the database or detach the disk until snapshot-active succeeds. Keep its output with the model migration record.

## Rollback and audit

The logistic registry stores the active artifact path. Use the version from the candidate metadata to select an earlier artifact. Linfa keeps immutable versioned artifacts alongside its active file and accepts the version in its rollback command above.

## Database changes and model-volume continuity

Treat `RUST_ANALYTICS_MODEL_DIR` as the durable model store. Each promoted Burn model has a per-user `logistic_regression/<user-uuid>/active.json` pointer on that volume in addition to its `ml_models` row. Inference prefers the DB row and falls back to this pointer if the row/table is unavailable or the registered path is stale. Linfa resolves its active artifact from `LINFA_MODEL_PATH` on the same volume. Before migrating a database, run `/usr/local/bin/train_model snapshot-active` with the source database and the shared model volume mounted; this stages legacy artifacts and metadata sidecars onto the volume when needed, then writes portable pointers for active models. When moving to another database or service, retain or copy the entire model directory, keep both path variables pointed at it, and preserve user UUIDs. The destination database still needs the analytics schema and user history for feature extraction; moving model files alone does not move learner data.

The environment-gated gRPC integration test `test_rust_analytics_burn_uses_volume_manifest_without_registry_row` uses `RUST_ANALYTICS_BURN_VOLUME_ONLY_USER_ID`. Point it at a valid UUID that has an `active.json` model-volume manifest but no active `ml_models` row; it sends explicit features so the test does not depend on user-history tables.

````sh
/usr/local/bin/train_model rollback <user-uuid> <version>
```

Retain the versioned artifact, its metadata, and the source CSV (or its managed immutable copy) for each production promotion. The SHA-256 in metadata lets operators verify the training input.

## Runtime signals

The service emits JSON tracing logs; set `RUST_LOG` to control verbosity. gRPC requests receive spans tagged with the RPC path and span-close timing. Database connection logs never print the connection URL. The Prometheus metrics endpoint exposes Burn prediction/failure counts, Linfa inference/failure/fallback counts, Linfa predictions actually blended into the final score, and successful Polars batch user counts. `linfa_prediction_total` measures successful inference; `linfa_prediction_blended_total` increments only when `LINFA_WEIGHT` is above zero and the result contributes to the response. Alert on sustained model failures or unexpected fallback increases, and monitor artifact mount health and database connectivity separately. The unauthenticated `/ready` endpoint reports database readiness, Linfa artifact state (`available`, `missing`, `invalid`, or `disabled`) and its active artifact version, the number of loadable Burn artifacts on the model volume, and the number of active Burn pointers whose artifact fails loading or integrity checks. A checksum-mismatched Burn v3 sidecar makes its model invalid and unavailable; checksum-free v1/v2 models remain supported. A ready status means the database is reachable; inspect the model fields separately because both inference paths support fallback behavior. The gRPC `ProcessAnalyticsForUsers` response includes per-user Polars summaries and rejects batches over 500 or with malformed UUIDs.

Set `BKT_STRENGTH_THRESHOLD` and `BKT_WEAKNESS_THRESHOLD` as finite probabilities in `[0, 1]`; strength must exceed weakness. Set `LINFA_ENABLED` to `true`/`false`, `1`/`0`, or `yes`/`no`, and `LINFA_WEIGHT` to a finite value in `[0, 1]`. Invalid values fail service startup instead of silently changing model behavior. Defaults are BKT thresholds `0.75` and `0.6`, with Linfa enabled and a blend weight of `0.4`.

## Scope and validation limits

These gates are minimum operational checks, not evidence of clinical or educational validity. Promotion still requires dataset ownership/privacy review, representative time-based or external validation where appropriate, and an operator review of subgroup performance. Production readiness also depends on running the database-backed gRPC integration checks and observing the service with real deployment data; these cannot be proven by isolated unit tests.
