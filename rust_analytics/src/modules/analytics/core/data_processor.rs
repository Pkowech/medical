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

#[derive(sqlx::FromRow)]
struct BatchProgressCount {
    user_id: String,
    records: i64,
}

#[derive(sqlx::FromRow)]
struct BatchUserQuiz {
    user_id: String,
    quiz_id: String,
    score: f64,
}

#[derive(sqlx::FromRow)]
struct BatchStudyAggregate {
    user_id: String,
    minutes: f64,
    study_days: i64,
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

/// Load already-aggregated user data for a batch in three database round trips,
/// then build per-user Polars frames for the shared analytics calculations.
pub async fn get_user_data_for_users(
    pool: &Pool<Postgres>,
    user_ids: &[String],
) -> Result<DataFrame, String> {
    let ids = user_ids.to_vec();
    let progress_query = sqlx::query_as::<_, BatchProgressCount>(
        "SELECT user_id, COUNT(*)::bigint AS records
         FROM topic_progress
         WHERE user_id = ANY($1::text[])
         GROUP BY user_id",
    )
    .bind(ids.clone())
    .fetch_all(pool);
    let quiz_query = sqlx::query_as::<_, BatchUserQuiz>(
        "SELECT user_id, quiz_id,
                AVG(percentage)::double precision AS score
         FROM quiz_attempts
         WHERE user_id = ANY($1::text[]) AND completed_at IS NOT NULL
         GROUP BY user_id, quiz_id",
    )
    .bind(ids.clone())
    .fetch_all(pool);
    let study_query = sqlx::query_as::<_, BatchStudyAggregate>(
        "SELECT user_id,
                COALESCE(SUM(duration), 0)::double precision AS minutes,
                COUNT(DISTINCT start_time::date)::bigint AS study_days
         FROM study_sessions
         WHERE user_id = ANY($1::text[])
           AND is_valid = TRUE
           AND end_time IS NOT NULL
           AND duration >= 0
         GROUP BY user_id",
    )
    .bind(ids)
    .fetch_all(pool);

    let (progress_rows, quiz_rows, study_rows) =
        tokio::try_join!(progress_query, quiz_query, study_query)
            .map_err(|error| format!("Failed to load batched analytics rows: {error}"))?;

    let progress_user_ids: Vec<&str> = progress_rows
        .iter()
        .map(|row| row.user_id.as_str())
        .collect();
    let progress_counts: Vec<f64> = progress_rows.iter().map(|row| row.records as f64).collect();
    let progress_df = df!("user_id" => progress_user_ids, "progress_records" => progress_counts)
        .map_err(|error| format!("Failed to build batched progress frame: {error}"))?;

    let quiz_user_ids: Vec<&str> = quiz_rows.iter().map(|row| row.user_id.as_str()).collect();
    let quiz_ids: Vec<&str> = quiz_rows.iter().map(|row| row.quiz_id.as_str()).collect();
    let quiz_scores: Vec<f64> = quiz_rows.iter().map(|row| row.score).collect();
    let quizzes_df = df!(
        "user_id" => quiz_user_ids,
        "quiz_id" => quiz_ids,
        "score" => quiz_scores,
    )
    .map_err(|error| format!("Failed to build batched quiz frame: {error}"))?;

    let study_user_ids: Vec<&str> = study_rows.iter().map(|row| row.user_id.as_str()).collect();
    let study_minutes: Vec<f64> = study_rows.iter().map(|row| row.minutes).collect();
    let study_days: Vec<f64> = study_rows.iter().map(|row| row.study_days as f64).collect();
    let study_df = df!(
        "user_id" => study_user_ids,
        "total_study_minutes" => study_minutes,
        "study_days" => study_days,
    )
    .map_err(|error| format!("Failed to build batched study frame: {error}"))?;

    process_batch_frames(user_ids, progress_df, quizzes_df, study_df)
        .map_err(|error| format!("Failed to summarize batched analytics frames: {error}"))
}

/// Join bounded, database-aggregated sources once per batch and let Polars
/// compute the per-user quiz summary. Users without activity remain in output
/// with zero-valued metrics.
fn process_batch_frames(
    user_ids: &[String],
    progress_df: DataFrame,
    quizzes_df: DataFrame,
    study_df: DataFrame,
) -> Result<DataFrame, PolarsError> {
    let user_refs: Vec<&str> = user_ids.iter().map(String::as_str).collect();
    let batch_order: Vec<u64> = (0..user_ids.len()).map(|index| index as u64).collect();
    let users_df = df!("user_id" => user_refs, "batch_order" => batch_order)?;
    let quiz_summary = quizzes_df.lazy().group_by([col("user_id")]).agg([
        col("score").mean().alias("average_quiz_score"),
        col("quiz_id")
            .n_unique()
            .cast(DataType::Float64)
            .alias("quiz_records"),
    ]);

    users_df
        .lazy()
        .join(
            progress_df.lazy(),
            [col("user_id")],
            [col("user_id")],
            JoinArgs::new(JoinType::Left),
        )
        .join(
            quiz_summary,
            [col("user_id")],
            [col("user_id")],
            JoinArgs::new(JoinType::Left),
        )
        .join(
            study_df.lazy(),
            [col("user_id")],
            [col("user_id")],
            JoinArgs::new(JoinType::Left),
        )
        .with_columns([
            col("progress_records").fill_null(lit(0.0)),
            col("average_quiz_score").fill_null(lit(0.0)),
            col("quiz_records").fill_null(lit(0.0)),
            col("total_study_minutes").fill_null(lit(0.0)),
            col("study_days").fill_null(lit(0.0)),
        ])
        .select([
            col("user_id"),
            col("batch_order"),
            col("average_quiz_score"),
            col("total_study_minutes"),
            col("progress_records"),
            col("quiz_records"),
            col("study_days"),
        ])
        .sort(["batch_order"], SortMultipleOptions::default())
        .select([
            col("user_id"),
            col("average_quiz_score"),
            col("total_study_minutes"),
            col("progress_records"),
            col("quiz_records"),
            col("study_days"),
        ])
        .collect()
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
    let progress_records = progress_df
        .column("progress_records")
        .ok()
        .and_then(|column| column.as_materialized_series().sum::<f64>().ok())
        .unwrap_or(progress_df.height() as f64);
    let study_days = study_time_df
        .column("study_days")
        .ok()
        .and_then(|column| column.as_materialized_series().sum::<f64>().ok())
        .unwrap_or(study_time_df.height() as f64);

    df!(
        "avg_quiz_score" => &[avg_quiz_score],
        "total_study_minutes" => &[total_study_minutes],
        "num_progress_records" => &[progress_records],
        "num_quiz_records" => &[quizzes_df.height() as f64],
        "num_study_time_records" => &[study_days],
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
    fn summarizes_database_preaggregated_rows_without_losing_record_counts() {
        let progress = df!("progress_records" => &[7.0_f64]).expect("valid progress aggregate");
        let quizzes = df!(
            "quiz_id" => &["quiz-a", "quiz-b"],
            "score" => &[80.0_f64, 100.0],
            "attempts" => &[1_i64, 2_i64],
        )
        .expect("valid quiz aggregates");
        let study = df!(
            "minutes" => &[95.0_f64],
            "study_days" => &[4.0_f64],
        )
        .expect("valid study aggregates");

        let summary = process_user_data(&progress, &quizzes, &study).expect("valid summary");
        let value = |name: &str| {
            summary
                .column(name)
                .expect("summary field exists")
                .as_materialized_series()
                .f64()
                .expect("summary field is numeric")
                .get(0)
                .expect("summary field has value")
        };
        assert_eq!(value("avg_quiz_score"), 90.0);
        assert_eq!(value("total_study_minutes"), 95.0);
        assert_eq!(value("num_progress_records"), 7.0);
        assert_eq!(value("num_quiz_records"), 2.0);
        assert_eq!(value("num_study_time_records"), 4.0);
    }

    #[test]
    fn improvement_rate_uses_polars_window_means() {
        assert_eq!(
            calculate_improvement_rate(&[80.0, 100.0], &[40.0, 60.0]).unwrap(),
            40.0
        );
        assert_eq!(calculate_improvement_rate(&[50.0], &[]).unwrap(), 0.0);
    }

    #[test]
    fn batch_polars_pipeline_joins_sources_and_keeps_inactive_users() {
        let user_ids = vec![
            "user-a".to_string(),
            "user-b".to_string(),
            "user-c".to_string(),
        ];
        let progress = df!(
            "user_id" => &["user-a"],
            "progress_records" => &[3.0_f64],
        )
        .expect("valid progress frame");
        let quizzes = df!(
            "user_id" => &["user-a", "user-a", "user-b"],
            "quiz_id" => &["quiz-1", "quiz-2", "quiz-3"],
            "score" => &[80.0_f64, 100.0, 60.0],
        )
        .expect("valid quiz frame");
        let study = df!(
            "user_id" => &["user-a"],
            "total_study_minutes" => &[90.0_f64],
            "study_days" => &[2.0_f64],
        )
        .expect("valid study frame");

        let result =
            process_batch_frames(&user_ids, progress, quizzes, study).expect("valid batch summary");
        assert_eq!(result.height(), 3);

        let ids = result
            .column("user_id")
            .expect("user IDs")
            .str()
            .expect("string IDs");
        assert_eq!(ids.get(0), Some("user-a"));
        assert_eq!(ids.get(1), Some("user-b"));
        assert_eq!(ids.get(2), Some("user-c"));
        let averages = result
            .column("average_quiz_score")
            .expect("average scores")
            .f64()
            .expect("numeric averages");
        let quiz_counts = result
            .column("quiz_records")
            .expect("quiz counts")
            .f64()
            .expect("numeric counts");
        let progress_counts = result
            .column("progress_records")
            .expect("progress counts")
            .f64()
            .expect("numeric counts");
        let study_minutes = result
            .column("total_study_minutes")
            .expect("study minutes")
            .f64()
            .expect("numeric minutes");
        let study_days = result
            .column("study_days")
            .expect("study days")
            .f64()
            .expect("numeric days");

        let row_for = |id: &str| {
            (0..result.height())
                .find(|&row| ids.get(row) == Some(id))
                .expect("user remains in batch output")
        };
        let user_a = row_for("user-a");
        assert_eq!(averages.get(user_a), Some(90.0));
        assert_eq!(quiz_counts.get(user_a), Some(2.0));
        assert_eq!(progress_counts.get(user_a), Some(3.0));
        assert_eq!(study_minutes.get(user_a), Some(90.0));
        assert_eq!(study_days.get(user_a), Some(2.0));

        let user_b = row_for("user-b");
        assert_eq!(averages.get(user_b), Some(60.0));
        assert_eq!(quiz_counts.get(user_b), Some(1.0));
        assert_eq!(progress_counts.get(user_b), Some(0.0));
        assert_eq!(study_minutes.get(user_b), Some(0.0));

        let user_c = row_for("user-c");
        assert_eq!(averages.get(user_c), Some(0.0));
        assert_eq!(quiz_counts.get(user_c), Some(0.0));
        assert_eq!(progress_counts.get(user_c), Some(0.0));
        assert_eq!(study_minutes.get(user_c), Some(0.0));
        assert_eq!(study_days.get(user_c), Some(0.0));
    }

    #[test]
    fn batch_polars_pipeline_handles_empty_database_aggregates() {
        let user_ids = vec!["user-without-activity".to_string()];
        let progress = df!(
            "user_id" => Vec::<&str>::new(),
            "progress_records" => Vec::<f64>::new(),
        )
        .expect("typed empty progress frame");
        let quizzes = df!(
            "user_id" => Vec::<&str>::new(),
            "quiz_id" => Vec::<&str>::new(),
            "score" => Vec::<f64>::new(),
        )
        .expect("typed empty quiz frame");
        let study = df!(
            "user_id" => Vec::<&str>::new(),
            "total_study_minutes" => Vec::<f64>::new(),
            "study_days" => Vec::<f64>::new(),
        )
        .expect("typed empty study frame");

        let result = process_batch_frames(&user_ids, progress, quizzes, study)
            .expect("empty aggregates still produce an inactive-user summary");
        assert_eq!(result.height(), 1);
        assert_eq!(
            result
                .column("user_id")
                .expect("user ID")
                .str()
                .expect("string ID")
                .get(0),
            Some("user-without-activity")
        );
        for metric in [
            "average_quiz_score",
            "total_study_minutes",
            "progress_records",
            "quiz_records",
            "study_days",
        ] {
            assert_eq!(
                result
                    .column(metric)
                    .expect("summary metric")
                    .f64()
                    .expect("numeric metric")
                    .get(0),
                Some(0.0),
                "expected zero for {metric}"
            );
        }
    }
}
