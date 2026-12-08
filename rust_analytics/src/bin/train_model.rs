use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    env,
    error::Error,
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const FEATURE_COUNT: usize = 8;
const SEED: u64 = 42;

#[derive(Serialize)]
struct ArtifactMetadata {
    model_id: String,
    version: String,
    training_data_sha256: String,
    algorithm: &'static str,
    seed: u64,
    training_samples: usize,
    validation_samples: usize,
    validation_accuracy: f64,
    majority_class_baseline_accuracy: f64,
    balanced_accuracy: f64,
    validation_log_loss: f64,
    training_prior_log_loss: f64,
    feature_count: usize,
    previous_active_artifact: Option<String>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = env::args().collect();
    if args.len() == 4 && args[1] == "linfa" {
        return train_linfa_model(&args[2], &args[3]);
    }
    if args.len() == 4 && args[1] == "rollback" {
        return rollback_model(&args[2], &args[3]).await;
    }
    if args.len() != 3 {
        return Err("Usage: cargo run --bin train_model -- <user-uuid> <headerless-csv> | linfa <headerless-csv> <artifact-path> | rollback <user-uuid> <version>".into());
    }
    let user_id = uuid::Uuid::parse_str(&args[1])?.to_string();
    let dataset = fs::read(&args[2])?;
    let training_data_sha256 = format!("{:x}", Sha256::digest(&dataset));
    let rows = csv::ReaderBuilder::new()
        .has_headers(false)
        .from_reader(dataset.as_slice())
        .records()
        .collect::<Result<Vec<_>, _>>()?;

    let mut features = Vec::with_capacity(rows.len());
    let mut labels = Vec::with_capacity(rows.len());
    for (line, row) in rows.iter().enumerate() {
        if row.len() != FEATURE_COUNT + 1 {
            return Err(format!(
                "row {} must contain {FEATURE_COUNT} features and one binary label",
                line + 1
            )
            .into());
        }
        let values = row
            .iter()
            .map(str::parse::<f32>)
            .collect::<Result<Vec<_>, _>>()?;
        let label = values[FEATURE_COUNT];
        if !label.is_finite()
            || !(label == 0.0 || label == 1.0)
            || values[..FEATURE_COUNT].iter().any(|v| !v.is_finite())
        {
            return Err(format!(
                "row {} contains a non-finite feature or non-binary label",
                line + 1
            )
            .into());
        }
        features.push(values[..FEATURE_COUNT].to_vec());
        labels.push(label);
    }
    if features.len() < 10 {
        return Err("At least 10 labeled examples are required for a stratified holdout".into());
    }

    use rand::{seq::SliceRandom, SeedableRng};
    let mut groups = [Vec::new(), Vec::new()];
    for (i, label) in labels.iter().enumerate() {
        groups[*label as usize].push(i);
    }
    if groups.iter().any(|group| group.len() < 2) {
        return Err("At least two examples of each outcome are required".into());
    }
    let mut rng = rand::rngs::StdRng::seed_from_u64(SEED);
    let mut train = Vec::new();
    let mut valid = Vec::new();
    for group in &mut groups {
        group.shuffle(&mut rng);
        let n_valid = (group.len() / 5).clamp(1, group.len() - 1);
        valid.extend_from_slice(&group[..n_valid]);
        train.extend_from_slice(&group[n_valid..]);
    }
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

