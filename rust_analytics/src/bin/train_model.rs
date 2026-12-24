use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    env,
    error::Error,
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const FEATURE_COUNT: usize =
    rust_analytics::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES.len();
const MINIMUM_LOGISTIC_CLASS_SAMPLES: usize = 50;
const MINIMUM_LOGISTIC_TRAINING_CLASS_SAMPLES: usize = 20;
const MINIMUM_LOGISTIC_VALIDATION_CLASS_SAMPLES: usize = 10;
const MINIMUM_LINFA_SAMPLES: usize = 100;
const MINIMUM_LINFA_GROUPS: usize = 25;
const MINIMUM_LINFA_VALIDATION_GROUPS: usize = 5;
const SEED: u64 = 42;

#[derive(Serialize, serde::Deserialize)]
struct ArtifactMetadata {
    model_id: String,
    version: String,
    training_data_sha256: String,
    #[serde(default)]
    artifact_sha256: String,
    algorithm: String,
    #[serde(default)]
    split_strategy: String,
    seed: u64,
    training_samples: usize,
    validation_samples: usize,
    validation_accuracy: f64,
    majority_class_baseline_accuracy: f64,
    balanced_accuracy: f64,
    validation_log_loss: f64,
    training_prior_log_loss: f64,
    feature_count: usize,
    feature_names: Vec<String>,
    previous_active_artifact: Option<String>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = env::args().collect();
    if args.len() == 4 && args[1] == "linfa" {
        return train_linfa_model(&args[2], &args[3]);
    }
    if args.len() == 4 && args[1] == "linfa-rollback" {
        return rollback_linfa_model(&args[2], &args[3]);
    }
    if args.len() == 4 && args[1] == "rollback" {
        return rollback_model(&args[2], &args[3]).await;
    }
    if args.len() == 2 && args[1] == "snapshot-active" {
        return snapshot_active_burn_models().await;
    }
    if args.len() == 4 && args[1] == "promote" {
        return promote_burn_candidate(&args[2], &args[3]).await;
    }
    if args.len() != 3 {
        return Err("Usage: cargo run --bin train_model -- <user-uuid> <schema-validated-csv> | promote <user-uuid> <version> | linfa <schema-validated-csv> <artifact-path> | linfa-rollback <active-artifact-path> <version> | rollback <user-uuid> <version> | snapshot-active".into());
    }
    let user_id = uuid::Uuid::parse_str(&args[1])?.to_string();
    let dataset = fs::read(&args[2])?;
    let training_data_sha256 = format!("{:x}", Sha256::digest(&dataset));
    let mut reader = csv::ReaderBuilder::new()
        .has_headers(true)
        .from_reader(dataset.as_slice());
    validate_csv_headers(reader.headers()?, "label", &["observed_at"])?;
    let rows = reader.records().collect::<Result<Vec<_>, _>>()?;

    let mut features = Vec::with_capacity(rows.len());
    let mut labels = Vec::with_capacity(rows.len());
    let mut timestamps = Vec::with_capacity(rows.len());
    for (line, row) in rows.iter().enumerate() {
        if row.len() != FEATURE_COUNT + 2 {
            return Err(format!(
                "row {} must contain {FEATURE_COUNT} features, one binary label, and observed_at",
                line + 1
            )
            .into());
        }
        let values = row
            .iter()
            .take(FEATURE_COUNT)
            .map(str::parse::<f32>)
            .collect::<Result<Vec<_>, _>>()?;
        let model_features = values
            .iter()
            .map(|value| f64::from(*value))
            .collect::<Vec<_>>();
        rust_analytics::modules::analytics::core::feature_extraction::validate_model_features(
            &model_features,
        )
        .map_err(|error| format!("row {} has invalid model features: {error}", line + 1))?;
        let label = row
            .get(FEATURE_COUNT)
            .ok_or("missing binary label")?
            .parse::<f32>()?;
        let observed_at = row
            .get(FEATURE_COUNT + 1)
            .ok_or("missing observed_at timestamp")?;
        let timestamp = chrono::DateTime::parse_from_rfc3339(observed_at).map_err(|error| {
            format!(
                "row {} has an invalid observed_at timestamp: {error}",
                line + 1
            )
        })?;
        if !label.is_finite()
            || !(label == 0.0 || label == 1.0)
            || values.iter().any(|v| !v.is_finite())
        {
            return Err(format!(
                "row {} contains a non-finite feature or non-binary label",
                line + 1
            )
            .into());
        }
        if timestamps
            .last()
            .is_some_and(|previous| timestamp < *previous)
        {
            return Err(format!(
                "row {} is out of chronological order; sort the CSV by observed_at ascending",
                line + 1
            )
            .into());
        }
        timestamps.push(timestamp);
        features.push(values[..FEATURE_COUNT].to_vec());
        labels.push(label);
    }
    if features.len() < MINIMUM_LOGISTIC_CLASS_SAMPLES * 2 {
        return Err(format!(
            "At least {} labeled examples are required",
            MINIMUM_LOGISTIC_CLASS_SAMPLES * 2
        )
        .into());
    }

    let class_counts = labels.iter().fold([0usize; 2], |mut counts, label| {
        counts[*label as usize] += 1;
        counts
    });
    if class_counts
        .iter()
        .any(|count| *count < MINIMUM_LOGISTIC_CLASS_SAMPLES)
    {
        return Err(format!("At least {MINIMUM_LOGISTIC_CLASS_SAMPLES} examples of each outcome are required for reliable chronological evaluation").into());
    }
    let (train, valid) = chronological_holdout_indices(&labels).map_err(std::io::Error::other)?;
    let (raw_train_x, train_y): (Vec<_>, Vec<_>) = train
        .iter()
        .map(|&i| (features[i].clone(), labels[i]))
        .unzip();
    let (feature_means, feature_scales) = fit_scaler(&raw_train_x);
    let train_x = raw_train_x
        .iter()
        .map(|row| normalize_features(row, &feature_means, &feature_scales))
        .collect();
    let (weights, bias) =
        rust_analytics::modules::analytics::models::logistic_model::train_linear_model(
            train_x,
            train_y.clone(),
            2000,
            0.05,
        )
        .ok_or("Model training rejected the dataset")?;

    let evaluation_artifact =
        rust_analytics::modules::analytics::models::logistic_model::SavedLogisticModel {
            model_version:
                rust_analytics::modules::analytics::models::logistic_model::LOGISTIC_MODEL_VERSION
                    .to_string(),
            feature_count: FEATURE_COUNT,
            weights: weights.clone(),
            bias,
            feature_means: feature_means.clone(),
            feature_scales: feature_scales.clone(),
            feature_names:
                rust_analytics::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES
                    .iter()
                    .map(|name| (*name).to_string())
                    .collect(),
        };
    let validation_features = valid
        .iter()
        .map(|&index| features[index].clone())
        .collect::<Vec<_>>();
    let validation_predictions =
        rust_analytics::modules::analytics::models::logistic_model::predict_batch_with_artifact(
            &validation_features,
            &evaluation_artifact,
        )
        .map_err(std::io::Error::other)?;

