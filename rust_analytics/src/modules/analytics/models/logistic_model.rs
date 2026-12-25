#![allow(clippy::redundant_field_names)]

use crate::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES;
use lru::LruCache;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{num::NonZeroUsize, path::PathBuf, sync::Mutex, time::SystemTime};

pub const LOGISTIC_MODEL_VERSION: &str = "logistic-regression-v3";
const LOGISTIC_MODEL_V2: &str = "logistic-regression-v2";
const LOGISTIC_MODEL_V1: &str = "logistic-regression-v1";

/// Versioned artifact format so inference can reject incompatible model files.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedLogisticModel {
    pub model_version: String,
    pub feature_count: usize,
    pub weights: Vec<f32>,
    pub bias: f32,
    #[serde(default)]
    pub feature_means: Vec<f32>,
    #[serde(default)]
    pub feature_scales: Vec<f32>,
    #[serde(default)]
    pub feature_names: Vec<String>,
}

type CachedModel<T> = (SystemTime, u64, String, T);

static MODEL_CACHE: Lazy<Mutex<LruCache<PathBuf, CachedModel<SavedLogisticModel>>>> =
    Lazy::new(|| Mutex::new(LruCache::new(NonZeroUsize::new(256).unwrap())));

/// Train logistic regression with Burn's CPU tensor backend and autodiff.
///
/// Inputs have shape `(samples, features)` and labels are binary values.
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
    use burn::tensor::{Device, Tensor, TensorData};

    let device = Device::flex().autodiff();
    let feature_values = inputs.into_iter().flatten().collect::<Vec<_>>();
    let features = Tensor::<2>::from_data(
        TensorData::new(feature_values, [n_samples, n_features]),
        &device,
    );
    let labels = Tensor::<2>::from_data(TensorData::new(labels, [n_samples, 1]), &device);
    let ones = Tensor::<2>::ones([n_samples, 1], &device);
    let mut weights = Tensor::<2>::zeros([n_features, 1], &device).require_grad();
    let mut bias = Tensor::<2>::zeros([1, 1], &device).require_grad();

    for _ in 0..epochs {
        let probabilities = burn::tensor::activation::sigmoid(
            features.clone().matmul(weights.clone()) + bias.clone(),
        );
        let loss = (labels.clone() * probabilities.clone().log()
            + (ones.clone() - labels.clone()) * (ones.clone() - probabilities).log())
        .mean()
        .neg();
        let gradients = loss.backward();
        let weight_gradient = weights
            .grad(&gradients)?
            .into_data()
            .try_to_vec::<f32>()
            .ok()?;
        let bias_gradient = bias
            .grad(&gradients)?
            .into_data()
            .try_to_vec::<f32>()
            .ok()?;
        let mut weight_values = weights.into_data().try_to_vec::<f32>().ok()?;
        let mut bias_values = bias.into_data().try_to_vec::<f32>().ok()?;
        for (weight, gradient) in weight_values.iter_mut().zip(weight_gradient) {
            *weight -= lr * gradient;
        }
        bias_values[0] -= lr * bias_gradient[0];
        if weight_values.iter().any(|weight| !weight.is_finite()) || !bias_values[0].is_finite() {
            return None;
        }
        weights = Tensor::<2>::from_data(TensorData::new(weight_values, [n_features, 1]), &device)
            .require_grad();
        bias = Tensor::<2>::from_data(TensorData::new(bias_values, [1, 1]), &device).require_grad();
    }

    Some((
        weights.into_data().try_to_vec::<f32>().ok()?,
        bias.into_data().try_to_vec::<f32>().ok()?[0],
    ))
}

/// Save a versioned logistic-regression artifact as JSON.
pub fn save_model(path: &str, weights: &[f32], bias: f32) -> std::io::Result<()> {
    save_model_artifact(path, LOGISTIC_MODEL_V1, weights, bias, &[], &[])
}

pub fn save_model_with_scaling(
    path: &str,
    weights: &[f32],
    bias: f32,
    feature_means: &[f32],
    feature_scales: &[f32],
) -> std::io::Result<()> {
    if feature_means.len() != weights.len()
        || feature_scales.len() != weights.len()
        || weights.len() != MODEL_FEATURE_NAMES.len()
        || feature_scales
            .iter()
            .any(|scale| !scale.is_finite() || *scale <= 0.0)
        || feature_means.iter().any(|mean| !mean.is_finite())
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Feature normalization must provide one finite mean and positive scale per weight",
        ));
    }
    save_model_artifact(
        path,
        LOGISTIC_MODEL_VERSION,
        weights,
        bias,
        feature_means,
        feature_scales,
    )
}

