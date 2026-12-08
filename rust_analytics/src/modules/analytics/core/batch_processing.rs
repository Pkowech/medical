use super::data_processor;
use crate::observability::metrics as obs_metrics;
use serde::{Deserialize, Serialize};
use sqlx::{Pool, Postgres};
use std::collections::HashSet;

const MAX_BATCH_USERS: usize = 500;

#[derive(Debug, Serialize, Deserialize)]
pub struct BatchProcessingResult {
    pub success: bool,
    pub message: String,
    pub processed_users: u32,
    pub user_summaries: Vec<UserAnalyticsSummary>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct UserAnalyticsSummary {
    pub user_id: String,
    pub average_quiz_score: f64,
    pub total_study_minutes: f64,
    pub progress_records: f64,
    pub quiz_records: f64,
    pub study_days: f64,
}

pub async fn process_analytics_for_users(
    pool: &Pool<Postgres>,
    user_ids: &[String],
) -> Result<BatchProcessingResult, String> {
    if user_ids.len() > MAX_BATCH_USERS {
        return Err(format!("Batch is limited to {MAX_BATCH_USERS} users"));
    }

    let mut seen_user_ids = HashSet::with_capacity(user_ids.len());
    let mut unique_user_ids = Vec::with_capacity(user_ids.len());
    for user_id in user_ids {
        uuid::Uuid::parse_str(user_id)
            .map_err(|_| "Every batch user_id must be a UUID".to_string())?;
        if seen_user_ids.insert(user_id.as_str()) {
            unique_user_ids.push(user_id);
        }
    }

    let mut processed_count = 0_u32;
    let mut summaries = Vec::with_capacity(unique_user_ids.len());

    for user_id in unique_user_ids {
        let (progress_df, quizzes_df, study_time_df) = data_processor::get_user_data(pool, user_id)
            .await
            .map_err(|error| format!("Failed to load analytics for user {user_id}: {error}"))?;
        let summary = data_processor::process_user_data(&progress_df, &quizzes_df, &study_time_df)
            .map_err(|error| format!("Failed to process analytics for user {user_id}: {error}"))?;
        let value = |column: &str| -> Result<f64, String> {
            summary
                .column(column)
                .map_err(|error| error.to_string())?
                .as_materialized_series()
                .f64()
                .map_err(|error| error.to_string())?
                .get(0)
                .ok_or_else(|| format!("Missing processed metric {column}"))
        };
        summaries.push(UserAnalyticsSummary {
            user_id: user_id.to_string(),
            average_quiz_score: value("avg_quiz_score")?,
            total_study_minutes: value("total_study_minutes")?,
            progress_records: value("num_progress_records")?,
            quiz_records: value("num_quiz_records")?,
            study_days: value("num_study_time_records")?,
        });
        processed_count = processed_count
            .checked_add(1)
            .ok_or_else(|| "Processed-user count overflow".to_string())?;
    }

    obs_metrics::inc_polars_batch_users(u64::from(processed_count));

    Ok(BatchProcessingResult {
        success: true,
        message: format!("Processed {processed_count} users."),
        processed_users: processed_count,
        user_summaries: summaries,
    })
}

// Compute average p_known per skill across the given user set (or full DB if empty) and set gauge
pub async fn update_bkt_skill_avg_metrics(pool: &Pool<Postgres>) -> Result<(), String> {
    // Query average p_known by skill
    let rows: Vec<(String, f64)> = sqlx::query_as(
        "SELECT skill_id, AVG(p_known) as avg_p_known FROM user_skill_states GROUP BY skill_id",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("DB error fetching skill averages: {}", e))?;

    for (skill_id, avg_p) in rows.into_iter() {
        obs_metrics::set_bkt_skill_avg(&skill_id, avg_p);
    }

    Ok(())
}