    let mut correct = 0usize;
    let mut log_loss = 0.0f64;
    let mut positives = 0usize;
    let (mut true_positive, mut true_negative, mut false_positive, mut false_negative) =
        (0usize, 0usize, 0usize, 0usize);
    for (&i, prediction) in valid.iter().zip(validation_predictions) {
        let p = f64::from(prediction).clamp(1e-7, 1.0 - 1e-7);
        let y = labels[i];
        positives += usize::from(y == 1.0);
        let predicted_positive = p >= 0.5;
        correct += usize::from(predicted_positive == (y == 1.0));
        match (predicted_positive, y == 1.0) {
            (true, true) => true_positive += 1,
            (false, false) => true_negative += 1,
            (true, false) => false_positive += 1,
            (false, true) => false_negative += 1,
        }
        log_loss -= if y == 1.0 { p.ln() } else { (1.0 - p).ln() };
    }
    let accuracy = correct as f64 / valid.len() as f64;
    let majority = positives.max(valid.len() - positives) as f64 / valid.len() as f64;
    let sensitivity = true_positive as f64 / (true_positive + false_negative).max(1) as f64;
    let specificity = true_negative as f64 / (true_negative + false_positive).max(1) as f64;
    let balanced_accuracy = (sensitivity + specificity) / 2.0;
    let training_positive_count = train_y.iter().filter(|label| **label == 1.0).count();
    let prior_probability = (training_positive_count as f64 + 1.0) / (train_y.len() as f64 + 2.0);
    let prior_log_loss = valid
        .iter()
        .map(|&index| {
            let p = if labels[index] == 1.0 {
                prior_probability
            } else {
                1.0 - prior_probability
            };
            -p.ln()
        })
        .sum::<f64>()
        / valid.len() as f64;
    let validation_log_loss = log_loss / valid.len() as f64;
    let timestamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let version = format!("{timestamp}-seed{SEED}-{}", std::process::id());
    let directory = rust_analytics::config::model_paths::model_root()
        .join("logistic_regression")
        .join(&user_id);
    fs::create_dir_all(&directory)?;
    let artifact_path = directory.join(format!("{version}.mdl"));
    let temp_path = directory.join(format!(".{version}.mdl.tmp"));
    rust_analytics::modules::analytics::models::logistic_model::save_model_with_scaling(
        temp_path.to_str().ok_or("invalid artifact path")?,
        &weights,
        bias,
        &feature_means,
        &feature_scales,
    )?;
    fs::rename(&temp_path, &artifact_path)?;
    let artifact_sha256 = format!("{:x}", Sha256::digest(fs::read(&artifact_path)?));

    let mut metadata = ArtifactMetadata {
        model_id: user_id.clone(),
        version: version.clone(),
        training_data_sha256,
        artifact_sha256,
        algorithm: "logistic_regression_sgd".to_string(),
        split_strategy: "chronological_80_20_v1".to_string(),
        seed: SEED,
        training_samples: train.len(),
        validation_samples: valid.len(),
        validation_accuracy: accuracy,
        majority_class_baseline_accuracy: majority,
        balanced_accuracy,
        validation_log_loss,
        training_prior_log_loss: prior_log_loss,
        feature_count: FEATURE_COUNT,
        feature_names:
            rust_analytics::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES
                .iter()
                .map(|name| (*name).to_string())
                .collect(),
        previous_active_artifact: None,
    };
    let metadata_path = directory.join(format!("{version}.json"));
    let metadata_tmp = directory.join(format!(".{version}.json.tmp"));
    fs::write(&metadata_tmp, serde_json::to_vec_pretty(&metadata)?)?;
    atomic_replace(&metadata_tmp, &metadata_path)?;

    println!("Candidate saved at {}", artifact_path.display());
    println!(
        "Validation accuracy: {accuracy:.3}; majority baseline: {majority:.3}; balanced accuracy: {balanced_accuracy:.3}; log loss: {validation_log_loss:.4}; prior log loss: {prior_log_loss:.4}"
    );
    if accuracy < majority || balanced_accuracy <= 0.5 || validation_log_loss >= prior_log_loss {
        return Err("Candidate did not beat the accuracy, balanced-accuracy, and training-prior log-loss gates; it was not promoted".into());
    }

    let database_url = env::var("DATABASE_URL")
        .ok()
        .filter(|url| !url.trim().is_empty());
    let Some(database_url) = database_url else {
        println!("Candidate passed evaluation and is saved at {}. It is not registered or active; set DATABASE_URL and run `train_model promote {} {}` to promote it.", artifact_path.display(), user_id, version);
        return Ok(());
    };
    let pool = sqlx::PgPool::connect(&database_url).await?;
    metadata.previous_active_artifact = sqlx::query_scalar::<_, String>(
        r#"SELECT path FROM ml_models WHERE id = $1 AND "type" = $2 AND is_active = TRUE"#,
    )
    .bind(&user_id)
    .bind("logistic_regression")
    .fetch_optional(&pool)
    .await?;
    fs::write(&metadata_tmp, serde_json::to_vec_pretty(&metadata)?)?;
    atomic_replace(&metadata_tmp, &metadata_path)?;

