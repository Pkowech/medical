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
    validation_log_loss: f64,
    feature_count: usize,
    previous_active_artifact: Option<String>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = env::args().collect();
    if args.len() == 4 && args[1] == "rollback" {
        return rollback_model(&args[2], &args[3]).await;
    }
    if args.len() != 3 {
        return Err("Usage: cargo run --bin train_model -- <user-uuid> <headerless-csv> | rollback <user-uuid> <version>".into());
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
    let (train_x, train_y): (Vec<_>, Vec<_>) = train
        .iter()
        .map(|&i| (features[i].clone(), labels[i]))
        .unzip();
    let (weights, bias) =
        rust_analytics::modules::analytics::models::logistic_model::train_linear_model(
            train_x, train_y, 2000, 0.05,
        )
        .ok_or("Model training rejected the dataset")?;

    let mut correct = 0usize;
    let mut log_loss = 0.0f64;
    let mut positives = 0usize;
    for &i in &valid {
        let logit = features[i]
            .iter()
            .zip(&weights)
            .fold(bias, |sum, (x, w)| sum + x * w);
        let p = (1.0 / (1.0 + (-logit).exp())).clamp(1e-7, 1.0 - 1e-7);
        let y = labels[i];
        positives += usize::from(y == 1.0);
        correct += usize::from((p >= 0.5) == (y == 1.0));
        log_loss -= if y == 1.0 {
            f64::from(p.ln())
        } else {
            f64::from((1.0 - p).ln())
        };
    }
    let accuracy = correct as f64 / valid.len() as f64;
    let majority = positives.max(valid.len() - positives) as f64 / valid.len() as f64;
    let timestamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let version = format!("{timestamp}-seed{SEED}-{}", std::process::id());
    let directory = Path::new("models/burn").join(&user_id);
    fs::create_dir_all(&directory)?;
    let artifact_path = directory.join(format!("{version}.mdl"));
    let temp_path = directory.join(format!(".{version}.mdl.tmp"));
    rust_analytics::modules::analytics::models::logistic_model::save_model(
        temp_path.to_str().ok_or("invalid artifact path")?,
        &weights,
        bias,
    )?;
    fs::rename(&temp_path, &artifact_path)?;

    let database_url = env::var("DATABASE_URL")?;
    let pool = sqlx::PgPool::connect(&database_url).await?;
    let previous_active_artifact = if accuracy >= majority {
        sqlx::query_scalar::<_, String>(
            r#"SELECT path FROM ml_models WHERE id = $1 AND "type" = $2 AND is_active = TRUE"#,
        )
        .bind(&user_id)
        .bind("logistic_regression")
        .fetch_optional(&pool)
        .await?
    } else {
        None
    };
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
        validation_log_loss: log_loss / valid.len() as f64,
        feature_count: FEATURE_COUNT,
        previous_active_artifact,
    };
    let metadata_path = directory.join(format!("{version}.json"));
    let metadata_tmp = directory.join(format!(".{version}.json.tmp"));
    fs::write(&metadata_tmp, serde_json::to_vec_pretty(&metadata)?)?;
    fs::rename(metadata_tmp, metadata_path)?;

    println!("Candidate saved at {}", artifact_path.display());
    println!(
        "Validation accuracy: {accuracy:.3}; majority baseline: {majority:.3}; log loss: {:.4}",
        log_loss / valid.len() as f64
    );
    if accuracy < majority {
        return Err(
            "Candidate did not beat the majority-class baseline; it was not promoted".into(),
        );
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

async fn rollback_model(user_id: &str, version: &str) -> Result<(), Box<dyn Error>> {
    let user_id = uuid::Uuid::parse_str(user_id)?.to_string();
    if version.is_empty()
        || !version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Model version contains unsupported characters".into());
    }
    let artifact_path = Path::new("models/burn")
        .join(&user_id)
        .join(format!("{version}.mdl"));
    if !artifact_path.is_file() {
        return Err(format!(
            "Versioned model artifact does not exist: {}",
            artifact_path.display()
        )
        .into());
    }
    let metadata_path = Path::new("models/burn")
        .join(&user_id)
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