fn save_model_artifact(
    path: &str,
    model_version: &str,
    weights: &[f32],
    bias: f32,
    feature_means: &[f32],
    feature_scales: &[f32],
) -> std::io::Result<()> {
    use std::fs;
    if weights.is_empty() || !bias.is_finite() || weights.iter().any(|weight| !weight.is_finite()) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Model parameters must be finite and include at least one weight",
        ));
    }
    let artifact = SavedLogisticModel {
        model_version: model_version.to_string(),
        feature_count: weights.len(),
        weights: weights.to_vec(),
        bias,
        feature_means: feature_means.to_vec(),
        feature_scales: feature_scales.to_vec(),
        feature_names: if model_version == LOGISTIC_MODEL_VERSION {
            MODEL_FEATURE_NAMES
                .iter()
                .map(|name| (*name).to_string())
                .collect()
        } else {
            Vec::new()
        },
    };
    let contents = serde_json::to_vec_pretty(&artifact)
        .map_err(|error| std::io::Error::other(format!("Failed to encode model: {error}")))?;
    fs::write(path, contents)
}

/// Load a versioned JSON artifact, with read support for existing two-line files.
pub fn load_model_artifact(path: &str) -> Option<SavedLogisticModel> {
    use std::fs;
    let path_buf = PathBuf::from(path);
    let metadata = fs::metadata(&path_buf).ok()?;
    let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    let file_len = metadata.len();
    let contents = fs::read(&path_buf).ok()?;
    let fingerprint = format!("{:x}", Sha256::digest(&contents));
    if let Ok(mut cache) = MODEL_CACHE.lock() {
        if let Some((cached_modified, cached_len, cached_fingerprint, artifact)) =
            cache.get(&path_buf)
        {
            if *cached_modified == modified
                && *cached_len == file_len
                && *cached_fingerprint == fingerprint
            {
                return verify_artifact_checksum(&path_buf, &contents, artifact)
                    .then(|| artifact.clone());
            }
        }
    }

    let data = std::str::from_utf8(&contents).ok()?;
    let artifact = if let Ok(artifact) = serde_json::from_str::<SavedLogisticModel>(data) {
        let supported_version = matches!(
            artifact.model_version.as_str(),
            LOGISTIC_MODEL_V1 | LOGISTIC_MODEL_V2 | LOGISTIC_MODEL_VERSION
        );
        let scaling_valid = if artifact.model_version == LOGISTIC_MODEL_VERSION {
            artifact.feature_count == MODEL_FEATURE_NAMES.len()
                && artifact.feature_means.len() == artifact.feature_count
                && artifact.feature_scales.len() == artifact.feature_count
                && artifact.feature_means.iter().all(|mean| mean.is_finite())
                && artifact
                    .feature_scales
                    .iter()
                    .all(|scale| scale.is_finite() && *scale > 0.0)
                && artifact.feature_names
                    == MODEL_FEATURE_NAMES
                        .iter()
                        .map(|name| (*name).to_string())
                        .collect::<Vec<_>>()
        } else if artifact.model_version == LOGISTIC_MODEL_V2 {
            artifact.feature_means.len() == artifact.feature_count
                && artifact.feature_scales.len() == artifact.feature_count
                && artifact.feature_means.iter().all(|mean| mean.is_finite())
                && artifact
                    .feature_scales
                    .iter()
                    .all(|scale| scale.is_finite() && *scale > 0.0)
                && artifact.feature_names.is_empty()
        } else {
            artifact.feature_means.is_empty()
                && artifact.feature_scales.is_empty()
                && artifact.feature_names.is_empty()
        };
        if !supported_version
            || artifact.feature_count != artifact.weights.len()
            || artifact.feature_count == 0
            || !artifact.bias.is_finite()
            || artifact.weights.iter().any(|weight| !weight.is_finite())
            || !scaling_valid
        {
            return None;
        }
        artifact
    } else {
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
        if weights.is_empty()
            || !bias.is_finite()
            || weights.iter().any(|weight| !weight.is_finite())
        {
            return None;
        }
        SavedLogisticModel {
            model_version: "legacy-logistic-regression".to_string(),
            feature_count: weights.len(),
            weights,
            bias,
            feature_means: Vec::new(),
            feature_scales: Vec::new(),
            feature_names: Vec::new(),
        }
    };

    if !verify_artifact_checksum(&path_buf, &contents, &artifact) {
        return None;
    }
    if let Ok(mut cache) = MODEL_CACHE.lock() {
        cache.put(
            path_buf,
            (modified, file_len, fingerprint, artifact.clone()),
        );
    }
    Some(artifact)
}

