use super::data_processor;
use crate::observability::metrics as obs_metrics;
use serde::{Deserialize, Serialize};
use sqlx::{Pool, Postgres};
use std::collections::HashSet;

const MAX_BATCH_USERS: usize = 500;

#[derive(Debug, thiserror::Error)]
pub enum BatchProcessingError {
    #[error("{0}")]
    InvalidArgument(String),
    #[error("{0}")]
    Internal(String),
}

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

fn canonicalize_user_ids(user_ids: &[String]) -> Result<Vec<String>, BatchProcessingError> {
    if user_ids.len() > MAX_BATCH_USERS {
        return Err(BatchProcessingError::InvalidArgument(format!(
            "Batch is limited to {MAX_BATCH_USERS} users"
        )));
    }

    let mut seen_user_ids = HashSet::with_capacity(user_ids.len());
    let mut unique_user_ids = Vec::with_capacity(user_ids.len());
    for user_id in user_ids {
        let canonical_id = uuid::Uuid::parse_str(user_id)
            .map_err(|_| {
                BatchProcessingError::InvalidArgument(
                    "Every batch user_id must be a UUID".to_string(),
                )
            })?
            .to_string();
        if seen_user_ids.insert(canonical_id.clone()) {
            unique_user_ids.push(canonical_id);
        }
    }
    Ok(unique_user_ids)
}

pub async fn process_analytics_for_users(
    pool: &Pool<Postgres>,
    user_ids: &[String],
) -> Result<BatchProcessingResult, BatchProcessingError> {
    let unique_user_ids = canonicalize_user_ids(user_ids)?;

    let summaries_df = data_processor::get_user_data_for_users(pool, &unique_user_ids)
        .await
        .map_err(BatchProcessingError::Internal)?;
    let mut summaries = Vec::with_capacity(unique_user_ids.len());

    let user_ids = summaries_df
        .column("user_id")
        .map_err(|error| BatchProcessingError::Internal(error.to_string()))?
        .str()
        .map_err(|error| BatchProcessingError::Internal(error.to_string()))?;
    let metric = |name: &str| -> Result<Vec<f64>, BatchProcessingError> {
        let values = summaries_df
            .column(name)
            .map_err(|error| BatchProcessingError::Internal(error.to_string()))?
            .as_materialized_series()
            .f64()
            .map_err(|error| BatchProcessingError::Internal(error.to_string()))?;
        (0..summaries_df.height())
            .map(|row| {
                values.get(row).ok_or_else(|| {
                    BatchProcessingError::Internal(format!(
                        "Missing batched metric {name} at row {row}"
                    ))
                })
            })
            .collect()
    };
    let average_quiz_score = metric("average_quiz_score")?;
    let total_study_minutes = metric("total_study_minutes")?;
    let progress_records = metric("progress_records")?;
    let quiz_records = metric("quiz_records")?;
    let study_days = metric("study_days")?;

    for row in 0..summaries_df.height() {
        summaries.push(UserAnalyticsSummary {
            user_id: user_ids
                .get(row)
                .ok_or_else(|| {
                    BatchProcessingError::Internal(format!(
                        "Missing batched analytics user ID at row {row}"
                    ))
                })?
                .to_string(),
            average_quiz_score: *average_quiz_score.get(row).ok_or_else(|| {
                BatchProcessingError::Internal(format!(
                    "Missing batched average quiz score at row {row}"
                ))
            })?,
            total_study_minutes: *total_study_minutes.get(row).ok_or_else(|| {
                BatchProcessingError::Internal(format!(
                    "Missing batched study minutes at row {row}"
                ))
            })?,
            progress_records: *progress_records.get(row).ok_or_else(|| {
                BatchProcessingError::Internal(format!(
                    "Missing batched progress count at row {row}"
                ))
            })?,
            quiz_records: *quiz_records.get(row).ok_or_else(|| {
                BatchProcessingError::Internal(format!("Missing batched quiz count at row {row}"))
            })?,
            study_days: *study_days.get(row).ok_or_else(|| {
                BatchProcessingError::Internal(format!(
                    "Missing batched study-day count at row {row}"
                ))
            })?,
        });
    }

    let processed_count = u32::try_from(summaries.len())
        .map_err(|_| BatchProcessingError::Internal("Processed-user count overflow".to_string()))?;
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

#[cfg(test)]
mod tests {
    use super::{canonicalize_user_ids, BatchProcessingError};

    #[test]
    fn batch_ids_are_canonical_deduplicated_and_keep_request_order() {
        let ids = vec![
            "ABCDEFAB-CDEF-ABCD-EFAB-CDEFABCDEFAB".to_string(),
            "00000000-0000-0000-0000-000000000001".to_string(),
            "abcdefab-cdef-abcd-efab-cdefabcdefab".to_string(),
        ];
        let unique = canonicalize_user_ids(&ids).expect("valid UUIDs");
        assert_eq!(
            unique,
            vec![
                "abcdefab-cdef-abcd-efab-cdefabcdefab".to_string(),
                "00000000-0000-0000-0000-000000000001".to_string(),
            ]
        );
    }

    #[test]
    fn malformed_and_over_limit_batches_are_invalid_arguments() {
        assert!(matches!(
            canonicalize_user_ids(&["not-a-uuid".to_string()]),
            Err(BatchProcessingError::InvalidArgument(_))
        ));
        let over_limit = vec!["00000000-0000-0000-0000-000000000001".to_string(); 501];
        assert!(matches!(
            canonicalize_user_ids(&over_limit),
            Err(BatchProcessingError::InvalidArgument(_))
        ));
    }
}
