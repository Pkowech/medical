use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{Pool, Postgres};

pub const MODEL_FEATURE_NAMES: [&str; 8] = [
    "completed_materials",
    "average_score",
    "study_time",
    "difficulty_preference",
    "learning_style",
    "engagement_level",
    "quiz_performance",
    "material_interaction",
];

/// Enforce the units and ranges shared by Linfa training data and live feature
/// extraction. This prevents valid-looking but differently scaled CSV values
/// from being promoted into the serving path.
pub fn validate_model_features(features: &[f64]) -> Result<(), String> {
    if features.len() != MODEL_FEATURE_NAMES.len() {
        return Err(format!(
            "Expected {} model features, got {}",
            MODEL_FEATURE_NAMES.len(),
            features.len()
        ));
    }
    if features.iter().any(|value| !value.is_finite()) {
        return Err("Model features must be finite".to_string());
    }
    if features[0] < 0.0 || features[2] < 0.0 {
        return Err("completed_materials and study_time must be non-negative".to_string());
    }
    if !(0.0..=100.0).contains(&features[1]) || !(0.0..=100.0).contains(&features[6]) {
        return Err(
            "average_score and quiz_performance must use percentage units [0, 100]".to_string(),
        );
    }
    if [features[3], features[4], features[5], features[7]]
        .iter()
        .any(|value| !(0.0..=1.0).contains(value))
    {
        return Err(
            "difficulty_preference, learning_style, engagement_level, and material_interaction must be in [0, 1]".to_string(),
        );
    }
    Ok(())
}

#[derive(Debug, sqlx::FromRow, Serialize, Deserialize)]
pub struct LearningHistoryItem {
    pub material_id: String,
    pub score: Option<f64>,
    pub duration: Option<i32>,
    pub category: String,
    pub timestamp: DateTime<Utc>,
    pub difficulty: Option<f64>,
    pub engagement: Option<f64>,
    pub item_type: Option<String>,
    pub interaction_score: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UserFeatures {
    pub completed_materials: i64,
    pub average_score: f64,
    pub study_time: i64,
    pub recent_quiz_performance: f64,
    pub preferred_categories: Vec<String>,
    pub difficulty_preference: f64,
    pub learning_style: f64,
    pub engagement_level: f64,
    pub quiz_performance: f64,
    pub material_interaction: f64,
}

impl UserFeatures {
    /// Legacy order retained for Burn and Linfa v1-v4 artifacts.
    pub fn model_features(&self) -> [f64; 8] {
        [
            self.completed_materials as f64,
            self.average_score,
            self.study_time as f64,
            self.difficulty_preference,
            self.learning_style,
            self.engagement_level,
            self.quiz_performance,
            self.material_interaction,
        ]
    }