/// Verify checksum metadata for current artifacts and any legacy artifact that
/// already has a checksum sidecar. This preserves old v1/v2 compatibility while
/// making every newly trained v3 artifact fail closed if its sidecar is missing
/// or does not match the bytes being loaded.
fn verify_artifact_checksum(
    artifact_path: &std::path::Path,
    contents: &[u8],
    artifact: &SavedLogisticModel,
) -> bool {
    let sidecar_path = artifact_path.with_extension("json");
    let sidecar_bytes = match std::fs::read(&sidecar_path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return artifact.model_version != LOGISTIC_MODEL_VERSION;
        }
        Err(_) => return false,
    };
    let metadata: serde_json::Value = match serde_json::from_slice(&sidecar_bytes) {
        Ok(metadata) => metadata,
        Err(_) => return artifact.model_version != LOGISTIC_MODEL_VERSION,
    };
    let Some(expected) = metadata
        .get("artifact_sha256")
        .and_then(serde_json::Value::as_str)
    else {
        return artifact.model_version != LOGISTIC_MODEL_VERSION;
    };
    expected == format!("{:x}", Sha256::digest(contents))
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
    let artifact = load_model_artifact(path)
        .ok_or_else(|| format!("No compatible trained model is available at {path}"))?;
    predict_with_artifact(input_data, &artifact)
}

pub fn predict_with_artifact(
    input_data: Vec<f32>,
    artifact: &SavedLogisticModel,
) -> Result<Vec<f32>, String> {
    predict_batch_with_artifact(&[input_data], artifact)
}

/// Evaluate a batch using the same Burn backend, feature scaling, and artifact
/// validation as single-row inference. Trainers use this path for holdout
/// evaluation so reported metrics match production predictions.
pub fn predict_batch_with_artifact(
    input_data: &[Vec<f32>],
    artifact: &SavedLogisticModel,
) -> Result<Vec<f32>, String> {
    if input_data.is_empty() {
        return Err("Prediction batch must contain at least one row".to_string());
    }
    if input_data.iter().any(|row| {
        row.len() != artifact.feature_count || row.iter().any(|value| !value.is_finite())
    }) {
        return Err("Prediction rows must match the model feature count and be finite".to_string());
    }
    let expected_names: Vec<String> = MODEL_FEATURE_NAMES
        .iter()
        .map(|name| (*name).to_string())
        .collect();
    let artifact_schema_valid = match artifact.model_version.as_str() {
        LOGISTIC_MODEL_VERSION => {
            artifact.feature_count == MODEL_FEATURE_NAMES.len()
                && artifact.feature_names == expected_names
                && artifact.feature_means.len() == artifact.feature_count
                && artifact.feature_scales.len() == artifact.feature_count
                && artifact.feature_means.iter().all(|value| value.is_finite())
                && artifact
                    .feature_scales
                    .iter()
                    .all(|value| value.is_finite() && *value > 0.0)
        }
        LOGISTIC_MODEL_V2 => {
            artifact.feature_names.is_empty()
                && artifact.feature_means.len() == artifact.feature_count
                && artifact.feature_scales.len() == artifact.feature_count
                && artifact.feature_means.iter().all(|value| value.is_finite())
                && artifact
                    .feature_scales
                    .iter()
                    .all(|value| value.is_finite() && *value > 0.0)
        }
        LOGISTIC_MODEL_V1 | "legacy-logistic-regression" => {
            artifact.feature_names.is_empty()
                && artifact.feature_means.is_empty()
                && artifact.feature_scales.is_empty()
        }
        _ => false,
    };
    if !artifact_schema_valid
        || artifact.weights.iter().any(|weight| !weight.is_finite())
        || !artifact.bias.is_finite()
    {
        return Err(
            "Model artifact has an unsupported version, feature schema, or invalid parameters"
                .to_string(),
        );
    }
    // Keep the persisted artifact format stable while running inference through
    // Burn's CPU tensor backend. The feature-count checks above guarantee the
    // tensor dimensions agree with the registered model.
    use burn::tensor::{Device, Tensor, TensorData};

    let device = Device::flex();
    let row_count = input_data.len();
    let feature_count = artifact.feature_count;
    let input_values: Vec<f32> = if matches!(
        artifact.model_version.as_str(),
        LOGISTIC_MODEL_V2 | LOGISTIC_MODEL_VERSION
    ) {
        input_data
            .iter()
            .flat_map(|row| {
                row.iter()
                    .zip(&artifact.feature_means)
                    .zip(&artifact.feature_scales)
                    .map(|((value, mean), scale)| (value - mean) / scale)
            })
            .collect()
    } else {
        input_data.iter().flatten().copied().collect()
    };
    let input = Tensor::<2>::from_data(
        TensorData::new(input_values, [row_count, feature_count]),
        &device,
    );
    let weights = Tensor::<2>::from_data(
        TensorData::new(artifact.weights.clone(), [feature_count, 1]),
        &device,
    );
    burn::tensor::activation::sigmoid(input.matmul(weights).add_scalar(artifact.bias))
        .try_into_data()
        .map_err(|error| format!("Burn inference failed: {error}"))?
        .try_to_vec::<f32>()
        .map_err(|error| format!("Failed to read Burn inference output: {error}"))
}