    let registered = sqlx::query(
        r#"
        INSERT INTO ml_models
            (id, name, version, "type", path, training_data_path, metrics,
             trained_at, is_active, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, NULL, $6, NOW(), TRUE, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            version = EXCLUDED.version,
            "type" = EXCLUDED."type",
            path = EXCLUDED.path,
            training_data_path = EXCLUDED.training_data_path,
            metrics = EXCLUDED.metrics,
            trained_at = NOW(),
            is_active = TRUE,
            updated_at = NOW()
        "#,
    )
    .bind(&user_id)
    .bind(format!("trained_model_{user_id}"))
    .bind(&version)
    .bind("logistic_regression")
    .bind(artifact_path.to_string_lossy().to_string())
    .bind(serde_json::to_value(&metadata)?)
    .execute(&pool)
    .await;
    if let Err(error) = registered {
        return Err(format!("Failed to register promoted model: {error}").into());
    }
    rust_analytics::config::model_paths::publish_burn_model(&user_id, &version, &artifact_path)?;
    println!("Promoted version {version}; the previous versioned artifact remains available for rollback.");
    Ok(())
}

fn validate_burn_candidate_metadata(
    metadata: &ArtifactMetadata,
    user_id: &str,
    version: &str,
) -> Result<(), String> {
    let expected_features =
        rust_analytics::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES
            .iter()
            .map(|name| (*name).to_string())
            .collect::<Vec<_>>();
    let valid_hash = metadata.training_data_sha256.len() == 64
        && metadata
            .training_data_sha256
            .chars()
            .all(|character| character.is_ascii_hexdigit());
    let valid_artifact_hash = metadata.artifact_sha256.len() == 64
        && metadata
            .artifact_sha256
            .chars()
            .all(|character| character.is_ascii_hexdigit());
    let finite_metrics = [
        metadata.validation_accuracy,
        metadata.majority_class_baseline_accuracy,
        metadata.balanced_accuracy,
        metadata.validation_log_loss,
        metadata.training_prior_log_loss,
    ]
    .iter()
    .all(|value| value.is_finite());
    if metadata.model_id != user_id
        || metadata.version != version
        || metadata.algorithm != "logistic_regression_sgd"
        || metadata.split_strategy != "chronological_80_20_v1"
        || metadata.feature_count != FEATURE_COUNT
        || metadata.feature_names != expected_features
        || metadata.training_samples < MINIMUM_LOGISTIC_CLASS_SAMPLES * 2
        || metadata.validation_samples == 0
        || !valid_hash
        || !valid_artifact_hash
        || !finite_metrics
        || !(0.0..=1.0).contains(&metadata.validation_accuracy)
        || !(0.0..=1.0).contains(&metadata.majority_class_baseline_accuracy)
        || !(0.0..=1.0).contains(&metadata.balanced_accuracy)
        || metadata.validation_log_loss < 0.0
        || metadata.training_prior_log_loss <= 0.0
        || metadata.validation_accuracy < metadata.majority_class_baseline_accuracy
        || metadata.balanced_accuracy <= 0.5
        || metadata.validation_log_loss >= metadata.training_prior_log_loss
    {
        return Err(
            "Burn candidate metadata is invalid or its evaluation gates did not pass".to_string(),
        );
    }
    Ok(())
}

async fn promote_burn_candidate(user_id: &str, version: &str) -> Result<(), Box<dyn Error>> {
    let user_id = uuid::Uuid::parse_str(user_id)?.to_string();
    if version.is_empty()
        || !version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Burn model version contains unsupported characters".into());
    }
    let model_root = rust_analytics::config::model_paths::model_root().canonicalize()?;
    let model_dir = model_root.join("logistic_regression").join(&user_id);
    let artifact_path = model_dir.join(format!("{version}.mdl")).canonicalize()?;
    if !artifact_path.starts_with(&model_root) || !artifact_path.is_file() {
        return Err("Burn candidate artifact must be a file inside the model volume".into());
    }
    let metadata_path = model_dir.join(format!("{version}.json")).canonicalize()?;
    if !metadata_path.starts_with(&model_root) || !metadata_path.is_file() {
        return Err("Burn candidate metadata must be a file inside the model volume".into());
    }
    let mut metadata: ArtifactMetadata = serde_json::from_slice(&fs::read(&metadata_path)?)?;
    validate_burn_candidate_metadata(&metadata, &user_id, version)?;
    let actual_artifact_sha256 = format!("{:x}", Sha256::digest(fs::read(&artifact_path)?));
    if actual_artifact_sha256 != metadata.artifact_sha256 {
        return Err(
            "Burn candidate artifact checksum does not match its evaluation metadata".into(),
        );
    }
    let artifact_path_str = artifact_path
        .to_str()
        .ok_or("Burn candidate path is not valid UTF-8")?;
    rust_analytics::modules::analytics::models::logistic_model::predict_with_saved_model(
        vec![0.0; FEATURE_COUNT],
        artifact_path_str,
    )
    .map_err(|error| format!("Burn candidate artifact failed its inference check: {error}"))?;

    let database_url = env::var("DATABASE_URL")?;
    let pool = sqlx::PgPool::connect(&database_url).await?;
    metadata.previous_active_artifact = sqlx::query_scalar::<_, String>(
        r#"SELECT path FROM ml_models WHERE id = $1 AND "type" = $2 AND is_active = TRUE"#,
    )
    .bind(&user_id)
    .bind("logistic_regression")
    .fetch_optional(&pool)
    .await?;
    let metadata_tmp = model_dir.join(format!(".{version}.json.tmp"));
    fs::write(&metadata_tmp, serde_json::to_vec_pretty(&metadata)?)?;
    atomic_replace(&metadata_tmp, &metadata_path)?;

