use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};
use std::{fs, io};

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ActiveBurnArtifact {
    version: String,
    artifact_path: PathBuf,
    artifact_sha256: String,
}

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

/// Persist the Burn model pointer beside its versioned artifacts so a model
/// remains discoverable when the service is connected to a replacement DB.
pub fn publish_burn_model(user_id: &str, version: &str, artifact: &Path) -> io::Result<()> {
    publish_burn_model_in(&model_root(), user_id, version, artifact)
}

pub(crate) fn publish_burn_model_in(
    model_root: &Path,
    user_id: &str,
    version: &str,
    artifact: &Path,
) -> io::Result<()> {
    let user_id = uuid::Uuid::parse_str(user_id)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?
        .to_string();
    if version.is_empty()
        || !version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Burn model version contains unsupported characters",
        ));
    }

    let artifact = artifact
        .canonicalize()
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?;
    let root = model_root
        .canonicalize()
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?;
    if !artifact.starts_with(&root) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Burn model artifact must be inside RUST_ANALYTICS_MODEL_DIR",
        ));
    }
    let relative_artifact = artifact
        .strip_prefix(&root)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?
        .to_path_buf();
    let current_artifact = PathBuf::from("logistic_regression")
        .join(&user_id)
        .join(format!("{version}.mdl"));
    let legacy_artifact = PathBuf::from("burn")
        .join(&user_id)
        .join(format!("{version}.mdl"));
    if relative_artifact != current_artifact && relative_artifact != legacy_artifact {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Burn model artifact must be stored in its user's versioned model directory",
        ));
    }
    let manifest = ActiveBurnArtifact {
        version: version.to_string(),
        artifact_path: relative_artifact,
        artifact_sha256: format!("{:x}", Sha256::digest(fs::read(&artifact)?)),
    };
    let manifest_dir = root.join("logistic_regression").join(&user_id);
    fs::create_dir_all(&manifest_dir)?;
    let manifest_path = manifest_dir.join("active.json");
    let temp_path = manifest_dir.join(format!(".active-{}-{version}.tmp", std::process::id()));
    let encoded = serde_json::to_vec_pretty(&manifest)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    fs::write(&temp_path, encoded)?;
    replace_file(&temp_path, &manifest_path)?;
    Ok(())
}

/// Resolve the active Burn artifact from the shared model volume.
pub fn active_burn_model_path(user_id: &str) -> io::Result<PathBuf> {
    active_burn_model_path_in(&model_root(), user_id)
}

/// Prefer the database registry while allowing persisted model volumes to
/// survive database moves, row loss, or stale absolute artifact paths.
pub fn resolve_burn_model_path(
    user_id: &str,
    registered_model_path: Result<Option<String>, String>,
) -> Result<PathBuf, String> {
    resolve_burn_model_path_in(&model_root(), user_id, registered_model_path)
}

fn resolve_burn_model_path_in(
    model_root: &Path,
    user_id: &str,
    registered_model_path: Result<Option<String>, String>,
) -> Result<PathBuf, String> {
    match registered_model_path {
        Ok(Some(path)) => {
            let registered = Path::new(&path).canonicalize();
            if let Ok(registered) = registered {
                let root = model_root
                    .canonicalize()
                    .map_err(|error| format!("Failed to resolve model volume: {error}"))?;
                if !registered.starts_with(&root)
                    || !is_user_versioned_burn_artifact(&root, &registered, user_id)
                {
                    return Err(
                        "Registered Burn artifact is outside the user's versioned model directory"
                            .to_string(),
                    );
                }
                if registered.is_file() {
                    // The database registry is the primary active-model source.
                    // Promotion updates it before publishing the volume pointer,
                    // so a valid registered candidate must remain usable if
                    // pointer publication fails after the database commit.
                    return Ok(registered);
                }
            }
            active_burn_model_path_in(model_root, user_id).map_err(|error| {
                format!("Registered Burn artifact is unavailable and no valid model-volume manifest exists: {error}")
            })
        }
        Ok(None) => active_burn_model_path_in(model_root, user_id).map_err(|error| {
            format!("No active trained model is registered or deployed on the model volume: {error}")
        }),
        Err(registry_error) => active_burn_model_path_in(model_root, user_id).map_err(|manifest_error| {
            format!("Model registry lookup failed ({registry_error}) and no valid model-volume manifest exists ({manifest_error})")
        }),
    }
}

