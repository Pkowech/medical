use crate::modules::analytics::core::feature_extraction::MODEL_FEATURE_NAMES;
use crate::observability::metrics as obs_metrics;
use linfa::prelude::*;
use linfa_linear::LinearRegression;
use lru::LruCache;
use ndarray::Array1;
use ndarray::Array2;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    num::NonZeroUsize,
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PerformanceModel {
    pub model_version: String,
    pub coefficients: Vec<f64>,
    pub intercept: f64,
    #[serde(default)]
    pub feature_means: Vec<f64>,
    #[serde(default)]
    pub feature_scales: Vec<f64>,
    #[serde(default)]
    pub feature_names: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct ActivePerformanceArtifact {
    version: String,
    artifact_path: String,
}

pub const PERFORMANCE_MODEL_VERSION: &str = "linfa-linear-v5";
pub const PERFORMANCE_FEATURE_SCHEMA_VERSION: &str = "linfa_performance_features_v5";
const PERFORMANCE_MODEL_V4: &str = "linfa-linear-v4";
const PERFORMANCE_MODEL_V3: &str = "linfa-linear-v3";
const PERFORMANCE_MODEL_V2: &str = "linfa-linear-v2";

type CachedModel<T> = (SystemTime, u64, String, T);

static MODEL_CACHE: Lazy<Mutex<LruCache<PathBuf, CachedModel<PerformanceModel>>>> =
    Lazy::new(|| Mutex::new(LruCache::new(NonZeroUsize::new(8).unwrap())));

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

/// Select a deterministic full-rank subset of normalized feature columns.
/// Constant and linearly redundant features carry no independent information
/// and make Linfa's least-squares matrix non-invertible.
fn independent_feature_columns(normalized: &Array2<f64>) -> Vec<usize> {
    let mut selected = Vec::new();
    let mut orthonormal_basis: Vec<Vec<f64>> = Vec::new();
    for column in 0..normalized.ncols() {
        let original: Vec<f64> = normalized.column(column).iter().copied().collect();
        let original_norm = original
            .iter()
            .map(|value| value * value)
            .sum::<f64>()
            .sqrt();
        if original_norm <= 1e-12 {
            continue;
        }

        let mut residual = original.clone();
        for basis in &orthonormal_basis {
            let projection = residual
                .iter()
                .zip(basis)
                .map(|(value, axis)| value * axis)
                .sum::<f64>();
            for (value, axis) in residual.iter_mut().zip(basis) {
                *value -= projection * axis;
            }
        }
        let residual_norm = residual
            .iter()
            .map(|value| value * value)
            .sum::<f64>()
            .sqrt();
        if residual_norm <= original_norm * 1e-10 {
            continue;
        }
        for value in &mut residual {
            *value /= residual_norm;
        }
        selected.push(column);
        orthonormal_basis.push(residual);
    }
    selected
}

/// Fit once, then persist and reuse the returned coefficients for inference.
pub fn train_performance_model(
    training_data: &Array2<f64>,
    targets: &Array1<f64>,
) -> Result<PerformanceModel, String> {
    validate_training_data(training_data, targets)?;
    let feature_means: Vec<f64> = (0..training_data.ncols())
        .map(|column| training_data.column(column).mean().unwrap_or(0.0))
        .collect();
    let feature_scales: Vec<f64> = (0..training_data.ncols())
        .map(|column| {
            let mean = feature_means[column];
            let variance = training_data
                .column(column)
                .iter()
                .map(|value| (value - mean).powi(2))
                .sum::<f64>()
                / training_data.nrows() as f64;
            let scale = variance.sqrt();
            if scale.is_finite() && scale > 1e-12 {
                scale
            } else {
                1.0
            }
        })
        .collect();
    let normalized = Array2::from_shape_fn(training_data.raw_dim(), |(row, column)| {
        (training_data[(row, column)] - feature_means[column]) / feature_scales[column]
    });
    let active_columns = independent_feature_columns(&normalized);
    let feature_names = if training_data.ncols() == MODEL_FEATURE_NAMES.len() {
        MODEL_FEATURE_NAMES
            .iter()
            .map(|name| (*name).to_string())
            .collect()
    } else {
        Vec::new()
    };
    if active_columns.is_empty() {
        let model = PerformanceModel {
            model_version: PERFORMANCE_MODEL_VERSION.to_string(),
            coefficients: vec![0.0; training_data.ncols()],
            intercept: targets.mean().unwrap_or(0.0),
            feature_means,
            feature_scales,
            feature_names,
        };
        return Ok(model);
    }
    let independent = Array2::from_shape_fn(
        (normalized.nrows(), active_columns.len()),
        |(row, column)| normalized[(row, active_columns[column])],
    );
    let dataset = Dataset::new(independent, targets.clone());
    match LinearRegression::new().fit(&dataset) {
        Ok(fitted) => {
            let mut coefficients = vec![0.0; training_data.ncols()];
            for (fitted_index, &feature_index) in active_columns.iter().enumerate() {
                coefficients[feature_index] = fitted.params()[fitted_index];
            }
            let model = PerformanceModel {
                model_version: PERFORMANCE_MODEL_VERSION.to_string(),
                coefficients,
                intercept: fitted.intercept(),
                feature_means,
                feature_scales,
                feature_names,
            };
            if !model.intercept.is_finite()
                || model.coefficients.is_empty()
                || model.coefficients.iter().any(|value| !value.is_finite())
            {
                obs_metrics::inc_linfa_failure();
                return Err("Linfa training produced non-finite model parameters".to_string());
            }
            Ok(model)
        }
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
    let legacy = model.model_version == "linfa-linear-v1";
    let scaled = matches!(
        model.model_version.as_str(),
        PERFORMANCE_MODEL_V2
            | PERFORMANCE_MODEL_V3
            | PERFORMANCE_MODEL_V4
            | PERFORMANCE_MODEL_VERSION
    );
    if (!legacy && !scaled)
        || model.coefficients.is_empty()
        || !model.intercept.is_finite()
        || model.coefficients.iter().any(|value| !value.is_finite())
    {
        obs_metrics::inc_linfa_failure();
        return Err("Unsupported or invalid Linfa model artifact".to_string());
    }
    if !legacy
        && (model.feature_means.len() != model.coefficients.len()
            || model.feature_scales.len() != model.coefficients.len()
            || (matches!(
                model.model_version.as_str(),
                PERFORMANCE_MODEL_V3 | PERFORMANCE_MODEL_V4 | PERFORMANCE_MODEL_VERSION
            ) && ((model.coefficients.len() == MODEL_FEATURE_NAMES.len()
                && model.feature_names
                    != MODEL_FEATURE_NAMES
                        .iter()
                        .map(|name| (*name).to_string())
                        .collect::<Vec<_>>())
                || (model.coefficients.len() != MODEL_FEATURE_NAMES.len()
                    && !model.feature_names.is_empty())))
            || (model.model_version == PERFORMANCE_MODEL_V2 && !model.feature_names.is_empty())
            || model.feature_means.iter().any(|value| !value.is_finite())
            || model
                .feature_scales
                .iter()
                .any(|value| !value.is_finite() || *value <= 0.0))
    {
        return Err("Invalid Linfa feature scaling metadata".to_string());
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
        row.iter().enumerate().zip(&model.coefficients).fold(
            model.intercept,
            |sum, ((index, feature), weight)| {
                let normalized = if !scaled {
                    *feature
                } else {
                    (feature - model.feature_means[index]) / model.feature_scales[index]
                };
                sum + normalized * weight
            },
        )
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
    let path_buf = PathBuf::from(path);
    let metadata = std::fs::metadata(&path_buf)
        .map_err(|error| format!("Failed to inspect model artifact: {error}"))?;
    let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    let file_len = metadata.len();
    let contents =
        std::fs::read(&path_buf).map_err(|error| format!("Failed to read model: {error}"))?;
    let fingerprint = format!("{:x}", Sha256::digest(&contents));
    if let Ok(mut cache) = MODEL_CACHE.lock() {
        if let Some((cached_modified, cached_len, cached_fingerprint, model)) = cache.get(&path_buf)
        {
            if *cached_modified == modified
                && *cached_len == file_len
                && *cached_fingerprint == fingerprint
            {
                return Ok(model.clone());
            }
        }
    }

    let model: PerformanceModel = serde_json::from_slice(&contents)
        .map_err(|error| format!("Invalid Linfa model artifact: {error}"))?;
    let legacy = model.model_version == "linfa-linear-v1";
    let scaled = matches!(
        model.model_version.as_str(),
        PERFORMANCE_MODEL_V2
            | PERFORMANCE_MODEL_V3
            | PERFORMANCE_MODEL_V4
            | PERFORMANCE_MODEL_VERSION
    );
    if (!legacy && !scaled)
        || model.coefficients.is_empty()
        || !model.intercept.is_finite()
        || model.coefficients.iter().any(|value| !value.is_finite())
    {
        return Err("Unsupported or invalid Linfa model artifact".to_string());
    }
    if !legacy
        && (model.feature_means.len() != model.coefficients.len()
            || model.feature_scales.len() != model.coefficients.len()
            || (matches!(
                model.model_version.as_str(),
                PERFORMANCE_MODEL_V3 | PERFORMANCE_MODEL_V4 | PERFORMANCE_MODEL_VERSION
            ) && ((model.coefficients.len() == MODEL_FEATURE_NAMES.len()
                && model.feature_names
                    != MODEL_FEATURE_NAMES
                        .iter()
                        .map(|name| (*name).to_string())
                        .collect::<Vec<_>>())
                || (model.coefficients.len() != MODEL_FEATURE_NAMES.len()
                    && !model.feature_names.is_empty())))
            || (model.model_version == PERFORMANCE_MODEL_V2 && !model.feature_names.is_empty())
            || model.feature_means.iter().any(|value| !value.is_finite())
            || model
                .feature_scales
                .iter()
                .any(|value| !value.is_finite() || *value <= 0.0))
    {
        return Err("Invalid Linfa feature scaling metadata".to_string());
    }
    if let Ok(mut cache) = MODEL_CACHE.lock() {
        cache.put(path_buf, (modified, file_len, fingerprint, model.clone()));
    }
    Ok(model)
}

/// Load a Linfa artifact and verify its metadata checksum for v4 and v5
/// artifacts. Earlier versions remain readable while deployments are upgraded.
pub fn load_verified_performance_model(path: &str) -> Result<PerformanceModel, String> {
    load_verified_performance_model_with_version(path).map(|(model, _)| model)
}

/// Load and verify the selected immutable artifact, returning its manifest
/// version from the same active-pointer read used to choose the artifact.
pub fn load_verified_performance_model_with_version(
    path: &str,
) -> Result<(PerformanceModel, String), String> {
    let (artifact_path, active_version) = resolve_active_performance_artifact(Path::new(path))?;
    let artifact_path_str = artifact_path
        .to_str()
        .ok_or_else(|| "Linfa artifact path is not valid UTF-8".to_string())?;
    let model = load_performance_model(artifact_path_str)?;
    if matches!(
        model.model_version.as_str(),
        PERFORMANCE_MODEL_V4 | PERFORMANCE_MODEL_VERSION
    ) {
        let metadata_path = artifact_path.with_extension("metadata.json");
        let metadata_bytes = std::fs::read(&metadata_path).map_err(|error| {
            format!(
                "Missing Linfa {} metadata sidecar {}: {error}",
                model.model_version,
                metadata_path.display()
            )
        })?;
        let metadata: serde_json::Value = serde_json::from_slice(&metadata_bytes)
            .map_err(|error| format!("Invalid Linfa metadata sidecar: {error}"))?;
        let expected = metadata
            .get("artifact_sha256")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| "Linfa metadata has no artifact_sha256".to_string())?;
        if model.model_version == PERFORMANCE_MODEL_VERSION
            && metadata
                .get("feature_schema_version")
                .and_then(serde_json::Value::as_str)
                != Some("linfa_performance_features_v5")
        {
            return Err("Linfa v5 metadata has an unsupported feature schema".to_string());
        }
        let artifact = std::fs::read(&artifact_path)
            .map_err(|error| format!("Failed to read Linfa artifact: {error}"))?;
        let actual = format!("{:x}", Sha256::digest(artifact));
        if expected != actual {
            return Err("Linfa artifact checksum does not match its metadata".to_string());
        }
    }
    let version = active_version.unwrap_or_else(|| model.model_version.clone());
    Ok((model, version))
}

/// Return the immutable artifact version selected by the active manifest, or
/// the model format version for a legacy deployment without a manifest.
pub fn active_performance_model_version(path: &str) -> Result<String, String> {
    let configured_path = Path::new(path);
    let (_, active_version) = resolve_active_performance_artifact(configured_path)?;
    active_version.map_or_else(
        || load_performance_model(path).map(|model| model.model_version),
        Ok,
    )
}

/// Whether a configured active slot has either a legacy artifact or a
/// manifest-backed versioned artifact source.
pub fn performance_model_source_exists(path: &Path) -> bool {
    path.is_file() || path.with_extension("active.json").is_file()
}

/// Resolve a single-file active pointer to its immutable artifact version.
/// Legacy deployments without a pointer continue to use the configured path.
fn resolve_active_performance_artifact(path: &Path) -> Result<(PathBuf, Option<String>), String> {
    let manifest_path = path.with_extension("active.json");
    if !manifest_path.is_file() {
        return Ok((path.to_path_buf(), None));
    }

    let manifest: ActivePerformanceArtifact = serde_json::from_slice(
        &std::fs::read(&manifest_path)
            .map_err(|error| format!("Failed to read Linfa active manifest: {error}"))?,
    )
    .map_err(|error| format!("Invalid Linfa active manifest: {error}"))?;
    if manifest.version.is_empty()
        || !manifest
            .version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("Linfa active manifest has an invalid version".to_string());
    }

    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "Linfa active path has no valid file stem".to_string())?;
    let expected_name = format!("{stem}.{}.json", manifest.version);
    if manifest.artifact_path != expected_name {
        return Err("Linfa active manifest points outside the versioned artifact set".to_string());
    }

    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let artifact_path = parent.join(expected_name);
    if !artifact_path.is_file() {
        return Err(format!(
            "Active Linfa artifact is missing: {}",
            artifact_path.display()
        ));
    }
    Ok((artifact_path, Some(manifest.version)))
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
    fn linfa_active_manifest_resolves_versioned_artifact_and_rejects_path_escape() {
        let directory =
            std::env::temp_dir().join(format!("linfa-active-manifest-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).expect("create model directory");
        let active_path = directory.join("performance.json");
        let artifact_name = "performance.123-seed42-7.json";
        let artifact_path = directory.join(artifact_name);
        std::fs::write(&artifact_path, b"versioned model").expect("write versioned artifact");
        let manifest_path = active_path.with_extension("active.json");
        std::fs::write(
            &manifest_path,
            serde_json::json!({
                "version": "123-seed42-7",
                "artifact_path": artifact_name,
            })
            .to_string(),
        )
        .expect("write active manifest");

        assert_eq!(
            resolve_active_performance_artifact(&active_path).expect("resolve active artifact"),
            (artifact_path, Some("123-seed42-7".to_string()))
        );
        assert_eq!(
            active_performance_model_version(active_path.to_str().expect("path is UTF-8"))
                .expect("read active version"),
            "123-seed42-7"
        );

        std::fs::write(
            &manifest_path,
            serde_json::json!({
                "version": "123-seed42-7",
                "artifact_path": "../outside.json",
            })
            .to_string(),
        )
        .expect("write invalid active manifest");
        assert!(resolve_active_performance_artifact(&active_path)
            .unwrap_err()
            .contains("outside"));
        std::fs::remove_dir_all(directory).expect("remove model directory");
    }

    #[test]
    fn linfa_model_source_detection_supports_legacy_and_manifest_layouts() {
        let directory =
            std::env::temp_dir().join(format!("linfa-model-source-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).expect("create model directory");
        let active_path = directory.join("performance.json");
        assert!(!performance_model_source_exists(&active_path));

        std::fs::write(&active_path, b"legacy model").expect("write legacy artifact");
        assert!(performance_model_source_exists(&active_path));
        std::fs::remove_file(&active_path).expect("remove legacy artifact");

        std::fs::write(active_path.with_extension("active.json"), b"manifest")
            .expect("write active manifest");
        assert!(performance_model_source_exists(&active_path));
        std::fs::remove_dir_all(directory).expect("remove model directory");
    }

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
    fn linfa_training_drops_constant_and_redundant_columns() {
        let training_data =
            Array2::from_shape_fn((16, MODEL_FEATURE_NAMES.len()), |(row, column)| {
                let value = row as f64;
                match column {
                    0 => value,
                    1 => value.powi(2),
                    2 => 0.5,
                    3 => 0.5,
                    4 => value * 2.0 + 1.0,
                    5 => value.sin(),
                    6 => value.cos(),
                    _ => value.powi(3),
                }
            });
        let targets = Array1::from_iter((0..16).map(|row| row as f64 / 15.0));

        let model = train_performance_model(&training_data, &targets)
            .expect("constant and redundant columns must not make training singular");

        assert_eq!(model.coefficients[2], 0.0);
        assert_eq!(model.coefficients[3], 0.0);
        assert_eq!(model.coefficients[4], 0.0);
        assert!(predict_with_performance_model(&model, &training_data)
            .expect("predict with expanded coefficient vector")
            .iter()
            .all(|prediction| prediction.is_finite()));
    }

    #[test]
    fn test_predict_performance_rejects_missing_training_labels() {
        let training_data = array![[1.0, 2.0], [2.0, 3.0]];
        let targets = ndarray::Array1::from_vec(vec![10.0]);
        let prediction_data = array![[3.0, 4.0]];

        assert!(predict_performance(&training_data, &targets, &prediction_data).is_err());
    }

    #[test]
    fn linfa_artifact_round_trips_and_rejects_wrong_feature_count() {
        let path = std::env::temp_dir().join(format!("linfa-model-{}.json", uuid::Uuid::new_v4()));
        let path_str = path.to_str().expect("temp path is UTF-8");
        let x = array![[0.0, 0.0], [1.0, 0.0], [0.0, 1.0], [1.0, 1.0]];
        let y = Array1::from_vec(vec![0.1, 0.4, 0.6, 0.9]);
        let trained = train_performance_model(&x, &y).expect("training data is valid");
        save_performance_model(&trained, path_str).expect("save model");

        let loaded = load_performance_model(path_str).expect("load model");
        let prediction = predict_with_performance_model(&loaded, &array![[0.5, 0.5]])
            .expect("predict with matching features");
        assert!(prediction[0].is_finite());
        assert!(predict_with_performance_model(&loaded, &array![[0.5]]).is_err());

        std::fs::remove_file(path).expect("remove test artifact");
    }

    #[test]
    fn production_width_linfa_artifact_pins_the_feature_order() {
        let x = Array2::from_shape_fn((20, MODEL_FEATURE_NAMES.len()), |(row, column)| {
            (((row + 2) * (column + 3) + row * column) % 23) as f64 / 23.0
        });
        let y = Array1::from_iter((0..20).map(|row| ((row * 7) % 20) as f64 / 20.0));
        let model = train_performance_model(&x, &y).expect("valid training data");
        assert_eq!(model.feature_names.len(), MODEL_FEATURE_NAMES.len());
        assert!(predict_with_performance_model(&model, &x).is_ok());

        let mut mismatched = model;
        mismatched.feature_names.swap(0, 1);
        assert!(predict_with_performance_model(&mismatched, &x).is_err());
    }

    #[test]
    fn checksum_bound_linfa_artifact_rejects_tampering_even_at_same_size() {
        let path =
            std::env::temp_dir().join(format!("linfa-verified-{}.json", uuid::Uuid::new_v4()));
        let metadata_path = path.with_extension("metadata.json");
        let path_str = path.to_str().expect("temp path is UTF-8");
        let x = Array2::from_shape_fn((24, MODEL_FEATURE_NAMES.len()), |(row, column)| {
            ((row * (column + 1) + column) % 17) as f64 / 17.0
        });
        let y = Array1::from_iter((0..24).map(|row| (row % 10) as f64 / 10.0));
        let model = train_performance_model(&x, &y).expect("valid training data");
        save_performance_model(&model, path_str).expect("save model");
        let artifact = std::fs::read(&path).expect("read model");
        let digest = format!("{:x}", Sha256::digest(&artifact));
        std::fs::write(
            &metadata_path,
            serde_json::json!({
                "artifact_sha256": digest,
                "feature_schema_version": "linfa_performance_features_v5"
            })
            .to_string(),
        )
        .expect("write metadata");

        assert!(load_verified_performance_model(path_str).is_ok());

        let mut tampered = artifact.clone();
        let coefficients = b"\"coefficients\"";
        let start = tampered
            .windows(coefficients.len())
            .position(|window| window == coefficients)
            .expect("coefficients field")
            + coefficients.len();
        let digit = (start..tampered.len())
            .find(|&index| tampered[index].is_ascii_digit())
            .expect("coefficient digit");
        tampered[digit] = if tampered[digit] == b'9' {
            b'8'
        } else {
            tampered[digit] + 1
        };
        assert_eq!(tampered.len(), artifact.len());
        std::fs::write(&path, tampered).expect("tamper model at same size");

        let error = load_verified_performance_model(path_str).unwrap_err();
        assert!(error.contains("checksum"));
        std::fs::remove_file(path).expect("remove model");
        std::fs::remove_file(metadata_path).expect("remove metadata");
    }

    #[test]
    fn v4_artifact_keeps_its_historical_feature_contract() {
        let path =
            std::env::temp_dir().join(format!("linfa-v4-compat-{}.json", uuid::Uuid::new_v4()));
        let metadata_path = path.with_extension("metadata.json");
        let model = PerformanceModel {
            model_version: PERFORMANCE_MODEL_V4.to_string(),
            coefficients: vec![0.0; MODEL_FEATURE_NAMES.len()],
            intercept: 0.5,
            feature_means: vec![0.0; MODEL_FEATURE_NAMES.len()],
            feature_scales: vec![1.0; MODEL_FEATURE_NAMES.len()],
            feature_names: MODEL_FEATURE_NAMES
                .iter()
                .map(|name| (*name).to_string())
                .collect(),
        };
        save_performance_model(&model, path.to_str().expect("UTF-8 path"))
            .expect("save legacy v4 artifact");
        let digest = format!("{:x}", Sha256::digest(std::fs::read(&path).unwrap()));
        std::fs::write(
            &metadata_path,
            serde_json::json!({ "artifact_sha256": digest }).to_string(),
        )
        .expect("write v4 checksum metadata");

        let loaded = load_verified_performance_model(path.to_str().expect("UTF-8 path"))
            .expect("load v4 artifact without v5 feature metadata");
        assert_eq!(loaded.model_version, PERFORMANCE_MODEL_V4);

        std::fs::remove_file(path).expect("remove v4 artifact");
        std::fs::remove_file(metadata_path).expect("remove v4 metadata");
    }
}