    let registered = sqlx::query(
        r#"
        INSERT INTO ml_models
            (id, name, version, "type", path, training_data_path, metrics,
             trained_at, is_active, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, NULL, $6, NOW(), TRUE, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name,
            version = EXCLUDED.version,
            "type" = EXCLUDED."type",
            path = EXCLUDED.path,
            training_data_path = EXCLUDED.training_data_path,
            metrics = EXCLUDED.metrics,
            trained_at = NOW(),
            is_active = TRUE,
            updated_at = NOW()
        "#,
    )
    .bind(&user_id)
    .bind(format!("trained_model_{user_id}"))
    .bind(version)
    .bind("logistic_regression")
    .bind(artifact_path.to_string_lossy().to_string())
    .bind(serde_json::to_value(&metadata)?)
    .execute(&pool)
    .await?;
    if registered.rows_affected() != 1 {
        return Err("Burn candidate was not registered".into());
    }
    rust_analytics::config::model_paths::publish_burn_model(&user_id, version, &artifact_path)?;
    println!("Promoted Burn candidate {version} for user {user_id}.");
    Ok(())
}

fn chronological_holdout_indices(labels: &[f32]) -> Result<(Vec<usize>, Vec<usize>), String> {
    if labels.len() < MINIMUM_LOGISTIC_CLASS_SAMPLES * 2 {
        return Err("Chronological evaluation requires at least 100 labeled rows".to_string());
    }
    let split = labels.len() * 4 / 5;
    let training_counts = labels[..split]
        .iter()
        .fold([0usize; 2], |mut counts, label| {
            counts[*label as usize] += 1;
            counts
        });
    let validation_counts = labels[split..]
        .iter()
        .fold([0usize; 2], |mut counts, label| {
            counts[*label as usize] += 1;
            counts
        });
    if training_counts
        .iter()
        .any(|count| *count < MINIMUM_LOGISTIC_TRAINING_CLASS_SAMPLES)
        || validation_counts
            .iter()
            .any(|count| *count < MINIMUM_LOGISTIC_VALIDATION_CLASS_SAMPLES)
    {
        return Err(format!(
            "Chronological holdout requires at least {MINIMUM_LOGISTIC_TRAINING_CLASS_SAMPLES} training and {MINIMUM_LOGISTIC_VALIDATION_CLASS_SAMPLES} validation examples of each outcome"
        ));
    }
    Ok(((0..split).collect(), (split..labels.len()).collect()))
}

fn fit_scaler(rows: &[Vec<f32>]) -> (Vec<f32>, Vec<f32>) {
    let feature_count = rows.first().map_or(0, Vec::len);
    let mut means = vec![0.0_f64; feature_count];
    for row in rows {
        for (mean, value) in means.iter_mut().zip(row) {
            *mean += f64::from(*value) / rows.len() as f64;
        }
    }
    let scales = (0..feature_count)
        .map(|index| {
            let variance = rows
                .iter()
                .map(|row| (f64::from(row[index]) - means[index]).powi(2))
                .sum::<f64>()
                / rows.len() as f64;
            let scale = variance.sqrt();
            if scale.is_finite() && scale > 1e-6 {
                scale as f32
            } else {
                1.0
            }
        })
        .collect();
    (means.into_iter().map(|mean| mean as f32).collect(), scales)
}

fn normalize_features(row: &[f32], means: &[f32], scales: &[f32]) -> Vec<f32> {
    row.iter()
        .zip(means)
        .zip(scales)
        .map(|((value, mean), scale)| (value - mean) / scale)
        .collect()
}

fn validate_csv_headers(
    headers: &csv::StringRecord,
    target: &str,
    metadata_columns: &[&str],
) -> Result<(), String> {
    let mut expected =
        rust_analytics::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES.to_vec();
    expected.push(target);
    expected.extend_from_slice(metadata_columns);
    if headers.len() != expected.len()
        || headers
            .iter()
            .zip(expected.iter())
            .any(|(actual, expected)| actual != *expected)
    {
        return Err(format!(
            "CSV header must contain these columns in order: {}",
            expected.join(", ")
        ));
    }
    Ok(())
}

fn grouped_holdout_indices(
    user_ids: &[String],
    seed: u64,
) -> Result<(Vec<usize>, Vec<usize>), String> {
    use rand::{seq::SliceRandom, SeedableRng};

    let mut unique_users = user_ids
        .iter()
        .cloned()
        .collect::<std::collections::HashSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    unique_users.sort();
    if unique_users.len() < MINIMUM_LINFA_GROUPS {
        return Err(format!(
            "Linfa grouped evaluation requires at least {MINIMUM_LINFA_GROUPS} distinct learners"
        ));
    }

    unique_users.shuffle(&mut rand::rngs::StdRng::seed_from_u64(seed));
    let validation_user_count = (unique_users.len() / 5).max(1);
    let validation_users = unique_users[..validation_user_count]
        .iter()
        .cloned()
        .collect::<std::collections::HashSet<_>>();
    let mut training_indices = Vec::new();
    let mut validation_indices = Vec::new();
    for (index, user_id) in user_ids.iter().enumerate() {
        if validation_users.contains(user_id) {
            validation_indices.push(index);
        } else {
            training_indices.push(index);
        }
    }
    Ok((training_indices, validation_indices))
}

/// Train an offline global Linfa performance model from eight numeric features
/// and a continuous target in [0, 1]. Its holdout keeps each learner entirely
/// in one split. The artifact is promoted only when holdout MAE strictly beats
/// the training-set mean baseline.
fn train_linfa_model(csv_path: &str, artifact_path: &str) -> Result<(), Box<dyn Error>> {
    use ndarray::{Array1, Array2};
    const SEED: u64 = 42;
    let bytes = fs::read(csv_path)?;
    let mut reader = csv::ReaderBuilder::new()
        .has_headers(true)
        .from_reader(bytes.as_slice());
    validate_csv_headers(reader.headers()?, "target", &["user_id"])?;
    let rows = reader.records().collect::<Result<Vec<_>, _>>()?;
    if rows.len() < MINIMUM_LINFA_SAMPLES {
        return Err(format!("Linfa training requires at least {MINIMUM_LINFA_SAMPLES} labeled rows for a useful holdout" ).into());
    }

    let mut x_rows = Vec::with_capacity(rows.len());
    let mut targets = Vec::with_capacity(rows.len());
    let mut user_ids = Vec::with_capacity(rows.len());
    for (index, row) in rows.iter().enumerate() {
        if row.len() != FEATURE_COUNT + 2 {
            return Err(format!(
                "row {} must contain {FEATURE_COUNT} features, one target, and one user_id",
                index + 1
            )
            .into());
        }
        let values = row
            .iter()
            .take(FEATURE_COUNT + 1)
            .map(str::parse::<f64>)
            .collect::<Result<Vec<_>, _>>()?;
        rust_analytics::modules::analytics::core::feature_extraction::validate_model_features(
            &values[..FEATURE_COUNT],
        )
        .map_err(|error| format!("row {} has invalid model features: {error}", index + 1))?;
        let target = values[FEATURE_COUNT];
        if values.iter().any(|value| !value.is_finite()) || !(0.0..=1.0).contains(&target) {
            return Err(format!(
                "row {} contains non-finite values or a target outside [0, 1]",
                index + 1
            )
            .into());
        }
        x_rows.push(values[..FEATURE_COUNT].to_vec());
        targets.push(target);
        let user_id = row.get(FEATURE_COUNT + 1).unwrap_or_default();
        user_ids.push(
            uuid::Uuid::parse_str(user_id)
                .map_err(|error| format!("row {} has an invalid user_id: {error}", index + 1))?
                .to_string(),
        );
    }

    let (training_indices, validation_indices) =
        grouped_holdout_indices(&user_ids, SEED).map_err(std::io::Error::other)?;
    if training_indices.len() < MINIMUM_LINFA_SAMPLES * 4 / 5
        || validation_indices.len() < MINIMUM_LINFA_SAMPLES / 5
    {
        return Err(format!(
            "Grouped learner holdout needs at least {} training and {} validation rows",
            MINIMUM_LINFA_SAMPLES * 4 / 5,
            MINIMUM_LINFA_SAMPLES / 5
        )
        .into());
    }
    let training_x = Array2::from_shape_vec(
        (training_indices.len(), FEATURE_COUNT),
        training_indices
            .iter()
            .flat_map(|&i| x_rows[i].iter().copied())
            .collect(),
    )?;
    let training_y = Array1::from_iter(training_indices.iter().map(|&i| targets[i]));
    let model =
        rust_analytics::modules::analytics::performance::prediction::train_performance_model(
            &training_x,
            &training_y,
        )
        .map_err(std::io::Error::other)?;

    let validation_x = Array2::from_shape_vec(
        (validation_indices.len(), FEATURE_COUNT),
        validation_indices
            .iter()
            .flat_map(|&i| x_rows[i].iter().copied())
            .collect(),
    )?;
    let validation_y: Vec<f64> = validation_indices.iter().map(|&i| targets[i]).collect();
    let predictions = rust_analytics::modules::analytics::performance::prediction::predict_with_performance_model(
        &model,
        &validation_x,
    )
    .map_err(std::io::Error::other)?;
    // Evaluate the serving output and give each held-out learner equal weight,
    // so high-activity learners cannot dominate the promotion decision.
    let validation_learner_ids = validation_indices
        .iter()
        .map(|&index| user_ids[index].clone())
        .collect::<Vec<_>>();
    let model_mae = learner_macro_mae(
        predictions.iter().copied(),
        &validation_y,
        &validation_learner_ids,
    )?;
    let baseline = training_y.sum() / training_y.len() as f64;
    let baseline_mae = learner_macro_mae(
        std::iter::repeat_n(baseline, validation_y.len()),
        &validation_y,
        &validation_learner_ids,
    )?;
    let validation_learner_count = validation_learner_ids
        .iter()
        .collect::<std::collections::HashSet<_>>()
        .len();
    if validation_learner_count < MINIMUM_LINFA_VALIDATION_GROUPS {
        return Err(format!(
            "Linfa grouped evaluation requires at least {MINIMUM_LINFA_VALIDATION_GROUPS} held-out learners"
        )
        .into());
    }
    if !model_mae.is_finite() || !baseline_mae.is_finite() || model_mae >= baseline_mae {
        return Err(format!("Linfa candidate learner-macro MAE {model_mae:.4} did not beat baseline {baseline_mae:.4}; artifact not promoted").into());
    }

    let artifact = Path::new(artifact_path);
    if let Some(parent) = artifact.parent() {
        fs::create_dir_all(parent)?;
    }
    let timestamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let version = format!("{timestamp}-seed{SEED}-{}", std::process::id());
    let versioned_artifact = linfa_version_path(artifact, &version);
    let temporary = versioned_artifact.with_extension("json.tmp");
    rust_analytics::modules::analytics::performance::prediction::save_performance_model(
        &model,
        temporary.to_str().ok_or("invalid artifact path")?,
    )?;
    atomic_replace(&temporary, &versioned_artifact)?;
    let artifact_sha256 = format!("{:x}", Sha256::digest(fs::read(&versioned_artifact)?));
    let metadata = serde_json::json!({
        "model_version": model.model_version,
        "feature_schema_version": rust_analytics::modules::analytics::performance::prediction::PERFORMANCE_FEATURE_SCHEMA_VERSION,
        "algorithm": "linfa_linear_regression",
        "split_strategy": "grouped_learner_holdout_v1",
        "validation_metric": "learner_macro_mae_v1",
        "training_data_sha256": format!("{:x}", Sha256::digest(&bytes)),
        "artifact_sha256": artifact_sha256,
        "seed": SEED,
        "training_samples": training_indices.len(),
        "validation_samples": validation_indices.len(),
        "validation_prediction_transform": "clamp_0_1_v1",
        "validation_mae": model_mae,
        "training_mean_baseline_mae": baseline_mae,
        "feature_count": FEATURE_COUNT,
        "feature_names": rust_analytics::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES,
        "validation_learner_count": validation_learner_count,
    });
    let metadata_path = versioned_artifact.with_extension("metadata.json");
    let metadata_tmp = metadata_path.with_extension("json.tmp");
    fs::write(&metadata_tmp, serde_json::to_vec_pretty(&metadata)?)?;
    atomic_replace(&metadata_tmp, &metadata_path)?;

    let active_manifest = artifact.with_extension("active.json");
    if artifact.is_file() && !active_manifest.is_file() {
        let previous_version = format!("previous-{version}");
        let previous_path = linfa_version_path(artifact, &previous_version);
        fs::copy(artifact, &previous_path)?;
        let previous_metadata = previous_path.with_extension("metadata.json");
        let active_metadata = artifact.with_extension("metadata.json");
        if active_metadata.is_file() {
            fs::copy(active_metadata, &previous_metadata)?;
        } else {
            let existing: rust_analytics::modules::analytics::performance::prediction::PerformanceModel =
                serde_json::from_slice(&fs::read(artifact)?)?;
            fs::write(
                previous_metadata,
                serde_json::to_vec_pretty(&serde_json::json!({
                    "model_version": existing.model_version,
                    "archived_active_path": artifact,
                    "archived_before_version": version,
                }))?,
            )?;
        }
    }

    publish_linfa_active_pointer(artifact, &version, &versioned_artifact)?;
    println!(
        "Promoted Linfa version {version} through {} (held-out learner-macro MAE {model_mae:.4}, baseline {baseline_mae:.4})",
        artifact.with_extension("active.json").display(),
    );
    Ok(())
}

fn learner_macro_mae(
    predictions: impl IntoIterator<Item = f64>,
    targets: &[f64],
    learner_ids: &[String],
) -> Result<f64, std::io::Error> {
    let predictions = predictions.into_iter().collect::<Vec<_>>();
    if predictions.is_empty()
        || predictions.len() != targets.len()
        || predictions.len() != learner_ids.len()
    {
        return Err(std::io::Error::other(
            "Learner-macro MAE requires equally sized, non-empty predictions, targets, and learner IDs",
        ));
    }
    if predictions
        .iter()
        .chain(targets.iter())
        .any(|value| !value.is_finite())
        || learner_ids.iter().any(|learner_id| learner_id.is_empty())
    {
        return Err(std::io::Error::other(
            "Learner-macro MAE predictions and targets must be finite and learner IDs non-empty",
        ));
    }

    let mut errors_by_learner = std::collections::HashMap::<&str, (f64, usize)>::new();
    for ((prediction, target), learner_id) in predictions.iter().zip(targets).zip(learner_ids) {
        let entry = errors_by_learner
            .entry(learner_id.as_str())
            .or_insert((0.0, 0));
        entry.0 += (prediction.clamp(0.0, 1.0) - target).abs();
        entry.1 += 1;
    }

    Ok(errors_by_learner
        .values()
        .map(|(error_sum, sample_count)| error_sum / *sample_count as f64)
        .sum::<f64>()
        / errors_by_learner.len() as f64)
}

fn linfa_version_path(active_path: &Path, version: &str) -> std::path::PathBuf {
    let stem = active_path
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("linfa");
    active_path.with_file_name(format!("{stem}.{version}.json"))
}

fn publish_linfa_active_pointer(
    active_path: &Path,
    version: &str,
    versioned_artifact: &Path,
) -> std::io::Result<()> {
    if version.is_empty()
        || !version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
        || linfa_version_path(active_path, version) != versioned_artifact
        || !versioned_artifact.is_file()
        || !versioned_artifact.with_extension("metadata.json").is_file()
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Linfa active pointer requires a valid, complete versioned artifact",
        ));
    }

    let artifact_name = versioned_artifact
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Linfa versioned artifact filename is invalid",
            )
        })?;
    let manifest = serde_json::json!({
        "version": version,
        "artifact_path": artifact_name,
    });
    let manifest_path = active_path.with_extension("active.json");
    let manifest_tmp =
        active_path.with_extension(format!("active-{}.json.tmp", std::process::id()));
    fs::write(
        &manifest_tmp,
        serde_json::to_vec_pretty(&manifest).map_err(|error| {
            std::io::Error::other(format!("Failed to encode Linfa active pointer: {error}"))
        })?,
    )?;
    atomic_replace(&manifest_tmp, &manifest_path)
}

