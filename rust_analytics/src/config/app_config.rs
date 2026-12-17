use serde::Deserialize;
use std::env;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BktThresholds {
    pub strength: f64,
    pub weakness: f64,
}

impl Default for BktThresholds {
    fn default() -> Self {
        Self {
            strength: 0.75,
            weakness: 0.6,
        }
    }
}

impl BktThresholds {
    pub fn from_env() -> Result<Self, String> {
        let strength = optional_env("BKT_STRENGTH_THRESHOLD")?;
        let weakness = optional_env("BKT_WEAKNESS_THRESHOLD")?;
        Self::parse(strength.as_deref(), weakness.as_deref())
    }

    fn parse(strength: Option<&str>, weakness: Option<&str>) -> Result<Self, String> {
        let strength = parse_probability_threshold(
            "BKT_STRENGTH_THRESHOLD",
            strength,
            Self::default().strength,
        )?;
        let weakness = parse_probability_threshold(
            "BKT_WEAKNESS_THRESHOLD",
            weakness,
            Self::default().weakness,
        )?;
        if strength <= weakness {
            return Err(
                "BKT_STRENGTH_THRESHOLD must be greater than BKT_WEAKNESS_THRESHOLD".to_string(),
            );
        }

        Ok(Self { strength, weakness })
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LinfaSettings {
    pub enabled: bool,
    pub weight: f32,
}

impl Default for LinfaSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            weight: 0.4,
        }
    }
}

impl LinfaSettings {
    pub fn from_env() -> Result<Self, String> {
        let enabled = optional_env("LINFA_ENABLED")?;
        let weight = optional_env("LINFA_WEIGHT")?;
        Self::parse(enabled.as_deref(), weight.as_deref())
    }

    fn parse(enabled: Option<&str>, weight: Option<&str>) -> Result<Self, String> {
        let enabled = match enabled
            .map(str::trim)
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            None | Some("") => Self::default().enabled,
            Some("true") | Some("1") | Some("yes") => true,
            Some("false") | Some("0") | Some("no") => false,
            Some(_) => return Err("LINFA_ENABLED must be true/false, 1/0, or yes/no".to_string()),
        };
        let weight = match weight {
            None => Self::default().weight,
            Some(value) => {
                let parsed = value
                    .parse::<f32>()
                    .map_err(|_| "LINFA_WEIGHT must be a finite number between 0 and 1")?;
                if !parsed.is_finite() || !(0.0..=1.0).contains(&parsed) {
                    return Err("LINFA_WEIGHT must be a finite number between 0 and 1".to_string());
                }
                parsed
            }
        };
        Ok(Self { enabled, weight })
    }
}

fn parse_probability_threshold(
    name: &str,
    value: Option<&str>,
    default: f64,
) -> Result<f64, String> {
    let Some(value) = value else {
        return Ok(default);
    };
    let parsed = value
        .parse::<f64>()
        .map_err(|_| format!("{name} must be a finite number between 0 and 1"))?;
    if !parsed.is_finite() || !(0.0..=1.0).contains(&parsed) {
        return Err(format!("{name} must be a finite number between 0 and 1"));
    }
    Ok(parsed)
}

#[derive(Debug, Deserialize, Clone)]
pub struct DatabaseConfig {
    pub url: String,
}

#[derive(Debug, Deserialize, Clone)]
pub struct GrpcConfig {
    pub host: String,
    pub port: String,
}

#[derive(Debug, Deserialize, Clone)]
pub struct HttpConfig {
    pub host: String,
    pub port: String,
}

#[derive(Debug, Deserialize, Clone)]
pub struct AppConfig {
    pub database: DatabaseConfig,
    pub grpc: GrpcConfig,
    pub http: HttpConfig,
    pub jwt_secret: String,
    pub rust_api_key: String,
    pub bkt_strength_threshold: f64,
    pub bkt_weakness_threshold: f64,
    pub linfa_enabled: bool,
    pub linfa_weight: f64,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        dotenvy::dotenv().ok();

        let database_url =
            env::var("DATABASE_URL").map_err(|e| format!("DATABASE_URL not set: {}", e))?;
        let grpc_host = required_env("RUST_ANALYTICS_GRPC_HOST")?;
        let grpc_port = required_env("RUST_ANALYTICS_GRPC_PORT")?;
        let http_host = required_env("RUST_ANALYTICS_HOST")?;
        let http_port = env::var("PORT")
            .or_else(|_| env::var("RUST_ANALYTICS_PORT"))
            .map_err(|_| "PORT or RUST_ANALYTICS_PORT not set".to_string())?;
        let jwt_secret =
            env::var("JWT_SECRET").map_err(|e| format!("JWT_SECRET not set: {}", e))?;
        let rust_api_key = env::var("RUST_ANALYTICS_API_KEY").unwrap_or_default();

        let bkt_thresholds = BktThresholds::from_env()?;
        let linfa_settings = LinfaSettings::from_env()?;

        Ok(AppConfig {
            database: DatabaseConfig { url: database_url },
            grpc: GrpcConfig {
                host: grpc_host,
                port: grpc_port,
            },
            http: HttpConfig {
                host: http_host,
                port: http_port,
            },
            jwt_secret,
            rust_api_key,
            bkt_strength_threshold: bkt_thresholds.strength,
            bkt_weakness_threshold: bkt_thresholds.weakness,
            linfa_enabled: linfa_settings.enabled,
            linfa_weight: f64::from(linfa_settings.weight),
        })
    }
}

fn required_env(name: &str) -> Result<String, String> {
    env::var(name).map_err(|_| format!("{name} not set"))
}

fn optional_env(name: &str) -> Result<Option<String>, String> {
    match env::var(name) {
        Ok(value) => Ok(Some(value)),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(error) => Err(format!("{name} is not valid Unicode: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::{BktThresholds, LinfaSettings};

    #[test]
    fn bkt_thresholds_use_defaults_without_unrelated_runtime_settings() {
        assert_eq!(
            BktThresholds::parse(None, None).unwrap(),
            BktThresholds::default()
        );
    }

    #[test]
    fn bkt_thresholds_accept_valid_custom_values() {
        assert_eq!(
            BktThresholds::parse(Some("0.9"), Some("0.4")).unwrap(),
            BktThresholds {
                strength: 0.9,
                weakness: 0.4,
            }
        );
    }

    #[test]
    fn bkt_thresholds_reject_invalid_or_overlapping_values() {
        assert!(BktThresholds::parse(Some("NaN"), Some("0.4")).is_err());
        assert!(BktThresholds::parse(Some("1.1"), Some("0.4")).is_err());
        assert!(BktThresholds::parse(Some("0.5"), Some("0.5")).is_err());
        assert!(BktThresholds::parse(Some("0.4"), Some("0.5")).is_err());
    }

    #[test]
    fn linfa_settings_use_defaults_and_accept_valid_overrides() {
        assert_eq!(
            LinfaSettings::parse(None, None).unwrap(),
            LinfaSettings::default()
        );
        assert_eq!(
            LinfaSettings::parse(Some("no"), Some("0.25")).unwrap(),
            LinfaSettings {
                enabled: false,
                weight: 0.25
            }
        );
    }

    #[test]
    fn linfa_settings_reject_invalid_booleans_and_weights() {
        assert!(LinfaSettings::parse(Some("enabled"), None).is_err());
        assert!(LinfaSettings::parse(None, Some("NaN")).is_err());
        assert!(LinfaSettings::parse(None, Some("1.1")).is_err());
    }
}
