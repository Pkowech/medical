use std::path::PathBuf;

/// Root directory shared by offline model training and the running service.
/// Production deployments should point this at a persistent mounted volume.
pub fn model_root() -> PathBuf {
    std::env::var_os("RUST_ANALYTICS_MODEL_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("models"))
}

pub fn linfa_model_path() -> PathBuf {
    std::env::var_os("LINFA_MODEL_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|| model_root().join("linfa").join("performance.json"))
}