fn atomic_replace(source: &Path, destination: &Path) -> std::io::Result<()> {
    #[cfg(not(windows))]
    {
        fs::rename(source, destination)
    }
    #[cfg(windows)]
    {
        let backup = destination.with_extension("replace-backup");
        let had_destination = destination.exists();
        if had_destination {
            if backup.exists() {
                fs::remove_file(&backup)?;
            }
            fs::copy(destination, &backup)?;
            fs::remove_file(destination)?;
        }
        match fs::rename(source, destination) {
            Ok(()) => {
                if backup.exists() {
                    fs::remove_file(backup)?;
                }
                Ok(())
            }
            Err(error) => {
                if had_destination && backup.exists() {
                    let _ = fs::copy(&backup, destination);
                }
                Err(error)
            }
        }
    }
}

fn stage_burn_artifact(
    user_id: &str,
    version: &str,
    source: &Path,
) -> Result<std::path::PathBuf, Box<dyn Error>> {
    stage_burn_artifact_in(
        &rust_analytics::config::model_paths::model_root(),
        user_id,
        version,
        source,
    )
}

fn stage_burn_artifact_in(
    model_root: &Path,
    user_id: &str,
    version: &str,
    source: &Path,
) -> Result<std::path::PathBuf, Box<dyn Error>> {
    let user_id = uuid::Uuid::parse_str(user_id)?.to_string();
    if version.is_empty()
        || !version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Burn model version contains unsupported characters".into());
    }
    let source = source.canonicalize()?;
    if !source.is_file() {
        return Err(format!("Burn model artifact is not a file: {}", source.display()).into());
    }

    let destination_dir = model_root.join("logistic_regression").join(&user_id);
    fs::create_dir_all(&destination_dir)?;
    let canonical_root = model_root.canonicalize()?;
    let source_relative = source.strip_prefix(&canonical_root).ok();
    let current_relative = Path::new("logistic_regression")
        .join(&user_id)
        .join(format!("{version}.mdl"));
    let legacy_relative = Path::new("burn")
        .join(&user_id)
        .join(format!("{version}.mdl"));
    if source_relative
        .is_some_and(|relative| relative == current_relative || relative == legacy_relative)
    {
        return Ok(source);
    }

    let destination = destination_dir.join(format!("{version}.mdl"));
    let artifact_tmp = destination_dir.join(format!(".{version}-{}.mdl.tmp", std::process::id()));
    fs::copy(&source, &artifact_tmp)?;
    atomic_replace(&artifact_tmp, &destination)?;

    let source_metadata = source.with_extension("json");
    if source_metadata.is_file() {
        let metadata_destination = destination.with_extension("json");
        let metadata_tmp =
            destination_dir.join(format!(".{version}-{}.json.tmp", std::process::id()));
        fs::copy(source_metadata, &metadata_tmp)?;
        atomic_replace(&metadata_tmp, &metadata_destination)?;
    }
    Ok(destination)
}