#[cfg(test)]
mod tests {
    use super::{train_linear_model, LOGISTIC_MODEL_VERSION};
    use crate::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES;
    use sha2::{Digest, Sha256};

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

    #[test]
    fn burn_inference_matches_saved_logistic_artifact() {
        let path =
            std::env::temp_dir().join(format!("burn-inference-{}.mdl", uuid::Uuid::new_v4()));
        let path_str = path.to_str().expect("temp path is UTF-8");
        super::save_model(path_str, &[1.0, -1.0], 0.0).expect("save artifact");

        let output = super::predict_with_saved_model(vec![2.0, 1.0], path_str)
            .expect("Burn should infer from the artifact");
        assert_eq!(output.len(), 1);
        assert!((output[0] - 1.0 / (1.0 + (-1.0_f32).exp())).abs() < 1e-6);
        let batch = super::predict_batch_with_artifact(
            &[vec![2.0, 1.0], vec![1.0, 2.0]],
            &super::load_model_artifact(path_str).expect("load Burn test artifact"),
        )
        .expect("Burn should evaluate a batch");
        assert_eq!(batch.len(), 2);
        assert!((batch[0] - output[0]).abs() < 1e-6);
        assert!(batch[1] < batch[0]);

        std::fs::remove_file(&path).expect("remove test artifact");
    }

    #[test]
    fn v3_artifacts_bind_normalization_to_the_canonical_feature_order() {
        let path = std::env::temp_dir().join(format!("burn-v3-{}.mdl", uuid::Uuid::new_v4()));
        let path_str = path.to_str().expect("temp path is UTF-8");
        let mut weights = [0.0; 8];
        weights[0] = 1.0;
        super::save_model_with_scaling(path_str, &weights, 0.0, &[1.0; 8], &[2.0; 8])
            .expect("save v3 artifact");
        write_burn_checksum_sidecar(&path);
        let artifact = super::load_model_artifact(path_str).expect("load v3 artifact");
        assert_eq!(artifact.model_version, LOGISTIC_MODEL_VERSION);
        assert_eq!(artifact.feature_names.len(), MODEL_FEATURE_NAMES.len());
        assert_eq!(
            super::predict_with_artifact(vec![1.0; 8], &artifact).unwrap(),
            vec![0.5]
        );
        let batch = super::predict_batch_with_artifact(
            &[vec![3.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0]],
            &artifact,
        )
        .expect("evaluate normalized v3 rows with Burn");
        assert!((batch[0] - 1.0 / (1.0 + (-1.0_f32).exp())).abs() < 1e-6);

        let mut mismatched = artifact;
        mismatched.feature_names.swap(0, 1);
        assert!(super::predict_with_artifact(vec![0.0; 8], &mismatched).is_err());
        std::fs::remove_file(&path).expect("remove test artifact");
        std::fs::remove_file(path.with_extension("json")).expect("remove test sidecar");
    }

    #[test]
    fn v3_artifact_loader_rejects_missing_or_tampered_checksum_sidecar() {
        let path = std::env::temp_dir().join(format!("burn-checksum-{}.mdl", uuid::Uuid::new_v4()));
        let path_str = path.to_str().expect("temp path is UTF-8");
        super::save_model_with_scaling(path_str, &[0.0; 8], 0.0, &[0.0; 8], &[1.0; 8])
            .expect("save v3 artifact");
        let sidecar = path.with_extension("json");

        assert!(super::load_model_artifact(path_str).is_none());
        write_burn_checksum_sidecar(&path);
        assert!(super::load_model_artifact(path_str).is_some());

        std::fs::write(&sidecar, r#"{"artifact_sha256":"0000000000000000000000000000000000000000000000000000000000000000"}"#)
            .expect("write bad checksum sidecar");
        assert!(super::load_model_artifact(path_str).is_none());

        write_burn_checksum_sidecar(&path);
        let mut artifact = std::fs::read(&path).expect("read artifact");
        let weight = artifact
            .windows(b"0.0".len())
            .position(|window| window == b"0.0")
            .expect("find a serialized weight");
        artifact[weight] = b'1';
        std::fs::write(&path, artifact).expect("tamper artifact without changing its size");
        assert!(super::load_model_artifact(path_str).is_none());

        std::fs::remove_file(path).expect("remove test artifact");
        std::fs::remove_file(sidecar).expect("remove test sidecar");
    }

    fn write_burn_checksum_sidecar(path: &std::path::Path) {
        let digest = format!(
            "{:x}",
            Sha256::digest(std::fs::read(path).expect("read artifact"))
        );
        std::fs::write(
            path.with_extension("json"),
            serde_json::json!({ "artifact_sha256": digest }).to_string(),
        )
        .expect("write checksum sidecar");
    }
}