fn is_user_versioned_burn_artifact(root: &Path, artifact: &Path, user_id: &str) -> bool {
    let Ok(relative) = artifact.strip_prefix(root) else {
        return false;
    };
    let components = relative.components().collect::<Vec<_>>();
    if components.len() != 3
        || components
            .iter()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return false;
    }
    let layout = components[0].as_os_str();
    let owner = components[1].as_os_str();
    let filename = components[2].as_os_str().to_string_lossy();
    let valid_layout = layout == "logistic_regression" || layout == "burn";
    let valid_filename = Path::new(filename.as_ref())
        .file_stem()
        .and_then(|stem| stem.to_str())
        .is_some_and(|version| {
            !version.is_empty()
                && version
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric() || character == '-')
        })
        && Path::new(filename.as_ref())
            .extension()
            .is_some_and(|extension| extension == "mdl");
    valid_layout && owner == user_id && valid_filename
}

pub(crate) fn active_burn_model_path_in(model_root: &Path, user_id: &str) -> io::Result<PathBuf> {
    let user_id = uuid::Uuid::parse_str(user_id)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?
        .to_string();
    let root = model_root;
    let canonical_root = root.canonicalize()?;
    let manifest_path = root
        .join("logistic_regression")
        .join(&user_id)
        .join("active.json");
    let manifest: ActiveBurnArtifact = serde_json::from_slice(&fs::read(manifest_path)?)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    if manifest.version.is_empty()
        || !manifest
            .version
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
        || manifest
            .artifact_path
            .components()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid active Burn model manifest",
        ));
    }
    let current_artifact = PathBuf::from("logistic_regression")
        .join(&user_id)
        .join(format!("{}.mdl", manifest.version));
    let legacy_artifact = PathBuf::from("burn")
        .join(&user_id)
        .join(format!("{}.mdl", manifest.version));
    if manifest.artifact_path != current_artifact && manifest.artifact_path != legacy_artifact {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Active Burn model manifest does not point to this user's versioned artifact",
        ));
    }
    let artifact = root.join(manifest.artifact_path);
    let canonical_artifact = artifact.canonicalize()?;
    if !canonical_artifact.starts_with(&canonical_root) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Active Burn model artifact resolves outside the model volume",
        ));
    }
    if !canonical_artifact.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Active Burn model artifact is missing",
        ));
    }
    let actual_sha256 = format!("{:x}", Sha256::digest(fs::read(&canonical_artifact)?));
    if manifest.artifact_sha256.len() != 64
        || !manifest
            .artifact_sha256
            .eq_ignore_ascii_case(&actual_sha256)
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Active Burn model artifact checksum does not match its manifest",
        ));
    }
    Ok(artifact)
}