fn rollback_linfa_model(active_path: &str, version: &str) -> Result<(), Box<dyn Error>> {
    if version.is_empty()
        || !version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Linfa version contains unsupported characters".into());
    }
    let active = Path::new(active_path);
    let candidate = linfa_version_path(active, version);
    if !candidate.is_file() {
        return Err(format!(
            "Versioned Linfa artifact does not exist: {}",
            candidate.display()
        )
        .into());
    }
    let candidate_metadata = candidate.with_extension("metadata.json");
    if !candidate_metadata.is_file() {
        return Err(format!(
            "Linfa metadata sidecar does not exist: {}",
            candidate_metadata.display()
        )
        .into());
    }
    rust_analytics::modules::analytics::performance::prediction::load_verified_performance_model(
        candidate.to_str().ok_or("invalid Linfa artifact path")?,
    )
    .map_err(std::io::Error::other)?;
    publish_linfa_active_pointer(active, version, &candidate)?;
    println!(
        "Rolled Linfa artifact back to version {version} through {}",
        active.with_extension("active.json").display()
    );
    Ok(())
}

async fn rollback_model(user_id: &str, version: &str) -> Result<(), Box<dyn Error>> {
    let user_id = uuid::Uuid::parse_str(user_id)?.to_string();
    if version.is_empty()
        || !version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Model version contains unsupported characters".into());
    }
    let current_path = rust_analytics::config::model_paths::model_root()
        .join("logistic_regression")
        .join(&user_id)
        .join(format!("{version}.mdl"));
    let legacy_path = rust_analytics::config::model_paths::model_root()
        .join("burn")
        .join(&user_id)
        .join(format!("{version}.mdl"));
    let artifact_path = if current_path.is_file() {
        current_path.as_path()
    } else {
        legacy_path.as_path()
    };
    if !artifact_path.is_file() {
        return Err(format!(
            "Versioned model artifact does not exist: {}",
            artifact_path.display()
        )
        .into());
    }
    let metadata_path = artifact_path
        .parent()
        .ok_or("invalid artifact directory")?
        .join(format!("{version}.json"));
    let metadata: serde_json::Value = serde_json::from_slice(&fs::read(metadata_path)?)?;
    let artifact_path_str = artifact_path.to_str().ok_or("invalid artifact path")?;
    rust_analytics::modules::analytics::models::logistic_model::predict_with_saved_model(
        vec![0.0; FEATURE_COUNT],
        artifact_path_str,
    )
    .map_err(|error| {
        format!("Rollback artifact failed its inference or integrity check: {error}")
    })?;
    let database_url = env::var("DATABASE_URL")?;
    let pool = sqlx::PgPool::connect(&database_url).await?;
    let result = sqlx::query(
        r#"UPDATE ml_models
           SET version = $1, path = $2, metrics = $3, is_active = TRUE, updated_at = NOW()
           WHERE id = $4 AND "type" = $5"#,
    )
    .bind(version)
    .bind(artifact_path.to_string_lossy().to_string())
    .bind(metadata)
    .bind(&user_id)
    .bind("logistic_regression")
    .execute(&pool)
    .await?;
    if result.rows_affected() != 1 {
        return Err("No registered logistic model was found for this user".into());
    }
    rust_analytics::config::model_paths::publish_burn_model(&user_id, version, artifact_path)?;
    println!("Rolled back {user_id} to model version {version}.");
    Ok(())
}

