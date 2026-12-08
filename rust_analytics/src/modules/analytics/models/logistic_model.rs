#![allow(clippy::redundant_field_names)]

use serde::{Deserialize, Serialize};

pub const LOGISTIC_MODEL_VERSION: &str = "logistic-regression-v1";

/// Versioned artifact format so inference can reject incompatible model files.
#[derive(Debug, Serialize, Deserialize)]
pub struct SavedLogisticModel {
    pub model_version: String,
    pub feature_count: usize,
    pub weights: Vec<f32>,
    pub bias: f32,
}

/// Train a simple linear model (weights + bias) using batch gradient descent.
/// - `inputs`: Vec of feature vectors (n_samples x n_features)
/// - `labels`: Vec of labels (n_samples)
///
/// Returns (weights, bias)
pub fn train_linear_model(
    inputs: Vec<Vec<f32>>,
    labels: Vec<f32>,
    epochs: usize,
    lr: f32,
) -> Option<(Vec<f32>, f32)> {
    if inputs.len() < 2
        || inputs.len() != labels.len()
        || inputs[0].is_empty()
        || inputs.iter().any(|row| row.len() != inputs[0].len())
        || inputs.iter().flatten().any(|value| !value.is_finite())
        || labels
            .iter()
            .any(|label| !label.is_finite() || !(0.0..=1.0).contains(label))
        || epochs == 0
        || !lr.is_finite()
        || lr <= 0.0
    {
        return None;
    }

    let n_samples = inputs.len();
    let n_features = inputs[0].len();
    let mut weights = vec![0.0_f32; n_features];
    let mut bias = 0.0_f32;

    for _ in 0..epochs {
        let mut dw = vec![0.0_f32; n_features];
        let mut db = 0.0_f32;

        for (x, &y) in inputs.iter().zip(labels.iter()) {
            let mut logit = bias;
            for i in 0..n_features {
                logit += x[i] * weights[i];
            }
            let probability = 1.0 / (1.0 + (-logit).exp());
            let err = probability - y;
            for i in 0..n_features {
                dw[i] += err * x[i];
            }
            db += err;
        }

        // update weights (mean gradient)
        for i in 0..n_features {
            weights[i] -= lr * (dw[i] / n_samples as f32);
        }
        bias -= lr * (db / n_samples as f32);
        if weights.iter().any(|weight| !weight.is_finite()) || !bias.is_finite() {
            return None;
        }
    }

    Some((weights, bias))
}

/// Save a versioned logistic-regression artifact as JSON.
pub fn save_model(path: &str, weights: &[f32], bias: f32) -> std::io::Result<()> {
    use std::fs;
    if weights.is_empty() || !bias.is_finite() || weights.iter().any(|weight| !weight.is_finite()) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Model parameters must be finite and include at least one weight",
        ));
    }
    let artifact = SavedLogisticModel {
        model_version: LOGISTIC_MODEL_VERSION.to_string(),
        feature_count: weights.len(),
        weights: weights.to_vec(),
        bias,
    };
    let contents = serde_json::to_vec_pretty(&artifact)
        .map_err(|error| std::io::Error::other(format!("Failed to encode model: {error}")))?;
    fs::write(path, contents)
}

/// Load a versioned JSON artifact, with read support for existing two-line files.
pub fn load_model_artifact(path: &str) -> Option<SavedLogisticModel> {
    use std::fs;
    let data = fs::read_to_string(path).ok()?;
    if let Ok(artifact) = serde_json::from_str::<SavedLogisticModel>(&data) {
        if artifact.model_version != LOGISTIC_MODEL_VERSION
            || artifact.feature_count != artifact.weights.len()
            || artifact.feature_count == 0
            || !artifact.bias.is_finite()
            || artifact.weights.iter().any(|weight| !weight.is_finite())
        {
            return None;
        }
        return Some(artifact);
    }

    // Backward compatibility for models saved before artifacts were versioned.
    let mut lines = data.lines();
    let bias: f32 = lines.next()?.trim().parse().ok()?;
    let weights_line = lines.next()?;
    if lines.next().is_some() {
        return None;
    }
    let weights: Vec<f32> = weights_line
        .split_whitespace()
        .map(str::parse::<f32>)
        .collect::<Result<_, _>>()
        .ok()?;
    if weights.is_empty() || !bias.is_finite() || weights.iter().any(|weight| !weight.is_finite()) {
        return None;
    }
    Some(SavedLogisticModel {
        model_version: "legacy-logistic-regression".to_string(),
        feature_count: weights.len(),
        weights,
        bias,
    })
}

/// Compatibility helper for callers that only need parameters.
pub fn load_model(path: &str) -> Option<(Vec<f32>, f32)> {
    let artifact = load_model_artifact(path)?;
    Some((artifact.weights, artifact.bias))
}

/// Train and persist a model to `path` using gradient descent. Returns true on success.
pub fn train_and_save(
    inputs: Vec<Vec<f32>>,
    labels: Vec<f32>,
    epochs: usize,
    lr: f32,
    path: &str,
) -> bool {
    if let Some((weights, bias)) = train_linear_model(inputs, labels, epochs, lr) {
        if save_model(path, &weights, bias).is_ok() {
            return true;
        }
    }
    false
}

/// Predict with a trained model. Missing or incompatible models are explicit errors.
pub fn predict_with_saved_model(input_data: Vec<f32>, path: &str) -> Result<Vec<f32>, String> {
    if input_data.is_empty() || input_data.iter().any(|value| !value.is_finite()) {
        return Err("Prediction features must be non-empty and finite".to_string());
    }

    let artifact = load_model_artifact(path)
        .ok_or_else(|| format!("No compatible trained model is available at {path}"))?;
    if artifact.feature_count != input_data.len() {
        return Err(format!(
            "Model expects {} features but received {}",
            artifact.feature_count,
            input_data.len()
        ));
    }
    let logit = input_data
        .iter()
        .zip(artifact.weights.iter())
        .fold(artifact.bias, |sum, (feature, weight)| {
            sum + feature * weight
        });
    Ok(vec![1.0 / (1.0 + (-logit).exp())])
}

#[cfg(test)]
mod tests {
    use super::train_linear_model;

    #[test]
    fn logistic_training_learns_from_labeled_examples() {
        let (weights, bias) =
            train_linear_model(vec![vec![0.0], vec![1.0]], vec![0.0, 1.0], 1000, 0.1)
                .expect("valid examples should train");
        let predict = |feature: f32| 1.0 / (1.0 + (-(bias + weights[0] * feature)).exp());

        assert!(predict(1.0) > predict(0.0));
        assert!(weights[0].is_finite());
        assert!(bias.is_finite());
    }

    #[test]
    fn logistic_training_rejects_invalid_examples() {
        assert!(train_linear_model(vec![vec![1.0], vec![2.0]], vec![0.0], 10, 0.1).is_none());
        assert!(train_linear_model(
            vec![vec![f32::INFINITY], vec![1.0]],
            vec![0.0, 1.0],
            10,
            0.1
        )
        .is_none());
        assert!(train_linear_model(vec![vec![1.0], vec![2.0]], vec![0.0, 2.0], 10, 0.1).is_none());
    }
}