    /// Linfa v5 replaces the duplicate all-time score input with the mean of
    /// the five most recent completed quizzes.
    pub fn linfa_model_features(&self) -> [f64; 8] {
        let mut features = self.model_features();
        features[6] = self.recent_quiz_performance;
        features
    }
}

#[derive(Debug, sqlx::FromRow)]
struct User {
    preferences: Option<serde_json::Value>,
}

fn preference_value(preferences: &Option<serde_json::Value>, key: &str) -> f64 {
    preferences
        .as_ref()
        .and_then(|value| value.get(key))
        .and_then(serde_json::Value::as_f64)
        .filter(|value| value.is_finite() && (0.0..=1.0).contains(value))
        .unwrap_or(0.5)
}

pub async fn extract_user_features(
    user_id: String,
    pool: &Pool<Postgres>,
) -> Result<UserFeatures, sqlx::Error> {
    let user = sqlx::query_as::<_, User>("SELECT preferences FROM users WHERE id = $1")
        .bind(&user_id)
        .fetch_optional(pool)
        .await?
        .ok_or(sqlx::Error::RowNotFound)?;

    let completed_materials: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT material_id)::bigint
         FROM topic_progress
         WHERE user_id = $1
           AND material_id IS NOT NULL
           AND completion_percentage >= 100",
    )
    .bind(&user_id)
    .fetch_one(pool)
    .await?;

    let average_score: f64 = sqlx::query_scalar(
        "SELECT COALESCE(AVG(percentage), 0)::double precision
         FROM quiz_attempts
         WHERE user_id = $1 AND completed_at IS NOT NULL",
    )
    .bind(&user_id)
    .fetch_one(pool)
    .await?;

    let recent_quiz_performance: f64 = sqlx::query_scalar(
        "SELECT COALESCE(AVG(recent.percentage), 0)::double precision
         FROM (
             SELECT percentage
             FROM quiz_attempts
             WHERE user_id = $1 AND completed_at IS NOT NULL
             ORDER BY completed_at DESC, id DESC
             LIMIT 5
         ) AS recent",
    )
    .bind(&user_id)
    .fetch_one(pool)
    .await?;

    let study_time: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(duration), 0)::bigint
         FROM study_sessions
         WHERE user_id = $1
           AND is_valid = TRUE
           AND end_time IS NOT NULL
           AND duration >= 0",
    )
    .bind(&user_id)
    .fetch_one(pool)
    .await?;

    let preferred_categories: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT COALESCE(category_id, topic_id, unit_id)
         FROM quizzes
         WHERE id IN (
             SELECT DISTINCT quiz_id
             FROM quiz_attempts
             WHERE user_id = $1 AND completed_at IS NOT NULL
         )
           AND COALESCE(category_id, topic_id, unit_id) IS NOT NULL",
    )
    .bind(&user_id)
    .fetch_all(pool)
    .await?;

    let engagement_level: f64 = sqlx::query_scalar(
        "SELECT LEAST(COUNT(*)::double precision / 200.0, 1.0)
         FROM user_activities
        WHERE user_id = $1
          AND created_at >= NOW() - INTERVAL '30 days'",
    )
    .bind(&user_id)
    .fetch_one(pool)
    .await?;

    let material_interaction: f64 = sqlx::query_scalar(
        "SELECT COALESCE(
             AVG(GREATEST(0.0, LEAST(1.0, view_count * 0.2 + download_count * 0.8))),
             0
         )::double precision
         FROM material_events
         WHERE user_id = $1
           AND last_occurred_at >= NOW() - INTERVAL '30 days'",
    )
    .bind(&user_id)
    .fetch_one(pool)
    .await?;

    Ok(UserFeatures {
        completed_materials,
        average_score,
        study_time,
        recent_quiz_performance,
        preferred_categories,
        difficulty_preference: preference_value(&user.preferences, "difficultyPreference"),
        learning_style: preference_value(&user.preferences, "learningStyle"),
        engagement_level,
        quiz_performance: average_score,
        material_interaction,
    })
}

#[cfg(test)]
mod tests {
    use super::{preference_value, validate_model_features, UserFeatures};

    #[test]
    fn linfa_v5_uses_recent_quiz_score_while_legacy_models_keep_all_time_score() {
        let features = UserFeatures {
            completed_materials: 3,
            average_score: 72.0,
            study_time: 180,
            recent_quiz_performance: 84.0,
            preferred_categories: Vec::new(),
            difficulty_preference: 0.5,
            learning_style: 0.5,
            engagement_level: 0.4,
            quiz_performance: 72.0,
            material_interaction: 0.3,
        };
        assert_eq!(features.model_features()[6], 72.0);
        assert_eq!(features.linfa_model_features()[6], 84.0);
    }

    #[test]
    fn model_feature_validation_enforces_units_and_ranges() {
        assert!(validate_model_features(&[0.0, 100.0, 0.0, 0.0, 0.5, 1.0, 99.0, 0.4]).is_ok());
        assert!(validate_model_features(&[0.0, 100.1, 0.0, 0.0, 0.5, 1.0, 99.0, 0.4]).is_err());
        assert!(validate_model_features(&[0.0, 100.0, 0.0, 0.0, 0.5, 1.01, 99.0, 0.4]).is_err());
        assert!(validate_model_features(&[0.0, 100.0, 0.0, 0.0, 0.5, 1.0, 99.0]).is_err());
    }

    #[test]
    fn preference_value_uses_stored_numeric_preference() {
        let preferences = Some(serde_json::json!({"learningStyle": 0.7}));

        assert_eq!(preference_value(&preferences, "learningStyle"), 0.7);
    }

    #[test]
    fn preference_value_uses_neutral_prior_when_unset() {
        assert_eq!(preference_value(&None, "difficultyPreference"), 0.5);
    }

    #[test]
    fn preference_value_uses_neutral_prior_for_out_of_range_value() {
        let preferences = Some(serde_json::json!({"difficultyPreference": 1.5}));
        assert_eq!(preference_value(&preferences, "difficultyPreference"), 0.5);
    }
}