fn replace_file(source: &Path, destination: &Path) -> io::Result<()> {
    if !destination.exists() {
        return fs::rename(source, destination);
    }
    let backup = destination.with_extension(format!("backup-{}", std::process::id()));
    fs::rename(destination, &backup)?;
    match fs::rename(source, destination) {
        Ok(()) => {
            fs::remove_file(backup)?;
            Ok(())
        }
        Err(error) => {
            let _ = fs::rename(backup, destination);
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{active_burn_model_path_in, publish_burn_model_in, resolve_burn_model_path_in};
    use std::fs;

    #[test]
    fn burn_manifest_resolves_versioned_artifact_and_rejects_path_escape() {
        let temp = std::env::temp_dir().join(format!(
            "rust-analytics-burn-manifest-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp);
        fs::create_dir_all(&temp).expect("create temporary model root");
        let user_id = "00000000-0000-0000-0000-000000000001";
        let user_dir = temp.join("logistic_regression").join(user_id);
        fs::create_dir_all(&user_dir).expect("create model directory");
        let artifact = user_dir.join("v1-seed42-7.mdl");
        fs::write(&artifact, b"artifact").expect("write model artifact");

        publish_burn_model_in(&temp, user_id, "v1-seed42-7", &artifact)
            .expect("publish active model pointer");
        assert_eq!(
            active_burn_model_path_in(&temp, user_id).expect("resolve manifest"),
            artifact
        );
        assert_eq!(
            resolve_burn_model_path_in(&temp, user_id, Ok(None))
                .expect("registry-missing fallback"),
            artifact
        );
        assert_eq!(
            resolve_burn_model_path_in(&temp, user_id, Err("registry unavailable".to_string()))
                .expect("database-move fallback"),
            artifact
        );
        assert_eq!(
            resolve_burn_model_path_in(
                &temp,
                user_id,
                Ok(Some(
                    user_dir
                        .join("old-mount.mdl")
                        .to_string_lossy()
                        .into_owned()
                )),
            )
            .expect("stale-path fallback"),
            artifact
        );
        assert_eq!(
            resolve_burn_model_path_in(
                &temp,
                user_id,
                Ok(Some(artifact.to_string_lossy().into_owned())),
            )
            .expect("valid registry path preferred"),
            artifact.canonicalize().expect("canonical model artifact")
        );

        let promoted_artifact = user_dir.join("v2-candidate-8.mdl");
        fs::write(&promoted_artifact, b"newly promoted candidate")
            .expect("write newly promoted candidate");
        assert_eq!(
            resolve_burn_model_path_in(
                &temp,
                user_id,
                Ok(Some(promoted_artifact.to_string_lossy().into_owned())),
            )
            .expect("database registration remains authoritative before pointer publication"),
            promoted_artifact
                .canonicalize()
                .expect("canonical promoted artifact")
        );

        let no_manifest_root = temp.join("registered-only");
        let registered_only = no_manifest_root
            .join("logistic_regression")
            .join(user_id)
            .join("v3-candidate-9.mdl");
        fs::create_dir_all(registered_only.parent().expect("artifact parent"))
            .expect("create registered-only model directory");
        fs::write(&registered_only, b"registered database candidate")
            .expect("write registered-only model");
        assert_eq!(
            resolve_burn_model_path_in(
                &no_manifest_root,
                user_id,
                Ok(Some(registered_only.to_string_lossy().into_owned())),
            )
            .expect("registered artifact is usable without a volume manifest"),
            registered_only
                .canonicalize()
                .expect("canonical registered-only artifact")
        );

        fs::write(&artifact, b"tampered artifact").expect("tamper with deployed artifact");
        assert!(active_burn_model_path_in(&temp, user_id)
            .expect_err("checksum mismatch must reject artifact")
            .to_string()
            .contains("checksum"));

        fs::write(
            user_dir.join("active.json"),
            r#"{"version":"v1-seed42-7","artifact_path":"../../outside.mdl"}"#,
        )
        .expect("write invalid manifest");
        assert!(active_burn_model_path_in(&temp, user_id).is_err());
        let other_user_id = "00000000-0000-0000-0000-000000000003";
        let other_user_dir = temp.join("logistic_regression").join(other_user_id);
        fs::create_dir_all(&other_user_dir).expect("create other user directory");
        fs::write(
            other_user_dir.join("v1-seed42-7.mdl"),
            b"other user artifact",
        )
        .expect("write other user artifact");
        fs::write(
            user_dir.join("active.json"),
            r#"{"version":"v1-seed42-7","artifact_path":"logistic_regression/00000000-0000-0000-0000-000000000003/v1-seed42-7.mdl"}"#,
        )
        .expect("write cross-user manifest");
        assert!(active_burn_model_path_in(&temp, user_id).is_err());
        fs::remove_dir_all(temp).expect("remove temporary model root");
    }

    #[cfg(unix)]
    #[test]
    fn burn_manifest_rejects_symlinks_outside_model_volume() {
        let temp = std::env::temp_dir().join(format!(
            "rust-analytics-burn-symlink-test-{}",
            uuid::Uuid::new_v4()
        ));
        let model_root = temp.join("models");
        fs::create_dir_all(&model_root).expect("create temporary model root");
        let user_id = "00000000-0000-0000-0000-000000000002";
        let user_dir = model_root.join("logistic_regression").join(user_id);
        fs::create_dir_all(&user_dir).expect("create model directory");
        let outside = temp.join("outside.mdl");
        fs::write(&outside, b"outside artifact").expect("write outside artifact");
        std::os::unix::fs::symlink(&outside, user_dir.join("v1-seed42-9.mdl"))
            .expect("create artifact symlink");
        fs::write(
            user_dir.join("active.json"),
            r#"{"version":"v1-seed42-9","artifact_path":"logistic_regression/00000000-0000-0000-0000-000000000002/v1-seed42-9.mdl"}"#,
        )
        .expect("write symlink manifest");

        assert!(active_burn_model_path_in(&model_root, user_id).is_err());
        fs::remove_dir_all(temp).expect("remove temporary model root");
    }
}