    let mut correct = 0usize;
    let mut log_loss = 0.0f64;
    let mut positives = 0usize;
    let (mut true_positive, mut true_negative, mut false_positive, mut false_negative) =
        (0usize, 0usize, 0usize, 0usize);
    for &i in &valid {
        let normalized = normalize_features(&features[i], &feature_means, &feature_scales);
        let logit = normalized
            .iter()
            .zip(&weights)
            .fold(bias, |sum, (x, w)| sum + x * w);
        let p = (1.0 / (1.0 + (-logit).exp())).clamp(1e-7, 1.0 - 1e-7);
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
        log_loss -= if y == 1.0 {
            f64::from(p.ln())
        } else {
            f64::from((1.0 - p).ln())
        };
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

    let database_url = env::var("DATABASE_URL")?;
    let pool = sqlx::PgPool::connect(&database_url).await?;
    let previous_active_artifact = sqlx::query_scalar::<_, String>(
        r#"SELECT path FROM ml_models WHERE id = $1 AND "type" = $2 AND is_active = TRUE"#,
    )
    .bind(&user_id)
    .bind("logistic_regression")
    .fetch_optional(&pool)
    .await?;
    let metadata = ArtifactMetadata {
        model_id: user_id.clone(),
        version: version.clone(),
        training_data_sha256,
        algorithm: "logistic_regression_sgd",
        seed: SEED,
        training_samples: train.len(),
        validation_samples: valid.len(),
        validation_accuracy: accuracy,
        majority_class_baseline_accuracy: majority,
        balanced_accuracy,
        validation_log_loss,
        training_prior_log_loss: prior_log_loss,
        feature_count: FEATURE_COUNT,
        previous_active_artifact,
    };
    let metadata_path = directory.join(format!("{version}.json"));
    let metadata_tmp = directory.join(format!(".{version}.json.tmp"));
    fs::write(&metadata_tmp, serde_json::to_vec_pretty(&metadata)?)?;
    fs::rename(metadata_tmp, metadata_path)?;

    println!("Candidate saved at {}", artifact_path.display());
    println!(
        "Validation accuracy: {accuracy:.3}; majority baseline: {majority:.3}; balanced accuracy: {balanced_accuracy:.3}; log loss: {validation_log_loss:.4}; prior log loss: {prior_log_loss:.4}"
    );
    if accuracy < majority || balanced_accuracy <= 0.5 || validation_log_loss >= prior_log_loss {
        return Err("Candidate did not beat the accuracy, balanced-accuracy, and training-prior log-loss gates; it was not promoted".into());
    }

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
    println!("Promoted version {version}; the previous versioned artifact remains available for rollback.");
    Ok(())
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

/// Train an offline global Linfa performance model from eight numeric features
/// and a continuous target in [0, 1]. The artifact is promoted only when its
/// holdout MAE strictly beats the training-set mean baseline.
fn train_linfa_model(csv_path: &str, artifact_path: &str) -> Result<(), Box<dyn Error>> {
    use ndarray::{Array1, Array2};
    use rand::{seq::SliceRandom, SeedableRng};

    const SEED: u64 = 42;
    let bytes = fs::read(csv_path)?;
    let rows = csv::ReaderBuilder::new()
        .has_headers(false)
        .from_reader(bytes.as_slice())
        .records()
        .collect::<Result<Vec<_>, _>>()?;
    if rows.len() < 10 {
        return Err("Linfa training requires at least 10 labeled rows".into());
    }

    let mut x_rows = Vec::with_capacity(rows.len());
    let mut targets = Vec::with_capacity(rows.len());
    for (index, row) in rows.iter().enumerate() {
        if row.len() != FEATURE_COUNT + 1 {
            return Err(format!(
                "row {} must contain {FEATURE_COUNT} features and one target",
                index + 1
            )
            .into());
        }
        let values = row
            .iter()
            .map(str::parse::<f64>)
            .collect::<Result<Vec<_>, _>>()?;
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
    }

    let mut indices: Vec<usize> = (0..rows.len()).collect();
    indices.shuffle(&mut rand::rngs::StdRng::seed_from_u64(SEED));
    let validation_count = (rows.len() / 5).clamp(1, rows.len() - 1);
    let (validation_indices, training_indices) = indices.split_at(validation_count);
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
    let model_mae = predictions
        .iter()
        .zip(&validation_y)
        .map(|(prediction, target)| (prediction - target).abs())
        .sum::<f64>()
        / validation_y.len() as f64;
    let baseline = training_y.sum() / training_y.len() as f64;
    let baseline_mae = validation_y
        .iter()
        .map(|target| (baseline - target).abs())
        .sum::<f64>()
        / validation_y.len() as f64;
    if !model_mae.is_finite() || !baseline_mae.is_finite() || model_mae >= baseline_mae {
        return Err(format!("Linfa candidate MAE {model_mae:.4} did not beat baseline {baseline_mae:.4}; artifact not promoted").into());
    }

    let artifact = Path::new(artifact_path);
    if let Some(parent) = artifact.parent() {
        fs::create_dir_all(parent)?;
    }
    let temporary = artifact.with_extension("json.tmp");
    rust_analytics::modules::analytics::performance::prediction::save_performance_model(
        &model,
        temporary.to_str().ok_or("invalid artifact path")?,
    )?;
    fs::rename(&temporary, artifact)?;
    let metadata = serde_json::json!({
        "model_version": model.model_version,
        "algorithm": "linfa_linear_regression",
        "training_data_sha256": format!("{:x}", Sha256::digest(&bytes)),
        "seed": SEED,
        "training_samples": training_indices.len(),
        "validation_samples": validation_indices.len(),
        "validation_mae": model_mae,
        "training_mean_baseline_mae": baseline_mae,
        "feature_count": FEATURE_COUNT,
    });
    let metadata_path = artifact.with_extension("metadata.json");
    let metadata_tmp = artifact.with_extension("metadata.json.tmp");
    fs::write(&metadata_tmp, serde_json::to_vec_pretty(&metadata)?)?;
    fs::rename(metadata_tmp, metadata_path)?;
    println!(
        "Promoted Linfa artifact to {} (holdout MAE {model_mae:.4}, baseline {baseline_mae:.4})",
        artifact.display()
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
    println!("Rolled back {user_id} to model version {version}.");
    Ok(())
}
