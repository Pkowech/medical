use crate::observability::metrics as obs_metrics;
use linfa::prelude::*;
use linfa_linear::LinearRegression;
use ndarray::Array1;
use ndarray::Array2;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PerformanceModel {
    pub model_version: String,
    pub coefficients: Vec<f64>,
    pub intercept: f64,
}

fn validate_training_data(
    training_data: &Array2<f64>,
    targets: &Array1<f64>,
) -> Result<(), String> {
    if training_data.nrows() != targets.len() || training_data.nrows() < 2 {
        return Err(format!(
            "Training requires at least two rows and one target per row ({} rows, {} targets)",
            training_data.nrows(),
            targets.len()
        ));
    }
    if training_data.ncols() == 0 {
        return Err("Training data must contain at least one feature".to_string());
    }
    if training_data
        .iter()
        .chain(targets.iter())
        .any(|value| !value.is_finite())
    {
        return Err("Training data and targets must be finite".to_string());
    }
    Ok(())
}

/// Fit once, then persist and reuse the returned coefficients for inference.
pub fn train_performance_model(
    training_data: &Array2<f64>,
    targets: &Array1<f64>,
) -> Result<PerformanceModel, String> {
    validate_training_data(training_data, targets)?;
    let dataset = Dataset::new(training_data.clone(), targets.clone());
    match LinearRegression::new().fit(&dataset) {
        Ok(fitted) => Ok(PerformanceModel {
            model_version: "linfa-linear-v1".to_string(),
            coefficients: fitted.params().to_vec(),
            intercept: fitted.intercept(),
        }),
        Err(error) => {
            obs_metrics::inc_linfa_failure();
            Err(format!("Linfa model training failed: {error}"))
        }
    }
}

/// Predict from a previously trained model without fitting on the request path.
pub fn predict_with_performance_model(
    model: &PerformanceModel,
    prediction_data: &Array2<f64>,
) -> Result<Array1<f64>, String> {
    if model.model_version != "linfa-linear-v1"
        || model.coefficients.is_empty()
        || !model.intercept.is_finite()
        || model.coefficients.iter().any(|value| !value.is_finite())
    {
        obs_metrics::inc_linfa_failure();
        return Err("Unsupported or invalid Linfa model artifact".to_string());
    }
    if prediction_data.ncols() != model.coefficients.len()
        || prediction_data.iter().any(|value| !value.is_finite())
    {
        obs_metrics::inc_linfa_failure();
        return Err(
            "Prediction features must be finite and match the trained feature count".to_string(),
        );
    }
    let predictions = Array1::from_iter(prediction_data.rows().into_iter().map(|row| {
        row.iter()
            .zip(&model.coefficients)
            .fold(model.intercept, |sum, (feature, weight)| {
                sum + feature * weight
            })
    }));
    obs_metrics::inc_linfa_prediction();
    Ok(predictions)
}

pub fn save_performance_model(model: &PerformanceModel, path: &str) -> std::io::Result<()> {
    let encoded = serde_json::to_vec_pretty(model)
        .map_err(|error| std::io::Error::other(format!("Failed to encode Linfa model: {error}")))?;
    std::fs::write(path, encoded)
}

pub fn load_performance_model(path: &str) -> Result<PerformanceModel, String> {
    let contents = std::fs::read(path).map_err(|error| format!("Failed to read model: {error}"))?;
    let model: PerformanceModel = serde_json::from_slice(&contents)
        .map_err(|error| format!("Invalid Linfa model artifact: {error}"))?;
    if model.model_version != "linfa-linear-v1"
        || model.coefficients.is_empty()
        || !model.intercept.is_finite()
        || model.coefficients.iter().any(|value| !value.is_finite())
    {
        return Err("Unsupported or invalid Linfa model artifact".to_string());
    }
    Ok(model)
}

/// Compatibility helper for callers migrating to explicit train/infer stages.
pub fn predict_performance(
    training_data: &Array2<f64>,
    targets: &Array1<f64>,
    prediction_data: &Array2<f64>,
) -> Result<Array1<f64>, String> {
    let model = train_performance_model(training_data, targets)?;
    predict_with_performance_model(&model, prediction_data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ndarray::array;

    #[test]
    fn test_predict_performance_basic() {
        let training_data = array![[1.0, 1.0], [2.0, 1.0], [1.0, 2.0], [2.0, 2.0]];
        let targets = ndarray::Array1::from_vec(vec![10.0, 20.0, 20.0, 30.0]);
        let prediction_data = array![[3.0, 3.0]];

        let result = predict_performance(&training_data, &targets, &prediction_data);
        assert!(result.is_ok());
        let predictions = result.unwrap();
        assert_eq!(predictions.len(), 1);
        assert!(predictions[0].is_finite());
        assert!((predictions[0] - 50.0).abs() < 1.0);
    }

    #[test]
    fn test_predict_performance_rejects_missing_training_labels() {
        let training_data = array![[1.0, 2.0], [2.0, 3.0]];
        let targets = ndarray::Array1::from_vec(vec![10.0]);
        let prediction_data = array![[3.0, 4.0]];

        assert!(predict_performance(&training_data, &targets, &prediction_data).is_err());
    }
}