/// Stage active Burn artifacts on the shared model volume and write portable
/// registry pointers before a database migration.
async fn snapshot_active_burn_models() -> Result<(), Box<dyn Error>> {
    let database_url = env::var("DATABASE_URL")?;
    let pool = sqlx::PgPool::connect(&database_url).await?;
    let active_models = sqlx::query_as::<_, (String, String, String)>(
        r#"SELECT id, path, version FROM ml_models
           WHERE is_active = TRUE AND "type" = $1"#,
    )
    .bind("logistic_regression")
    .fetch_all(&pool)
    .await?;
    if active_models.is_empty() {
        return Err("No active logistic regression models were found to snapshot".into());
    }

    for (user_id, artifact_path, version) in &active_models {
        let artifact = Path::new(artifact_path);
        if !artifact.is_file() {
            return Err(format!(
                "Active artifact for user {user_id} is missing: {}",
                artifact.display()
            )
            .into());
        }
        let artifact = stage_burn_artifact(user_id, version, artifact)?;
        rust_analytics::config::model_paths::publish_burn_model(user_id, version, &artifact)?;
    }
    println!(
        "Snapshotted {} active Burn model pointers to the model volume.",
        active_models.len()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        atomic_replace, chronological_holdout_indices, grouped_holdout_indices, learner_macro_mae,
        linfa_version_path, publish_linfa_active_pointer, stage_burn_artifact_in,
        train_linfa_model, validate_csv_headers, MINIMUM_LINFA_GROUPS,
        MINIMUM_LINFA_VALIDATION_GROUPS,
    };
    use csv::StringRecord;
    use std::fs;

    #[test]
    fn linfa_holdout_macro_mae_matches_served_clamped_prediction() {
        let learners = vec!["a".into(), "b".into(), "c".into()];
        let mae = learner_macro_mae([-0.5, 0.25, 1.5], &[0.0, 0.5, 1.0], &learners)
            .expect("valid learner macro MAE");
        assert!((mae - (0.0 + 0.25 + 0.0) / 3.0).abs() < 1e-12);
        assert!(learner_macro_mae([0.1], &[], &[]).is_err());
    }

    #[test]
    fn linfa_promotion_metric_weights_each_validation_learner_equally() {
        let learner_ids = vec![
            "learner-a".to_string(),
            "learner-a".to_string(),
            "learner-a".to_string(),
            "learner-b".to_string(),
        ];
        let macro_mae =
            learner_macro_mae([0.1, 0.1, 0.1, 1.0], &[0.0, 0.0, 0.0, 0.0], &learner_ids)
                .expect("valid learner macro MAE");
        assert!((macro_mae - 0.55).abs() < f64::EPSILON);
        assert!(learner_macro_mae([0.0], &[0.0], &[]).is_err());
    }

    #[test]
    fn trainer_requires_canonical_feature_names_and_order() {
        let valid = StringRecord::from(vec![
            "completed_materials",
            "average_score",
            "study_time",
            "difficulty_preference",
            "learning_style",
            "engagement_level",
            "quiz_performance",
            "material_interaction",
            "label",
        ]);
        assert!(validate_csv_headers(&valid, "label", &[]).is_ok());
        let burn = StringRecord::from(vec![
            "completed_materials",
            "average_score",
            "study_time",
            "difficulty_preference",
            "learning_style",
            "engagement_level",
            "quiz_performance",
            "material_interaction",
            "label",
            "observed_at",
        ]);
        assert!(validate_csv_headers(&burn, "label", &["observed_at"]).is_ok());

        let swapped = StringRecord::from(vec![
            "average_score",
            "completed_materials",
            "study_time",
            "difficulty_preference",
            "learning_style",
            "engagement_level",
            "quiz_performance",
            "material_interaction",
            "label",
        ]);
        assert!(validate_csv_headers(&swapped, "label", &[]).is_err());
        assert!(validate_csv_headers(&valid, "target", &[]).is_err());

        let linfa = StringRecord::from(vec![
            "completed_materials",
            "average_score",
            "study_time",
            "difficulty_preference",
            "learning_style",
            "engagement_level",
            "quiz_performance",
            "material_interaction",
            "target",
            "user_id",
        ]);
        assert!(validate_csv_headers(&linfa, "target", &["user_id"]).is_ok());
        assert!(validate_csv_headers(&linfa, "target", &[]).is_err());
    }

    #[test]
    fn burn_holdout_uses_latest_rows_and_requires_both_classes_in_each_split() {
        let labels = (0..100).map(|index| (index % 2) as f32).collect::<Vec<_>>();
        let (training, validation) = chronological_holdout_indices(&labels).unwrap();
        assert_eq!(training, (0..80).collect::<Vec<_>>());
        assert_eq!(validation, (80..100).collect::<Vec<_>>());

        let labels_without_recent_positive = vec![1.0; 80]
            .into_iter()
            .chain(vec![0.0; 20])
            .collect::<Vec<_>>();
        assert!(chronological_holdout_indices(&labels_without_recent_positive).is_err());
    }

    #[test]
    fn grouped_holdout_keeps_each_learner_in_exactly_one_split() {
        let user_ids = (0..MINIMUM_LINFA_GROUPS)
            .flat_map(|group| {
                std::iter::repeat_n(format!("00000000-0000-4000-8000-{group:012}"), 3)
            })
            .collect::<Vec<_>>();
        let (training, validation) = grouped_holdout_indices(&user_ids, 42).unwrap();
        let training_users = training
            .iter()
            .map(|&index| user_ids[index].as_str())
            .collect::<std::collections::HashSet<_>>();
        let validation_users = validation
            .iter()
            .map(|&index| user_ids[index].as_str())
            .collect::<std::collections::HashSet<_>>();
        assert!(training_users.is_disjoint(&validation_users));
        assert_eq!(training.len() + validation.len(), user_ids.len());
        assert!(!training.is_empty());
        assert!(!validation.is_empty());
        assert!(validation_users.len() >= MINIMUM_LINFA_VALIDATION_GROUPS);
    }

    #[test]
    fn grouped_holdout_is_deterministic_and_requires_enough_learners() {
        let user_ids = (0..MINIMUM_LINFA_GROUPS)
            .map(|group| format!("00000000-0000-4000-8000-{group:012}"))
            .collect::<Vec<_>>();
        assert_eq!(
            grouped_holdout_indices(&user_ids, 42).unwrap(),
            grouped_holdout_indices(&user_ids, 42).unwrap()
        );
        assert!(grouped_holdout_indices(&user_ids[..MINIMUM_LINFA_GROUPS - 1], 42).is_err());
    }

    #[test]
    fn linfa_artifact_versions_are_siblings_of_the_active_file() {
        let active = std::path::Path::new("/models/linfa/performance.json");
        assert_eq!(
            linfa_version_path(active, "123-seed42-7"),
            std::path::Path::new("/models/linfa/performance.123-seed42-7.json")
        );
    }

    #[test]
    fn artifact_replacement_updates_existing_active_file() {
        let directory =
            std::env::temp_dir().join(format!("model-replace-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).expect("create temporary directory");
        let active = directory.join("performance.json");
        let candidate = directory.join("performance.tmp");
        std::fs::write(&active, b"old").expect("write active artifact");
        std::fs::write(&candidate, b"new").expect("write candidate artifact");
        atomic_replace(&candidate, &active).expect("replace active artifact");
        assert_eq!(std::fs::read(&active).unwrap(), b"new");
        assert!(!candidate.exists());
        std::fs::remove_dir_all(directory).expect("remove temporary directory");
    }

    #[test]
    fn linfa_promotion_switches_a_single_pointer_to_a_complete_version() {
        let directory =
            std::env::temp_dir().join(format!("linfa-promote-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&directory).expect("create temporary model directory");
        let active = directory.join("performance.json");
        let version = "123-seed42-7";
        let artifact = linfa_version_path(&active, version);
        fs::write(&artifact, br#"{"model_version":"linfa-linear-v4"}"#)
            .expect("write complete versioned artifact");
        fs::write(
            artifact.with_extension("metadata.json"),
            br#"{"artifact_sha256":"digest"}"#,
        )
        .expect("write complete versioned metadata");

        publish_linfa_active_pointer(&active, version, &artifact).expect("publish active pointer");
        let pointer: serde_json::Value = serde_json::from_slice(
            &fs::read(active.with_extension("active.json")).expect("read active pointer"),
        )
        .expect("parse active pointer");
        assert_eq!(pointer["version"], version);
        assert_eq!(pointer["artifact_path"], "performance.123-seed42-7.json");
        assert!(!active.exists());

        fs::remove_dir_all(directory).expect("remove temporary model directory");
    }

    #[test]
    fn linfa_training_publishes_a_loadable_checksum_verified_active_model() {
        let directory =
            std::env::temp_dir().join(format!("linfa-training-promotion-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&directory).expect("create temporary model directory");
        let csv_path = directory.join("training.csv");
        let active_path = directory.join("performance.json");
        let mut writer = csv::Writer::from_path(&csv_path).expect("create training CSV");
        let mut header =
            rust_analytics::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES
                .iter()
                .map(|name| (*name).to_string())
                .collect::<Vec<_>>();
        header.extend(["target".to_string(), "user_id".to_string()]);
        writer.write_record(header).expect("write training header");

        for sample in 0..125 {
            let value = sample as f64 / 124.0;
            let user_id = format!("00000000-0000-4000-8000-{:012}", sample % 25);
            let features = [
                (value * 20.0).floor(),
                20.0 + 60.0 * value.powi(2),
                300.0 * value.powi(3),
                value,
                value.sqrt(),
                value.powf(0.7),
                100.0 * value.powf(1.5),
                (value.exp() - 1.0) / (std::f64::consts::E - 1.0),
            ];
            let mut row = features.iter().map(ToString::to_string).collect::<Vec<_>>();
            row.extend([(0.1 + 0.8 * value).to_string(), user_id]);
            writer.write_record(row).expect("write training row");
        }
        writer.flush().expect("flush training CSV");

        train_linfa_model(
            csv_path.to_str().expect("CSV path is UTF-8"),
            active_path.to_str().expect("active path is UTF-8"),
        )
        .expect("train and promote the evaluated Linfa model");

        let model = rust_analytics::modules::analytics::performance::prediction::load_verified_performance_model(
            active_path.to_str().expect("active path is UTF-8"),
        )
        .expect("load model through active manifest and verify checksum");
        assert_eq!(
            model.model_version,
            rust_analytics::modules::analytics::performance::prediction::PERFORMANCE_MODEL_VERSION
        );
        let active_manifest: serde_json::Value = serde_json::from_slice(
            &fs::read(active_path.with_extension("active.json")).expect("read active manifest"),
        )
        .expect("parse active manifest");
        let artifact_path = active_path.parent().expect("artifact parent").join(
            active_manifest["artifact_path"]
                .as_str()
                .expect("manifest artifact path"),
        );
        let metadata: serde_json::Value = serde_json::from_slice(
            &fs::read(artifact_path.with_extension("metadata.json")).expect("read metadata"),
        )
        .expect("parse metadata");
        assert_eq!(metadata["validation_prediction_transform"], "clamp_0_1_v1");
        assert_eq!(metadata["validation_metric"], "learner_macro_mae_v1");
        assert!(metadata["validation_learner_count"].as_u64().unwrap() >= 5);
        assert_eq!(
            metadata["feature_schema_version"],
            "linfa_performance_features_v5"
        );
        assert!(!active_path.exists());

        fs::remove_dir_all(directory).expect("remove temporary model directory");
    }

    #[test]
    fn burn_snapshot_copies_legacy_artifacts_and_metadata_into_persistent_volume() {
        let temp = std::env::temp_dir().join(format!(
            "rust-analytics-burn-snapshot-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp);
        let source_dir = temp.join("legacy-artifacts");
        let model_root = temp.join("persistent-models");
        fs::create_dir_all(&source_dir).expect("create legacy directory");
        fs::create_dir_all(&model_root).expect("create model volume");
        let source = source_dir.join("trained.mdl");
        fs::write(&source, b"legacy artifact").expect("write legacy artifact");
        fs::write(source_dir.join("trained.json"), b"legacy metadata")
            .expect("write legacy metadata");

        let staged = stage_burn_artifact_in(
            &model_root,
            "00000000-0000-0000-0000-000000000001",
            "v7-seed42-9",
            &source,
        )
        .expect("stage legacy artifact");
        assert!(staged.starts_with(&model_root));
        assert_eq!(
            fs::read(&staged).expect("read staged model"),
            b"legacy artifact"
        );
        assert_eq!(
            fs::read(staged.with_extension("json")).expect("read staged metadata"),
            b"legacy metadata"
        );
        fs::remove_dir_all(temp).expect("clean temporary staging tree");
    }
}
