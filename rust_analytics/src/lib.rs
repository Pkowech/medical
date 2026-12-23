use actix_web::{web, App, HttpResponse, HttpServer, Responder};
use dotenvy::dotenv;
#[cfg(feature = "ml")]
use polars::frame::DataFrame;
#[cfg(feature = "ml")]
use polars::prelude::*;
use serde::{Deserialize, Serialize};
use sqlx::{Pool, Postgres};
use std::env;
use tonic::transport::Server;

// Import modules
pub mod api;
pub mod application;
pub mod config;
pub mod domain;
pub mod infrastructure;
pub mod modules;
pub mod observability;
#[cfg(feature = "ml")]
pub mod services;
pub mod shared;

// Re-export commonly used items
pub use api::middleware::auth::validate_token;
pub use api::middleware::Auth;
pub use infrastructure::database::init_pool;
#[cfg(feature = "ml")]
pub use modules::analytics;
pub use shared::error::{AnalyticsError, Result};

// Import generated gRPC code (disabled due to tonic compatibility)
pub mod analytics_proto {
    #![allow(clippy::double_must_use)]

    tonic::include_proto!("analytics");
}
use crate::api::grpc::MyAnalyticsService;
use crate::observability::metrics as obs_metrics;
use analytics_proto::analytics_service_server::AnalyticsServiceServer;

const MAX_GRPC_HTTP2_STREAMS: u32 = 512;

fn required_env(name: &str) -> std::io::Result<String> {
    env::var(name).map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("{name} must be configured"),
        )
    })
}

fn parse_legacy_http_api_enabled(value: Option<&str>) -> std::io::Result<bool> {
    match value.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        None | Some("") | Some("false") | Some("0") | Some("no") => Ok(false),
        Some("true") | Some("1") | Some("yes") => Ok(true),
        Some(_) => Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "RUST_ANALYTICS_LEGACY_HTTP_API must be true/false, 1/0, or yes/no",
        )),
    }
}

fn required_port(name: &str) -> std::io::Result<u16> {
    required_env(name)?.parse().map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("{name} must be a valid port number"),
        )
    })
}

fn parse_grpc_concurrency_limit(value: Option<&str>) -> std::io::Result<u32> {
    const DEFAULT_LIMIT: u32 = 32;
    const MAX_LIMIT: u32 = 256;

    let Some(value) = value else {
        return Ok(DEFAULT_LIMIT);
    };
    let limit = value.parse::<u32>().map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "RUST_ANALYTICS_GRPC_CONCURRENCY_LIMIT must be an integer from 1 to 256",
        )
    })?;
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "RUST_ANALYTICS_GRPC_CONCURRENCY_LIMIT must be an integer from 1 to 256",
        ));
    }
    Ok(limit)
}

