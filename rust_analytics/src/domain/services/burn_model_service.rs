/// Predicts only from a trained, user-specific model artifact.
pub fn predict_with_saved_model(
    _user_id: &str,
    features: Vec<f32>,
    path: &str,
) -> Result<(f32, String), String> {
    let artifact = crate::modules::analytics::models::logistic_model::load_model_artifact(path)
        .ok_or_else(|| format!("No compatible trained model is available at {path}"))?;
    let predictions = crate::modules::analytics::models::logistic_model::predict_with_artifact(
        features, &artifact,
    )?;
    let score = predictions
        .first()
        .copied()
        .ok_or_else(|| "Trained model returned no prediction".to_string())?;
    Ok((score, artifact.model_version))
}

pub async fn predict_with_burn(_user_id: &str) -> Result<f32, String> {
    Err("Logistic prediction requires a trained model and real feature vector".to_string())
}
