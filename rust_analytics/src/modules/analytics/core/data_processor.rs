use polars::prelude::*;
use sqlx::{Pool, Postgres};

#[derive(sqlx::FromRow, Debug)]
pub struct UserProgress {
    pub course_id: String,
    pub unit_id: String,
    pub progress: f64,
}

#[derive(sqlx::FromRow, Debug)]
pub struct UserQuiz {
    pub quiz_id: String,
    pub score: f64,
    pub attempts: i64,
}

#[derive(sqlx::FromRow, Debug)]
pub struct UserStudyTime {
    pub date: chrono::NaiveDate,
    pub minutes: f64,
}

pub async fn get_user_data(
    pool: &Pool<Postgres>,
    user_id: &str,
) -> Result<(DataFrame, DataFrame, DataFrame), String> {
    let user_id = uuid::Uuid::parse_str(user_id)
        .map_err(|_| "Analytics user_id must be a UUID".to_string())?;
    let user_id = user_id.to_string();
    let progress_data = sqlx::query_as::<_, UserProgress>(
        "SELECT COALESCE(course_id, '') AS course_id,
                COALESCE(unit_id, '') AS unit_id,
                progress_percentage::double precision AS progress
         FROM topic_progress
         WHERE user_id = $1",
    )
    .bind(&user_id)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("Failed to load progress rows: {error}"))?;
    let quizzes_data = sqlx::query_as::<_, UserQuiz>(
        "SELECT quiz_id,
                AVG(percentage)::double precision AS score,
                COUNT(*)::bigint AS attempts
         FROM quiz_attempts
         WHERE user_id = $1 AND completed_at IS NOT NULL
         GROUP BY quiz_id",
    )
    .bind(&user_id)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("Failed to load quiz rows: {error}"))?;
    let study_time_data = sqlx::query_as::<_, UserStudyTime>(
        "SELECT start_time::date AS date,
                COALESCE(SUM(duration), 0)::double precision AS minutes
         FROM study_sessions
         WHERE user_id = $1
           AND is_valid = TRUE
           AND end_time IS NOT NULL
           AND duration >= 0
         GROUP BY start_time::date",
    )
    .bind(&user_id)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("Failed to load study-time rows: {error}"))?;

    let progress_df = df!(
        "course_id" => progress_data.iter().map(|row| row.course_id.as_str()).collect::<Vec<_>>(),
        "unit_id" => progress_data.iter().map(|row| row.unit_id.as_str()).collect::<Vec<_>>(),
        "progress" => progress_data.iter().map(|row| row.progress).collect::<Vec<_>>(),
    )
    .map_err(|error| format!("Failed to build progress frame: {error}"))?;
    let quizzes_df = df!(
        "quiz_id" => quizzes_data.iter().map(|row| row.quiz_id.as_str()).collect::<Vec<_>>(),
        "score" => quizzes_data.iter().map(|row| row.score).collect::<Vec<_>>(),
        "attempts" => quizzes_data.iter().map(|row| row.attempts).collect::<Vec<_>>(),
    )
    .map_err(|error| format!("Failed to build quiz frame: {error}"))?;
    let study_time_df = df!(
        "date" => study_time_data.iter().map(|row| row.date).collect::<Vec<_>>(),
        "minutes" => study_time_data.iter().map(|row| row.minutes).collect::<Vec<_>>(),
    )
    .map_err(|error| format!("Failed to build study-time frame: {error}"))?;

    Ok((progress_df, quizzes_df, study_time_df))
}

/// Summarize independent data sources. Progress and quiz rows have no shared
/// key in this data model, so they must not be joined on a guessed column.
pub fn process_user_data(
    progress_df: &DataFrame,
    quizzes_df: &DataFrame,
    study_time_df: &DataFrame,
) -> Result<DataFrame, PolarsError> {
    let avg_quiz_score = quizzes_df
        .column("score")?
        .as_materialized_series()
        .mean()
        .unwrap_or(0.0);
    let total_study_minutes = study_time_df
        .column("minutes")?
        .as_materialized_series()
        .sum::<f64>()?;

    df!(
        "avg_quiz_score" => &[avg_quiz_score],
        "total_study_minutes" => &[total_study_minutes],
        "num_progress_records" => &[progress_df.height() as f64],
        "num_quiz_records" => &[quizzes_df.height() as f64],
        "num_study_time_records" => &[study_time_df.height() as f64],
    )
}

/// Compare two score windows using Polars so the gRPC learning analytics path
/// and batch analytics share dataframe-based aggregation behavior.
pub fn calculate_improvement_rate(
    recent_scores: &[f64],
    previous_scores: &[f64],
) -> Result<f32, PolarsError> {
    if previous_scores.is_empty() {
        return Ok(0.0);
    }
    let recent = df!("score" => recent_scores)?;
    let previous = df!("score" => previous_scores)?;
    let recent_mean = recent
        .column("score")?
        .as_materialized_series()
        .mean()
        .unwrap_or(0.0);
    let previous_mean = previous
        .column("score")?
        .as_materialized_series()
        .mean()
        .unwrap_or(0.0);
    Ok((recent_mean - previous_mean) as f32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rejects_invalid_user_uuid_before_running_queries() {
        let pool = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://postgres:postgres@127.0.0.1:1/unused")
            .expect("lazy pool accepts a syntactically valid URL");
        let error = get_user_data(&pool, "not-a-uuid")
            .await
            .expect_err("malformed UUID is rejected before DB access");
        assert!(error.contains("must be a UUID"));
    }

    #[test]
    fn summarizes_independent_frames_without_a_join_key() {
        let progress =
            df!("course_id" => &["course-a"], "unit_id" => &["unit-a"], "progress" => &[75.0])
                .expect("valid progress frame");
        let quizzes = df!("quiz_id" => &["quiz-a", "quiz-b"], "score" => &[80.0, 100.0], "attempts" => &[1_i64, 2_i64])
            .expect("valid quiz frame");
        let study = df!("date" => &[chrono::NaiveDate::from_ymd_opt(2026, 1, 1).unwrap()], "minutes" => &[30.0_f64])
            .expect("valid study frame");

        let metrics = process_user_data(&progress, &quizzes, &study).expect("valid summary");
        assert_eq!(
            metrics
                .column("avg_quiz_score")
                .unwrap()
                .f64()
                .unwrap()
                .get(0),
            Some(90.0)
        );
        assert_eq!(
            metrics
                .column("total_study_minutes")
                .unwrap()
                .f64()
                .unwrap()
                .get(0),
            Some(30.0)
        );
        assert_eq!(
            metrics
                .column("num_progress_records")
                .unwrap()
                .f64()
                .unwrap()
                .get(0),
            Some(1.0)
        );
    }

    #[test]
    fn improvement_rate_uses_polars_window_means() {
        assert_eq!(
            calculate_improvement_rate(&[80.0, 100.0], &[40.0, 60.0]).unwrap(),
            40.0
        );
        assert_eq!(calculate_improvement_rate(&[50.0], &[]).unwrap(), 0.0);
    }
}