// Define request and response structs for NestJS communication
#[derive(Debug, Serialize, Deserialize)]
pub struct UserIdRequest {
    #[serde(rename = "userId")]
    pub user_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UserSkillRequest {
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "skillId")]
    pub skill_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct AssessmentIdRequest {
    pub assessment_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LimitRequest {
    pub limit: i32,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UserIdsRequest {
    pub user_ids: Vec<String>,
}

#[cfg(feature = "ml")]
const LOGISTIC_MODEL_FEATURE_NAMES: [&str; 8] = [
    "completed_materials",
    "average_score",
    "study_time",
    "difficulty_preference",
    "learning_style",
    "engagement_level",
    "quiz_performance",
    "material_interaction",
];

#[cfg(feature = "ml")]
#[cfg(test)]
const UCI_STUDENT_FEATURE_NAMES: [&str; 8] = [
    "first_period_grade",
    "second_period_grade",
    "weekly_study_time",
    "prior_failures",
    "absences",
    "school_support",
    "paid_subject_classes",
    "extracurricular_activities",
];

#[cfg(feature = "ml")]
#[cfg(test)]
const UCI_DROPOUT_FEATURE_NAMES: [&str; 5] = [
    "first_semester_units_enrolled",
    "first_semester_evaluations",
    "first_semester_units_approved",
    "first_semester_average_grade",
    "first_semester_units_without_evaluation",
];

#[derive(Debug, Serialize, Deserialize)]
pub struct KnowledgeGapsRequest {
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "knowledgeGaps")]
    pub knowledge_gaps: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct QuizHistoryRequest {
    #[serde(rename = "userId")]
    pub user_id: String,
    pub options: Option<QuizHistoryOptions>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct QuizHistoryOptions {
    pub limit: Option<i32>,
    pub offset: Option<i32>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ProgressRecordsRequest {
    pub start: String,
    pub end: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PredictionRequest {
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "modelId")]
    pub model_id: Option<String>,
    pub features: Vec<f64>,
}

#[cfg(feature = "ml")]
#[cfg(test)]
fn parse_uci_student_performance(
    data: &[u8],
) -> std::result::Result<(Vec<Vec<f32>>, Vec<f32>), String> {
    let mut reader = csv::Reader::from_reader(data);
    let headers = reader
        .headers()
        .map_err(|error| format!("Invalid dataset CSV header: {error}"))?
        .clone();
    let required = [
        "studytime",
        "failures",
        "schoolsup",
        "paid",
        "activities",
        "absences",
        "G1",
        "G2",
        "G3",
    ];
    let indexes: Vec<usize> = required
        .iter()
        .map(|name| {
            headers
                .iter()
                .position(|header| header == *name)
                .ok_or_else(|| format!("Dataset is missing required column {name}"))
        })
        .collect::<std::result::Result<_, _>>()?;

    let parse_number = |record: &csv::StringRecord,
                        index: usize,
                        name: &str,
                        min: f32,
                        max: f32|
     -> std::result::Result<f32, String> {
        let value = record
            .get(index)
            .ok_or_else(|| format!("Dataset row is missing {name}"))?
            .parse::<f32>()
            .map_err(|error| format!("Invalid {name} in dataset: {error}"))?;
        if !value.is_finite() || !(min..=max).contains(&value) {
            return Err(format!("{name} must be between {min} and {max}"));
        }
        Ok(value)
    };
    let parse_yes_no = |record: &csv::StringRecord,
                        index: usize,
                        name: &str|
     -> std::result::Result<f32, String> {
        match record.get(index) {
            Some("yes") => Ok(1.0),
            Some("no") => Ok(0.0),
            Some(value) => Err(format!("Invalid {name} value {value:?} in dataset")),
            None => Err(format!("Dataset row is missing {name}")),
        }
    };

    let mut features = Vec::new();
    let mut labels = Vec::new();
    for record in reader.records() {
        let record = record.map_err(|error| format!("Invalid dataset row: {error}"))?;
        let study_time = parse_number(&record, indexes[0], "studytime", 1.0, 4.0)?;
        let failures = parse_number(&record, indexes[1], "failures", 0.0, 4.0)?;
        let school_support = parse_yes_no(&record, indexes[2], "schoolsup")?;
        let paid_classes = parse_yes_no(&record, indexes[3], "paid")?;
        let activities = parse_yes_no(&record, indexes[4], "activities")?;
        let absences = parse_number(&record, indexes[5], "absences", 0.0, 93.0)?;
        let first_period = parse_number(&record, indexes[6], "G1", 0.0, 20.0)?;
        let second_period = parse_number(&record, indexes[7], "G2", 0.0, 20.0)?;
        let final_grade = parse_number(&record, indexes[8], "G3", 0.0, 20.0)?;

        features.push(vec![
            first_period / 20.0,
            second_period / 20.0,
            study_time / 4.0,
            failures / 4.0,
            absences / 93.0,
            school_support,
            paid_classes,
            activities,
        ]);
        labels.push(if final_grade >= 10.0 { 1.0 } else { 0.0 });
    }

    if features.len() < 100 {
        return Err(format!(
            "Dataset contained only {} usable records; at least 100 are required",
            features.len()
        ));
    }
    Ok((features, labels))
}

#[cfg(feature = "ml")]
#[cfg(test)]
fn parse_uci_student_dropout(
    data: &[u8],
) -> std::result::Result<(Vec<Vec<f32>>, Vec<f32>), String> {
    let mut reader = csv::Reader::from_reader(data);
    let headers = reader
        .headers()
        .map_err(|error| format!("Invalid dataset CSV header: {error}"))?
        .clone();
    let required = [
        "Curricular units 1st sem (enrolled)",
        "Curricular units 1st sem (evaluations)",
        "Curricular units 1st sem (approved)",
        "Curricular units 1st sem (grade)",
        "Curricular units 1st sem (without evaluations)",
        "Target",
    ];
    let indexes: Vec<usize> = required
        .iter()
        .map(|name| {
            headers
                .iter()
                .position(|header| header == *name)
                .ok_or_else(|| format!("Dataset is missing required column {name}"))
        })
        .collect::<std::result::Result<_, _>>()?;

    let mut features = Vec::new();
    let mut labels = Vec::new();
    for record in reader.records() {
        let record = record.map_err(|error| format!("Invalid dataset row: {error}"))?;
        let label = match record.get(indexes[5]) {
            Some("Dropout") => 0.0,
            Some("Graduate") => 1.0,
            Some("Enrolled") => continue,
            Some(value) => return Err(format!("Invalid target value {value:?} in dataset")),
            None => return Err("Dataset row is missing Target".to_string()),
        };
        let parse_number =
            |column: usize, name: &str, max: f32| -> std::result::Result<f32, String> {
                let value = record
                    .get(column)
                    .ok_or_else(|| format!("Dataset row is missing {name}"))?
                    .parse::<f32>()
                    .map_err(|error| format!("Invalid {name} in dataset: {error}"))?;
                if !value.is_finite() || !(0.0..=max).contains(&value) {
                    return Err(format!("{name} must be between 0 and {max}"));
                }
                Ok(value / max)
            };

        features.push(vec![
            parse_number(indexes[0], UCI_DROPOUT_FEATURE_NAMES[0], 26.0)?,
            parse_number(indexes[1], UCI_DROPOUT_FEATURE_NAMES[1], 45.0)?,
            parse_number(indexes[2], UCI_DROPOUT_FEATURE_NAMES[2], 26.0)?,
            parse_number(indexes[3], UCI_DROPOUT_FEATURE_NAMES[3], 20.0)?,
            parse_number(indexes[4], UCI_DROPOUT_FEATURE_NAMES[4], 12.0)?,
        ]);
        labels.push(label);
    }

    if features.len() < 100 {
        return Err(format!(
            "Dataset contained only {} eligible records; at least 100 are required",
            features.len()
        ));
    }
    Ok((features, labels))
}

#[cfg(feature = "ml")]
#[cfg(test)]
struct UciStudentBenchmarkModel {
    weights: Vec<f32>,
    metrics: serde_json::Value,
}

#[cfg(feature = "ml")]
#[cfg(test)]
fn train_uci_student_benchmark(
    features: &[Vec<f32>],
    labels: &[f32],
) -> std::result::Result<UciStudentBenchmarkModel, String> {
    train_binary_benchmark(
        features,
        labels,
        &UCI_STUDENT_FEATURE_NAMES,
        320,
        serde_json::json!({
            "source": "UCI Student Performance",
            "sourceUrl": "https://archive.ics.uci.edu/dataset/320/student+performance",
            "datasetDoi": "10.24432/C5TG7T",
            "population": "Secondary-school students from two Portuguese schools",
            "target": "final G3 grade >= 10/20",
            "predictionPoint": "after second-period G2 grade"
        }),
    )
}

#[cfg(feature = "ml")]
#[cfg(test)]
fn train_uci_student_dropout_benchmark(
    features: &[Vec<f32>],
    labels: &[f32],
) -> std::result::Result<UciStudentBenchmarkModel, String> {
    train_binary_benchmark(
        features,
        labels,
        &UCI_DROPOUT_FEATURE_NAMES,
        697,
        serde_json::json!({
            "source": "UCI Predict Students' Dropout and Academic Success",
            "sourceUrl": "https://archive.ics.uci.edu/dataset/697/predict+students+dropout+and+academic+success",
            "datasetDoi": "10.24432/C5MC89",
            "population": "Higher-education students in multiple Portuguese undergraduate programs",
            "target": "Dropout vs Graduate; currently enrolled records excluded",
            "predictionPoint": "after the first semester",
            "moduleFit": ["education.courses.progress", "education.engagement", "ai-analytics.learning"],
            "limitations": "Historical Portuguese higher-education cohort; not validated for this platform or for individual interventions"
        }),
    )
}

#[cfg(feature = "ml")]
#[cfg(test)]
fn train_binary_benchmark(
    features: &[Vec<f32>],
    labels: &[f32],
    feature_names: &[&str],
    split_seed: u64,
    mut metadata: serde_json::Value,
) -> std::result::Result<UciStudentBenchmarkModel, String> {
    if features.len() != labels.len()
        || features.iter().any(|row| {
            row.len() != feature_names.len() || row.iter().any(|feature| !feature.is_finite())
        })
        || labels.iter().any(|label| !matches!(label, 0.0 | 1.0))
    {
        return Err(format!(
            "Dataset must contain finite {}-feature rows with binary labels",
            feature_names.len()
        ));
    }

    let mut class_indexes = [Vec::new(), Vec::new()];
    for (index, label) in labels.iter().enumerate() {
        class_indexes[*label as usize].push(index);
    }
    if class_indexes.iter().any(|indexes| indexes.len() < 5) {
        return Err("Dataset must contain at least five records in each outcome class".to_string());
    }

    use rand::seq::SliceRandom;
    use rand::SeedableRng;
    let mut rng = rand::rngs::StdRng::seed_from_u64(split_seed);
    let mut training_indexes = Vec::new();
    let mut validation_indexes = Vec::new();
    for indexes in &mut class_indexes {
        indexes.shuffle(&mut rng);
        let validation_count = (indexes.len() / 5).clamp(1, indexes.len() - 1);
        validation_indexes.extend_from_slice(&indexes[..validation_count]);
        training_indexes.extend_from_slice(&indexes[validation_count..]);
    }

    let training_features: Vec<Vec<f32>> = training_indexes
        .iter()
        .map(|&index| features[index].clone())
        .collect();
    let training_labels: Vec<f32> = training_indexes
        .iter()
        .map(|&index| labels[index])
        .collect();
    let (weights, bias) = crate::modules::analytics::models::logistic_model::train_linear_model(
        training_features,
        training_labels,
        2000,
        0.05,
    )
    .ok_or_else(|| "Model training rejected the dataset".to_string())?;

    let validation_labels: Vec<f32> = validation_indexes
        .iter()
        .map(|&index| labels[index])
        .collect();
    let probabilities: Vec<f32> = validation_indexes
        .iter()
        .map(|&index| {
            let logit = features[index]
                .iter()
                .zip(&weights)
                .fold(bias, |sum, (feature, weight)| sum + feature * weight);
            1.0 / (1.0 + (-logit).exp())
        })
        .collect();
    let (mut true_positive, mut true_negative, mut false_positive, mut false_negative) =
        (0_u64, 0_u64, 0_u64, 0_u64);
    let mut log_loss = 0.0;
    for (label, probability) in validation_labels.iter().zip(&probabilities) {
        match (*label >= 0.5, *probability >= 0.5) {
            (true, true) => true_positive += 1,
            (false, false) => true_negative += 1,
            (false, true) => false_positive += 1,
            (true, false) => false_negative += 1,
        }
        let probability = probability.clamp(1e-7, 1.0 - 1e-7);
        log_loss -= if *label >= 0.5 {
            f64::from(probability.ln())
        } else {
            f64::from((1.0 - probability).ln())
        };
    }

    let validation_count = validation_labels.len() as f64;
    let positives = validation_labels
        .iter()
        .filter(|&&label| label >= 0.5)
        .count() as f64;
    let negatives = validation_count - positives;
    let favorable_pairs = validation_labels
        .iter()
        .zip(&probabilities)
        .filter(|(label, _)| **label >= 0.5)
        .flat_map(|(_, positive_score)| {
            validation_labels
                .iter()
                .zip(&probabilities)
                .filter(|(label, _)| **label < 0.5)
                .map(move |(_, negative_score)| {
                    if positive_score > negative_score {
                        1.0
                    } else if positive_score == negative_score {
                        0.5
                    } else {
                        0.0
                    }
                })
        })
        .sum::<f64>();
    let mut metrics = serde_json::json!({
        "datasetRecords": labels.len(),
        "features": feature_names,
        "split": format!("stratified 80/20 holdout, seed {split_seed}"),
        "trainingSamples": training_indexes.len(),
        "validationSamples": validation_indexes.len(),
        "accuracy": (true_positive + true_negative) as f64 / validation_count,
        "majorityClassBaselineAccuracy": positives.max(negatives) / validation_count,
        "beatsMajorityClassBaseline":
            (true_positive + true_negative) as f64 / validation_count >= positives.max(negatives) / validation_count,
        "balancedAccuracy": (
            true_positive as f64 / positives
            + true_negative as f64 / negatives
        ) / 2.0,
        "precision": if true_positive + false_positive > 0 {
            true_positive as f64 / (true_positive + false_positive) as f64
        } else { 0.0 },
        "recall": if true_positive + false_negative > 0 {
            true_positive as f64 / (true_positive + false_negative) as f64
        } else { 0.0 },
        "rocAuc": favorable_pairs / (positives * negatives),
        "logLoss": log_loss / validation_count,
        "confusionMatrix": {
            "truePositive": true_positive,
            "trueNegative": true_negative,
            "falsePositive": false_positive,
            "falseNegative": false_negative
        }
    });
    if let (Some(metrics), Some(metadata)) = (metrics.as_object_mut(), metadata.as_object_mut()) {
        for (key, value) in metadata.iter() {
            metrics.insert(key.clone(), value.clone());
        }
    }

    Ok(UciStudentBenchmarkModel { weights, metrics })
}

// --- Handlers for NestJS calls (Actix-web) ---
// ... (existing actix-web handlers) ...

#[cfg(feature = "ml")]
async fn predict_success_rate_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<PredictionRequest>,
) -> impl Responder {
    let user_id = match uuid::Uuid::parse_str(&req.user_id) {
        Ok(user_id) => user_id,
        Err(_) => {
            return HttpResponse::BadRequest()
                .json(serde_json::json!({"error": "userId must be a UUID"}))
        }
    };
    if req.features.len() != LOGISTIC_MODEL_FEATURE_NAMES.len() {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "error": format!("Exactly {} model features are required", LOGISTIC_MODEL_FEATURE_NAMES.len())
        }));
    }

    let input = req.features.iter().map(|value| *value as f32).collect();
    let model_id = match req.model_id.as_deref() {
        Some(id) => match uuid::Uuid::parse_str(id) {
            Ok(id) => Some(id),
            Err(_) => {
                return HttpResponse::BadRequest()
                    .json(serde_json::json!({"error": "modelId must be a UUID"}))
            }
        },
        None => None,
    };
    let model_id = model_id.unwrap_or(user_id);
    let model_path =
        match sqlx::query_scalar::<_, String>(
            r#"SELECT path FROM ml_models
           WHERE id = $1 AND is_active = TRUE AND "type" = $2"#,
        )
        .bind(model_id.to_string())
        .bind("logistic_regression")
        .fetch_optional(pool.get_ref())
        .await
        {
            Ok(Some(path)) => path,
            Ok(None) => return HttpResponse::ServiceUnavailable().json(serde_json::json!({
                "error": "No active trained prediction model is registered for this user or modelId"
            })),
            Err(error) => {
                eprintln!("Failed to resolve prediction model: {error}");
                return HttpResponse::InternalServerError().json(serde_json::json!({
                    "error": "Failed to resolve prediction model"
                }));
            }
        };
    match crate::domain::services::burn_model_service::predict_with_saved_model(
        &user_id.to_string(),
        input,
        &model_path,
    ) {
        Ok((probability, model_version)) => HttpResponse::Ok().json(serde_json::json!({
            "userId": user_id.to_string(),
            "modelId": model_id.to_string(),
            "predictionType": "trained_logistic_regression",
            "probability": probability,
            "modelVersion": model_version
        })),
        Err(error) => {
            eprintln!("Success-rate prediction unavailable: {error}");
            HttpResponse::ServiceUnavailable().json(serde_json::json!({
                "error": "No compatible trained prediction model is available"
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn get_recommendations_ai_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    // Authentication is handled by middleware (JWT or x-api-key)
    match crate::domain::services::get_recommendations_ai(&req.user_id, pool.get_ref(), 10).await {
        Ok(recommendations) => HttpResponse::Ok().json(recommendations),
        Err(e) => {
            eprintln!("Error generating recommendations: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to generate recommendations",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn offline_training_required_handler() -> impl Responder {
    HttpResponse::Gone().json(serde_json::json!({
        "code": "offline_training_required",
        "message": "Model training runs through the versioned offline pipeline. See rust_analytics/MODEL_TRAINING.md."
    }))
}

#[cfg(feature = "ml")]
async fn generate_predictions_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    match crate::modules::analytics::performance::predictions::generate_predictions(
        &req.user_id,
        pool.get_ref(),
    )
    .await
    {
        Ok(predictions) => HttpResponse::Ok().json(predictions),
        Err(e) => {
            eprintln!("Error generating predictions: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to generate predictions",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn get_collaborative_recommendations_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<LimitRequest>,
    http_req: actix_web::HttpRequest,
) -> impl Responder {
    let user_id = match http_req.headers().get("x-user-id") {
        Some(id) => match id.to_str() {
            Ok(s) => s.to_string(),
            Err(_) => {
                return HttpResponse::BadRequest()
                    .json(serde_json::json!({"error": "Invalid x-user-id header format"}))
            }
        },
        None => {
            return HttpResponse::Unauthorized()
                .json(serde_json::json!({"error": "Missing x-user-id header"}))
        }
    };

    match crate::modules::analytics::recommendations::collaborative::get_collaborative_recommendations(
        &user_id,
        req.limit,
        pool.get_ref(),
    )
    .await
    {
        Ok(recommendations) => HttpResponse::Ok().json(recommendations),
        Err(e) => {
            eprintln!("Error generating collaborative recommendations: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to generate collaborative recommendations",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn get_trending_paths_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Query<LimitRequest>,
) -> impl Responder {
    match crate::modules::analytics::recommendations::service::get_trending_paths(
        req.limit as i64,
        pool.get_ref(),
    )
    .await
    {
        Ok(trending_paths) => HttpResponse::Ok().json(trending_paths),
        Err(e) => {
            eprintln!("Error getting trending paths: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to get trending paths",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn generate_study_recommendations_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<KnowledgeGapsRequest>,
) -> impl Responder {
    match crate::modules::analytics::recommendations::study_recommendations::generate_study_recommendations(
        &req.user_id,
        &req.knowledge_gaps,
        pool.get_ref(),
    )
    .await
    {
        Ok(recommendations) => HttpResponse::Ok().json(recommendations),
        Err(e) => {
            eprintln!("Error generating study recommendations: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to generate study recommendations",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn generate_next_steps_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    match crate::modules::analytics::recommendations::next_steps::generate_next_steps(
        &req.user_id,
        pool.get_ref(),
    )
    .await
    {
        Ok(next_steps) => HttpResponse::Ok().json(next_steps),
        Err(e) => {
            eprintln!("Error generating next steps: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to generate next steps",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn generate_analytics_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    match crate::modules::analytics::reports::generation::generate_analytics(
        &req.user_id,
        None,
        pool.get_ref(),
    )
    .await
    {
        Ok(analytics) => HttpResponse::Ok().json(analytics),
        Err(e) => {
            eprintln!("Error generating analytics: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to generate analytics",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn get_user_performance_profile_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    match crate::modules::analytics::performance::profile::get_user_performance_profile(
        &req.user_id,
        pool.get_ref(),
    )
    .await
    {
        Ok(profile) => HttpResponse::Ok().json(profile),
        Err(e) => HttpResponse::InternalServerError().body(format!("Error: {}", e)),
    }
}

async fn prometheus_metrics_handler() -> impl Responder {
    let _ = model_deployment_readiness();
    HttpResponse::Ok()
        .content_type("text/plain; version=0.0.4")
        .body(obs_metrics::gather_metrics())
}

#[cfg(feature = "ml")]
async fn get_related_resources_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<AssessmentIdRequest>,
) -> impl Responder {
    match crate::modules::analytics::system::related_resources::get_related_resources(
        &req.assessment_id,
        pool.get_ref(),
    )
    .await
    {
        Ok(resources) => HttpResponse::Ok().json(resources),
        Err(e) => {
            eprintln!("Error getting related resources: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to get related resources",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn predict_performance_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserSkillRequest>,
) -> impl Responder {
    let skill_repo =
        crate::infrastructure::database::repositories::PostgresSkillStateRepository::new(
            std::sync::Arc::new(pool.get_ref().clone()),
        );
    let quiz_repo =
        crate::infrastructure::database::repositories::quiz_repository::PostgresQuizRepository::new(
            std::sync::Arc::new(pool.get_ref().clone()),
        );
    let use_case = crate::application::use_cases::performance::PredictPerformanceUseCase::new(
        skill_repo, quiz_repo,
    );
    let request = crate::application::use_cases::performance::PredictPerformanceRequest {
        user_id: req.user_id.clone(),
        skill_id: req.skill_id.clone(),
    };

    match use_case.execute(request).await {
        Ok(prediction) => HttpResponse::Ok().json(serde_json::json!({
            "userId": req.user_id,
            "skillId": req.skill_id,
            "predictedSuccessRate": prediction.score,
            "method": "bkt_with_recent_quiz_history"
        })),
        Err(error) => {
            eprintln!("Error predicting user performance: {error}");
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to predict user performance"
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn get_performance_analytics_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    match crate::domain::services::get_performance_analytics(&req.user_id, None, pool.get_ref())
        .await
    {
        Ok(analytics) => HttpResponse::Ok().json(analytics),
        Err(e) => {
            eprintln!("Error getting performance analytics: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to get performance analytics",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn calculate_performance_metrics_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdsRequest>,
) -> impl Responder {
    // Assuming NestJS sends a single userId for now, or Rust handles multiple.
    // The Rust function expects &str, so taking the first one.
    let user_id = &req.user_ids[0];
    match crate::modules::analytics::performance::metrics::calculate_performance_metrics(
        user_id,
        pool.get_ref(),
    )
    .await
    {
        Ok(metrics) => HttpResponse::Ok().json(metrics),
        Err(e) => HttpResponse::InternalServerError().body(format!("Error: {}", e)),
    }
}

#[cfg(feature = "ml")]
async fn analyze_study_patterns_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    let learning_history =
        match crate::modules::analytics::data::get_learning_history(&req.user_id, pool.get_ref())
            .await
        {
            Ok(history) => history,
            Err(e) => {
                eprintln!("Error fetching learning history: {}", e);
                return HttpResponse::InternalServerError().json(serde_json::json!({
                    "error": "Failed to fetch learning history",
                    "details": e.to_string()
                }));
            }
        };

    let study_items: Vec<_> = learning_history
        .iter()
        .filter(|item| item.item_type.as_deref() == Some("study") && item.duration.is_some())
        .collect();

    let quiz_items: Vec<_> = learning_history
        .iter()
        .filter(|item| item.item_type.as_deref() == Some("quiz") && item.score.is_some())
        .collect();

    if study_items.is_empty() && quiz_items.is_empty() {
        return HttpResponse::Ok().json(serde_json::json!({
            "userId": req.user_id,
            "message": "No learning history found"
        }));
    }

    let study_minutes: Vec<f64> = study_items
        .iter()
        .filter_map(|item| item.duration.map(|d| d as f64))
        .collect();

    let quiz_scores: Vec<f64> = quiz_items.iter().filter_map(|item| item.score).collect();

    let study_df = match DataFrame::new(vec![Series::new("minutes".into(), &study_minutes).into()])
    {
        Ok(df) => df,
        Err(e) => {
            eprintln!("Error creating study dataframe: {}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to process study data"
            }));
        }
    };

    let quizzes_df = match DataFrame::new(vec![Series::new("score".into(), &quiz_scores).into()]) {
        Ok(df) => df,
        Err(e) => {
            eprintln!("Error creating quiz dataframe: {}", e);
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to process quiz data"
            }));
        }
    };

    match crate::modules::analytics::engagement::learning_patterns::analyze_learning_patterns(
        &study_df,
        &quizzes_df,
    ) {
        Ok(patterns) => HttpResponse::Ok().json(patterns),
        Err(error) => {
            eprintln!("Failed to analyze learning patterns: {error}");
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to analyze learning patterns"
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn get_quiz_attempt_history_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<QuizHistoryRequest>,
) -> impl Responder {
    match crate::modules::analytics::engagement::quiz_history::get_quiz_attempt_history(
        &req.user_id,
        req.options.as_ref().and_then(|o| o.limit),
        req.options.as_ref().and_then(|o| o.offset),
        false,
        false,
        pool.get_ref(),
    )
    .await
    {
        Ok((history, _, _)) => {
            let attempts: Vec<crate::domain::models::quiz::QuizAttempt> = history
                .into_iter()
                .map(|attempt| crate::domain::models::quiz::QuizAttempt {
                    quiz_id: attempt.quiz_id,
                    score: attempt.score,
                    date: attempt
                        .date
                        .map(|date| date.and_utc().to_rfc3339())
                        .unwrap_or_default(),
                })
                .collect();
            HttpResponse::Ok().json(attempts)
        }
        Err(e) => HttpResponse::InternalServerError().body(format!("Error: {}", e)),
    }
}

#[cfg(feature = "ml")]
async fn get_path_analytics_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<AssessmentIdRequest>,
) -> impl Responder {
    match crate::modules::analytics::reports::path_analytics::get_path_analytics(
        &req.assessment_id,
        pool.get_ref(),
    )
    .await
    {
        Ok(analytics) => HttpResponse::Ok().json(analytics),
        Err(e) => {
            eprintln!("Error getting path analytics: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to get path analytics",
                "details": format!("{}", e)
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn get_system_analytics_handler(pool: web::Data<Pool<Postgres>>) -> impl Responder {
    match crate::modules::analytics::system::analytics::get_system_analytics(pool.get_ref()).await {
        Ok(analytics) => HttpResponse::Ok().json(analytics),
        Err(e) => HttpResponse::InternalServerError().body(format!("Error: {}", e)),
    }
}

#[cfg(feature = "ml")]
async fn get_progress_records_for_period_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<ProgressRecordsRequest>,
) -> impl Responder {
    match crate::modules::analytics::performance::records::get_progress_records(
        &req.start,
        &req.end,
        pool.get_ref(),
    )
    .await
    {
        Ok(records) => HttpResponse::Ok().json(records),
        Err(e) => {
            eprintln!("Error getting progress records: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to get progress records",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn process_analytics_for_users_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdsRequest>,
) -> impl Responder {
    let response =
        match crate::modules::analytics::core::batch_processing::process_analytics_for_users(
            pool.get_ref(),
            &req.user_ids,
        )
        .await
        {
            Ok(result) => HttpResponse::Ok().json(result),
            Err(crate::modules::analytics::core::batch_processing::BatchProcessingError::InvalidArgument(message)) => {
                HttpResponse::BadRequest().json(serde_json::json!({
                    "error": "Invalid analytics batch",
                    "details": message
                }))
            }
            Err(crate::modules::analytics::core::batch_processing::BatchProcessingError::Internal(message)) => {
                eprintln!("Error processing analytics: {}", message);
                HttpResponse::InternalServerError().json(serde_json::json!({
                    "error": "Failed to process analytics",
                    "details": message
                }))
            }
        };

    response
}

#[cfg(feature = "ml")]
async fn get_user_engagement_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    match crate::modules::analytics::engagement::user_engagement::get_user_engagement(
        &req.user_id,
        pool.get_ref(),
    )
    .await
    {
        Ok(engagement) => HttpResponse::Ok().json(engagement),
        Err(e) => {
            eprintln!("Error getting user engagement: {}", e);
            HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to get user engagement",
                "details": e
            }))
        }
    }
}

#[cfg(feature = "ml")]
async fn predict_with_burn_handler(
    pool: web::Data<Pool<Postgres>>,
    req: web::Json<UserIdRequest>,
) -> impl Responder {
    let user_id = match uuid::Uuid::parse_str(&req.user_id) {
        Ok(user_id) => user_id,
        Err(_) => {
            return HttpResponse::BadRequest()
                .json(serde_json::json!({"error": "userId must be a UUID"}))
        }
    };
    let features = match crate::modules::analytics::core::feature_extraction::extract_user_features(
        user_id.to_string(),
        pool.get_ref(),
    )
    .await
    {
        Ok(features) => features,
        Err(error) => {
            eprintln!("Failed to extract prediction features: {error}");
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to extract prediction features"
            }));
        }
    };

    let input = vec![
        features.completed_materials as f32,
        features.average_score as f32,
        features.study_time as f32,
        features.difficulty_preference as f32,
        features.learning_style as f32,
        features.engagement_level as f32,
        features.quiz_performance as f32,
        features.material_interaction as f32,
    ];
    let model_path = match sqlx::query_scalar::<_, String>(
        r#"SELECT path FROM ml_models WHERE id = $1 AND is_active = TRUE AND "type" = $2"#,
    )
    .bind(user_id.to_string())
    .bind("logistic_regression")
    .fetch_optional(pool.get_ref())
    .await
    {
        Ok(Some(path)) => path,
        Ok(None) => {
            return HttpResponse::ServiceUnavailable().json(serde_json::json!({
                "error": "No active trained prediction model is registered for this user"
            }))
        }
        Err(error) => {
            eprintln!("Failed to resolve prediction model: {error}");
            return HttpResponse::InternalServerError().json(serde_json::json!({
                "error": "Failed to resolve prediction model"
            }));
        }
    };
    match crate::domain::services::burn_model_service::predict_with_saved_model(
        &user_id.to_string(),
        input,
        &model_path,
    ) {
        Ok((probability, model_version)) => HttpResponse::Ok().json(serde_json::json!({
            "userId": user_id.to_string(),
            "predictionType": "trained_logistic_regression",
            "predictedSuccessRate": probability,
            "modelVersion": model_version
        })),
        Err(error) => {
            eprintln!("Logistic-regression prediction unavailable: {error}");
            HttpResponse::ServiceUnavailable().json(serde_json::json!({
                "error": "No compatible trained prediction model is available"
            }))
        }
    }
}

async fn health_check_handler() -> impl Responder {
    HttpResponse::Ok().json(serde_json::json!({"status": "ok"}))
}

fn model_deployment_readiness() -> serde_json::Value {
    let linfa_settings = crate::config::LinfaSettings::from_env();
    let linfa_enabled = linfa_settings
        .as_ref()
        .map(|settings| settings.enabled)
        .unwrap_or(false);
    #[cfg(feature = "ml")]
    let (linfa_status, linfa_active_version): (&str, Option<String>) = if linfa_settings.is_err() {
        ("invalid_configuration", None)
    } else if !linfa_enabled {
        ("disabled", None)
    } else {
        let path = crate::config::model_paths::linfa_model_path();
        match path.to_str() {
            Some(path) => {
                match crate::modules::analytics::performance::prediction::load_verified_performance_model_with_version(
                    path,
                ) {
                    Ok((_model, version)) => {
                        ("available", Some(version))
                    }
                    Err(_) if crate::modules::analytics::performance::prediction::performance_model_source_exists(std::path::Path::new(path)) => {
                        ("invalid", None)
                    }
                    Err(_) => ("missing", None),
                }
            }
            None => ("invalid_path", None),
        }
    };
    #[cfg(not(feature = "ml"))]
    let (linfa_status, linfa_active_version) = ("ml_feature_disabled", None::<String>);

    #[cfg(feature = "ml")]
    let (burn_volume_active_models, burn_invalid_active_models) =
        burn_model_volume_readiness(&crate::config::model_paths::model_root());
    #[cfg(not(feature = "ml"))]
    let (burn_volume_active_models, burn_invalid_active_models) = (0, 0);

    obs_metrics::set_model_deployment_status(
        linfa_enabled,
        linfa_status == "available",
        burn_volume_active_models,
        burn_invalid_active_models,
    );

    serde_json::json!({
        "linfa": {
            "enabled": linfa_enabled,
            "artifact_status": linfa_status,
            "active_version": linfa_active_version
        },
        "burn": {
            "volume_active_models": burn_volume_active_models,
            "invalid_active_models": burn_invalid_active_models
        }
    })
}

#[cfg(feature = "ml")]
fn burn_model_volume_readiness(model_root: &std::path::Path) -> (usize, usize) {
    let burn_root = model_root.join("logistic_regression");
    let Ok(entries) = std::fs::read_dir(burn_root) else {
        return (0, 0);
    };

    let mut active = 0;
    let mut invalid = 0;
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let Some(user_id) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        let Ok(artifact_path) =
            crate::config::model_paths::active_burn_model_path_in(model_root, &user_id)
        else {
            if entry.path().join("active.json").is_file() {
                invalid += 1;
            }
            continue;
        };
        let artifact_path = artifact_path.to_string_lossy();
        let loadable =
            crate::modules::analytics::models::logistic_model::load_model_artifact(&artifact_path)
                .is_some_and(|artifact| {
                    crate::domain::services::burn_model_service::validate_artifact_owner(
                        &user_id,
                        &artifact_path,
                        &artifact.model_version,
                    )
                    .is_ok()
                        && crate::modules::analytics::models::logistic_model::predict_with_artifact(
                            vec![0.0; artifact.feature_count],
                            &artifact,
                        )
                        .is_ok()
                });
        if loadable {
            active += 1;
        } else {
            invalid += 1;
        }
    }
    (active, invalid)
}

#[cfg(all(test, feature = "ml"))]
mod model_readiness_tests {
    use super::burn_model_volume_readiness;
    use sha2::{Digest, Sha256};
    use std::fs;

    #[test]
    fn burn_readiness_requires_loadable_artifact_and_matching_checksum() {
        let model_root = std::env::temp_dir().join(format!(
            "rust-analytics-model-readiness-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&model_root).expect("create model root");
        let user_id = "00000000-0000-0000-0000-000000000021";
        let user_dir = model_root.join("logistic_regression").join(user_id);
        fs::create_dir_all(&user_dir).expect("create user model directory");
        let artifact_path = user_dir.join("v1-test-1.mdl");
        let artifact_path_str = artifact_path.to_str().expect("artifact path is UTF-8");
        crate::modules::analytics::models::logistic_model::save_model_with_scaling(
            artifact_path_str,
            &[0.0; 8],
            0.0,
            &[0.0; 8],
            &[1.0; 8],
        )
        .expect("save valid Burn artifact");
        let artifact_hash = format!("{:x}", Sha256::digest(fs::read(&artifact_path).unwrap()));
        fs::write(
            artifact_path.with_extension("json"),
            serde_json::json!({ "artifact_sha256": artifact_hash, "model_id": user_id })
                .to_string(),
        )
        .expect("write artifact metadata");
        fs::write(
            user_dir.join("active.json"),
            serde_json::json!({
                "version": "v1-test-1",
                "artifact_path": format!("logistic_regression/{user_id}/v1-test-1.mdl")
            })
            .to_string(),
        )
        .expect("publish active model manifest");

        assert_eq!(burn_model_volume_readiness(&model_root), (1, 0));

        fs::write(
            artifact_path.with_extension("json"),
            serde_json::json!({ "artifact_sha256": artifact_hash, "model_id": "00000000-0000-0000-0000-000000000022" }).to_string(),
        )
        .expect("write mismatched artifact owner");
        assert_eq!(burn_model_volume_readiness(&model_root), (0, 1));

        fs::write(
            artifact_path.with_extension("json"),
            r#"{"artifact_sha256":"0000000000000000000000000000000000000000000000000000000000000000"}"#,
        )
        .expect("tamper with artifact checksum");
        assert_eq!(burn_model_volume_readiness(&model_root), (0, 1));

        fs::remove_dir_all(model_root).expect("remove temporary model root");
    }

    #[test]
    fn linfa_readiness_treats_invalid_active_manifest_as_a_present_artifact() {
        let model_root = std::env::temp_dir().join(format!(
            "rust-analytics-linfa-readiness-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&model_root).expect("create model root");
        let configured_path = model_root.join("performance.json");

        assert!(
            !crate::modules::analytics::performance::prediction::performance_model_source_exists(
                &configured_path
            )
        );
        fs::write(configured_path.with_extension("active.json"), "not json")
            .expect("write invalid pointer");
        assert!(
            crate::modules::analytics::performance::prediction::performance_model_source_exists(
                &configured_path
            )
        );

        fs::remove_dir_all(model_root).expect("remove temporary model root");
    }
}

async fn readiness_check_handler(pool: web::Data<Pool<Postgres>>) -> impl Responder {
    let model_status = model_deployment_readiness();
    match sqlx::query("SELECT 1").execute(pool.get_ref()).await {
        Ok(_) => HttpResponse::Ok().json(serde_json::json!({
            "status": "ready",
            "dependencies": { "database": "ready" },
            "models": model_status
        })),
        Err(_) => HttpResponse::ServiceUnavailable().json(serde_json::json!({
            "status": "not_ready",
            "dependencies": { "database": "unavailable" },
            "models": model_status
        })),
    }
}

pub async fn run() -> std::io::Result<()> {
    dotenv().ok();
    crate::observability::tracing::init()?;
    crate::config::BktThresholds::from_env()
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidInput, error))?;
    crate::config::LinfaSettings::from_env()
        .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidInput, error))?;

    let pool = init_pool().await.map_err(|error| {
        std::io::Error::other(format!(
            "Failed to initialize required database pool: {error}"
        ))
    })?;

    // gRPC Server
    let grpc_api_key = env::var("RUST_ANALYTICS_API_KEY")
        .ok()
        .filter(|key| !key.trim().is_empty())
        .ok_or_else(|| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "RUST_ANALYTICS_API_KEY must be configured to enable gRPC",
            )
        })?;
    let grpc_pool = pool.clone();
    let grpc_concurrency_setting = match env::var("RUST_ANALYTICS_GRPC_CONCURRENCY_LIMIT") {
        Ok(value) => Some(value),
        Err(env::VarError::NotPresent) => None,
        Err(_) => {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "RUST_ANALYTICS_GRPC_CONCURRENCY_LIMIT is not valid Unicode",
            ));
        }
    };
    let grpc_concurrency_limit = parse_grpc_concurrency_limit(grpc_concurrency_setting.as_deref())?;
    let grpc_host = required_env("RUST_ANALYTICS_GRPC_HOST")?;
    let grpc_port = required_port("RUST_ANALYTICS_GRPC_PORT")?;
    let grpc_addr = format!("{grpc_host}:{grpc_port}").parse().map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "RUST_ANALYTICS_GRPC_HOST and RUST_ANALYTICS_GRPC_PORT must form a valid socket address",
        )
    })?;
    let analytics_service = MyAnalyticsService::new(grpc_pool);
    let (grpc_shutdown_tx, grpc_shutdown_rx) = tokio::sync::oneshot::channel();

    let mut grpc_server = tokio::spawn(async move {
        tracing::info!(address = %grpc_addr, "gRPC server listening");
        let auth_interceptor = move |request: tonic::Request<()>| {
            let supplied_key = request
                .metadata()
                .get("x-api-key")
                .and_then(|value| value.to_str().ok());

            if supplied_key == Some(grpc_api_key.as_str()) {
                Ok(request)
            } else {
                Err(tonic::Status::unauthenticated(
                    "Missing or invalid analytics API key",
                ))
            }
        };

        Server::builder()
            .trace_fn(|request| tracing::info_span!("grpc.request", rpc = %request.uri().path()))
            .concurrency_limit_per_connection(grpc_concurrency_limit as usize)
            .max_concurrent_streams(Some(MAX_GRPC_HTTP2_STREAMS))
            .load_shed(true)
            .add_service(AnalyticsServiceServer::with_interceptor(
                analytics_service,
                auth_interceptor,
            ))
            .serve_with_shutdown(grpc_addr, async {
                let _ = grpc_shutdown_rx.await;
            })
            .await
    });

    // HTTP is reserved for operational probes by default. NestJS integrates
    // through the authenticated gRPC service; legacy business HTTP routes are
    // available only when explicitly enabled for a controlled migration.
    let legacy_http_api_enabled =
        parse_legacy_http_api_enabled(env::var("RUST_ANALYTICS_LEGACY_HTTP_API").ok().as_deref())?;
    if legacy_http_api_enabled {
        tracing::warn!("Legacy Rust Analytics business HTTP routes are enabled");
    }
    let http_host = required_env("RUST_ANALYTICS_HOST")?;
    let http_port = env::var("RUST_ANALYTICS_PORT")
        .or_else(|_| env::var("PORT"))
        .map_err(|_| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "PORT or RUST_ANALYTICS_PORT must be configured",
            )
        })?;
    http_port.parse::<u16>().map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "PORT or RUST_ANALYTICS_PORT must be a valid port number",
        )
    })?;
    let http_addr = format!("{}:{}", http_host, http_port);
    tracing::info!(address = %http_addr, legacy_business_api = legacy_http_api_enabled, "HTTP operations server configured");

    let http_server = HttpServer::new(move || {
        #[allow(unused_mut)]
        let mut app = App::new()
            .app_data(web::Data::new(pool.clone()))
            .wrap(crate::api::middleware::Auth)
            .service(web::resource("/health").route(web::get().to(health_check_handler)))
            .service(web::resource("/ready").route(web::get().to(readiness_check_handler)))
            .service(web::resource("/metrics").route(web::get().to(prometheus_metrics_handler)));

        #[cfg(feature = "ml")]
        if legacy_http_api_enabled {
            app = app
                .service(
                    web::resource("/recommendations/get_recommendations_ai")
                        .route(web::post().to(get_recommendations_ai_handler)),
                )
                .service(
                    web::resource("/models/train-uci-student-benchmark")
                        .route(web::post().to(offline_training_required_handler)),
                )
                .service(
                    web::resource("/models/train-uci-student-dropout-benchmark")
                        .route(web::post().to(offline_training_required_handler)),
                )
                .service(
                    web::resource("/predict-success-rate")
                        .route(web::post().to(predict_success_rate_handler)),
                )
                .service(
                    web::resource("/train_model")
                        .route(web::post().to(offline_training_required_handler)),
                )
                .service(
                    web::resource("/predictions/generate_predictions")
                        .route(web::post().to(generate_predictions_handler)),
                )
                .service(
                    web::resource("/recommendations/collaborative")
                        .route(web::post().to(get_collaborative_recommendations_handler)),
                )
                .service(
                    web::resource("/recommendations/trending_paths")
                        .route(web::get().to(get_trending_paths_handler)),
                )
                .service(
                    web::resource("/recommendations/study_recommendations")
                        .route(web::post().to(generate_study_recommendations_handler)),
                )
                .service(
                    web::resource("/recommendations/next_steps")
                        .route(web::post().to(generate_next_steps_handler)),
                )
                .service(
                    web::resource("/reports/generate_analytics")
                        .route(web::post().to(generate_analytics_handler)),
                )
                .service(
                    web::resource("/performance/user_performance_profile")
                        .route(web::post().to(get_user_performance_profile_handler)),
                )
                .service(
                    web::resource("/system/related_resources")
                        .route(web::post().to(get_related_resources_handler)),
                )
                .service(
                    web::resource("/performance/prediction")
                        .route(web::post().to(predict_performance_handler)),
                )
                .service(
                    web::resource("/performance/analytics")
                        .route(web::post().to(get_performance_analytics_handler)),
                )
                .service(
                    web::resource("/performance/metrics")
                        .route(web::post().to(calculate_performance_metrics_handler)),
                )
                .service(
                    web::resource("/engagement/learning_patterns")
                        .route(web::post().to(analyze_study_patterns_handler)),
                )
                .service(
                    web::resource("/engagement/quiz_history")
                        .route(web::post().to(get_quiz_attempt_history_handler)),
                )
                .service(
                    web::resource("/reports/path_analytics")
                        .route(web::post().to(get_path_analytics_handler)),
                )
                .service(
                    web::resource("/system/analytics")
                        .route(web::post().to(get_system_analytics_handler)),
                )
                .service(
                    web::resource("/performance/records")
                        .route(web::post().to(get_progress_records_for_period_handler)),
                )
                .service(
                    web::resource("/core/batch_processing")
                        .route(web::post().to(process_analytics_for_users_handler)),
                )
                .service(
                    web::resource("/engagement/user_engagement")
                        .route(web::post().to(get_user_engagement_handler)),
                )
                .service(
                    web::resource("/models/predict_with_burn")
                        .route(web::post().to(predict_with_burn_handler)),
                );
        }

        app
    })
    .bind(&http_addr)?
    .run();
    let http_handle = http_server.handle();
    let mut http_server = tokio::spawn(http_server);

    tokio::select! {
        result = &mut http_server => {
            let _ = grpc_shutdown_tx.send(());
            let http_result = match result {
                Ok(Ok(())) => Err(std::io::Error::other("HTTP server exited unexpectedly")),
                Ok(Err(error)) => Err(error),
                Err(error) => Err(std::io::Error::other(error)),
            };
            let grpc_result = match grpc_server.await {
                Ok(Ok(())) => Ok(()),
                Ok(Err(error)) => Err(std::io::Error::other(error)),
                Err(error) => Err(std::io::Error::other(error)),
            };
            http_result?;
            grpc_result
        },
        result = &mut grpc_server => {
            http_handle.stop(true).await;
            let _ = http_server.await;
            match result {
                Ok(Ok(())) => Err(std::io::Error::other("gRPC server exited unexpectedly")),
                Ok(Err(error)) => Err(std::io::Error::other(error)),
                Err(error) => Err(std::io::Error::other(error)),
            }
        },
        signal_result = tokio::signal::ctrl_c() => {
            match signal_result {
                Ok(()) => {
                    tracing::info!("Shutdown signal received; stopping HTTP and gRPC servers");
                    http_handle.stop(true).await;
                    let http_result = match http_server.await {
                        Ok(result) => result,
                        Err(error) => Err(std::io::Error::other(error)),
                    };
                    let _ = grpc_shutdown_tx.send(());
                    let grpc_result = match grpc_server.await {
                        Ok(Ok(())) => Ok(()),
                        Ok(Err(error)) => Err(std::io::Error::other(error)),
                        Err(error) => Err(std::io::Error::other(error)),
                    };
                    http_result?;
                    grpc_result
                }
                Err(error) => {
                    http_handle.stop(false).await;
                    let _ = grpc_shutdown_tx.send(());
                    let _ = http_server.await;
                    let _ = grpc_server.await;
                    Err(std::io::Error::other(error))
                }
            }
        }
    }
}

#[cfg(test)]
mod grpc_runtime_config_tests {
    use super::{parse_grpc_concurrency_limit, parse_legacy_http_api_enabled};

    #[test]
    fn grpc_concurrency_limit_defaults_and_accepts_bounded_values() {
        assert_eq!(parse_grpc_concurrency_limit(None).unwrap(), 32);
        assert_eq!(parse_grpc_concurrency_limit(Some("8")).unwrap(), 8);
        assert_eq!(parse_grpc_concurrency_limit(Some("256")).unwrap(), 256);
    }

    #[test]
    fn grpc_concurrency_limit_rejects_zero_invalid_and_excessive_values() {
        assert!(parse_grpc_concurrency_limit(Some("0")).is_err());
        assert!(parse_grpc_concurrency_limit(Some("many")).is_err());
        assert!(parse_grpc_concurrency_limit(Some("257")).is_err());
    }

    #[test]
    fn legacy_business_http_api_is_disabled_unless_explicitly_enabled() {
        assert!(!parse_legacy_http_api_enabled(None).unwrap());
        assert!(!parse_legacy_http_api_enabled(Some("false")).unwrap());
        assert!(!parse_legacy_http_api_enabled(Some("0")).unwrap());
        assert!(parse_legacy_http_api_enabled(Some("true")).unwrap());
        assert!(parse_legacy_http_api_enabled(Some("yes")).unwrap());
        assert!(parse_legacy_http_api_enabled(Some("enabled")).is_err());
    }
}

#[cfg(all(test, feature = "ml"))]
mod public_dataset_tests {
    use super::{
        parse_uci_student_dropout, parse_uci_student_performance, train_uci_student_benchmark,
        train_uci_student_dropout_benchmark,
    };

    #[test]
    fn parses_public_student_data_without_using_final_grade_as_a_feature() {
        let mut csv =
            String::from("studytime,failures,schoolsup,paid,activities,absences,G1,G2,G3\n");
        for _ in 0..50 {
            csv.push_str("2,0,yes,no,yes,4,11,12,13\n");
            csv.push_str("1,2,no,yes,no,8,7,8,9\n");
        }

        let (features, labels) =
            parse_uci_student_performance(csv.as_bytes()).expect("valid UCI rows should parse");

        assert_eq!(features.len(), 100);
        assert_eq!(labels.len(), 100);
        assert_eq!(
            features[0],
            vec![0.55, 0.6, 0.5, 0.0, 4.0 / 93.0, 1.0, 0.0, 1.0]
        );
        assert_eq!(labels[0], 1.0);
        assert_eq!(labels[1], 0.0);

        let model = train_uci_student_benchmark(&features, &labels)
            .expect("valid benchmark examples should train");
        assert_eq!(model.metrics["datasetRecords"], 100);
        assert_eq!(model.metrics["validationSamples"], 20);
    }

    #[test]
    fn rejects_a_dataset_missing_required_features() {
        let csv = b"studytime,G3\n2,12\n";
        let result = parse_uci_student_performance(csv);

        assert!(result.is_err());
    }

    #[test]
    fn parses_dropout_benchmark_data_for_education_progress_modules() {
        let mut csv = String::from(
            "Curricular units 1st sem (enrolled),Curricular units 1st sem (evaluations),Curricular units 1st sem (approved),Curricular units 1st sem (grade),Curricular units 1st sem (without evaluations),Target\n",
        );
        for _ in 0..50 {
            csv.push_str("12,15,9,15,1,Graduate\n");
            csv.push_str("8,4,2,8,4,Dropout\n");
        }

        let (features, labels) = parse_uci_student_dropout(csv.as_bytes())
            .expect("valid dropout benchmark rows should parse");

        assert_eq!(features.len(), 100);
        assert_eq!(labels.len(), 100);
        assert_eq!(features[0][0], 12.0 / 26.0);
        assert_eq!(labels[0], 1.0);
        assert_eq!(labels[1], 0.0);

        let model = train_uci_student_dropout_benchmark(&features, &labels)
            .expect("valid dropout benchmark examples should train");
        assert_eq!(model.metrics["datasetRecords"], 100);
        assert_eq!(model.metrics["validationSamples"], 20);
    }

    #[test]
    #[ignore = "requires the downloaded UCI dataset at UCI_STUDENT_DATA_PATH"]
    fn trains_and_evaluates_on_the_downloaded_uci_dataset() {
        let path = std::env::var("UCI_STUDENT_DATA_PATH")
            .expect("set UCI_STUDENT_DATA_PATH to the downloaded UCI CSV");
        let data = std::fs::read(path).expect("read downloaded UCI dataset");
        let (features, labels) =
            parse_uci_student_performance(&data).expect("validate official dataset");
        let model = train_uci_student_benchmark(&features, &labels).expect("train benchmark model");

        println!("{}", model.metrics);
        assert_eq!(model.weights.len(), 8);
        assert!(model.metrics["rocAuc"].as_f64().unwrap().is_finite());
    }
}
