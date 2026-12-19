/// Predicts only from a trained, user-specific model artifact.
pub fn predict_with_saved_model(
    user_id: &str,
    features: Vec<f32>,
    path: &str,
) -> Result<(f32, String), String> {
    let artifact = crate::modules::analytics::models::logistic_model::load_model_artifact(path)
        .ok_or_else(|| format!("No compatible trained model is available at {path}"))?;
    validate_artifact_owner(user_id, path, &artifact.model_version)?;
    let predictions = crate::modules::analytics::models::logistic_model::predict_with_artifact(
        features, &artifact,
    )?;
    let score = predictions
        .first()
        .copied()
        .ok_or_else(|| "Trained model returned no prediction".to_string())?;
    Ok((score, artifact.model_version))
}

pub fn validate_artifact_owner(
    user_id: &str,
    path: &str,
    model_version: &str,
) -> Result<(), String> {
    let metadata_path = std::path::Path::new(path).with_extension("json");
    let metadata_bytes = match std::fs::read(&metadata_path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if model_version == "logistic-regression-v3" {
                return Err(
                    "Burn v3 artifact metadata is required to verify its learner owner".to_string(),
                );
            }
            return Ok(());
        }
        Err(error) => {
            return Err(format!("Failed to read Burn artifact metadata: {error}"));
        }
    };
    let metadata: serde_json::Value = serde_json::from_slice(&metadata_bytes)
        .map_err(|error| format!("Invalid Burn artifact metadata: {error}"))?;
    match metadata.get("model_id").and_then(serde_json::Value::as_str) {
        Some(owner) if owner == user_id => Ok(()),
        Some(_) => Err("Burn artifact belongs to a different learner".to_string()),
        None if model_version == "logistic-regression-v3" => {
            Err("Burn v3 artifact metadata has no learner owner".to_string())
        }
        None => Ok(()),
    }
}

pub async fn predict_with_burn(_user_id: &str) -> Result<f32, String> {
    Err("Logistic prediction requires a trained model and real feature vector".to_string())
}

#[cfg(test)]
mod tests {
    use super::validate_artifact_owner;
    use std::fs;

    #[test]
    fn burn_v3_requires_and_checks_learner_owner_metadata() {
        let directory = std::env::temp_dir().join(format!(
            "rust-analytics-burn-owner-test-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&directory).expect("create temporary artifact directory");
        let artifact = directory.join("v3.mdl");
        let metadata = artifact.with_extension("json");
        let owner = "00000000-0000-0000-0000-000000000001";

        assert!(validate_artifact_owner(
            owner,
            artifact.to_str().unwrap(),
            "logistic-regression-v3"
        )
        .is_err());
        fs::write(&metadata, format!(r#"{{"model_id":"{owner}"}}"#))
            .expect("write matching owner metadata");
        assert!(validate_artifact_owner(
            owner,
            artifact.to_str().unwrap(),
            "logistic-regression-v3"
        )
        .is_ok());
        assert!(validate_artifact_owner(
            "00000000-0000-0000-0000-000000000002",
            artifact.to_str().unwrap(),
            "logistic-regression-v3"
        )
        .is_err());

        fs::remove_dir_all(directory).expect("remove temporary artifact directory");
    }
}
