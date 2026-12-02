use chrono::NaiveDateTime;
use sqlx::{Error, Pool, Postgres, Row};

#[derive(Debug, sqlx::FromRow)]
pub struct QuizAttemptHistoryItem {
    pub attempt_id: String,
    pub quiz_id: String,
    pub score: f64,
    pub results_available: bool,
    pub date: Option<NaiveDateTime>,
    pub total_questions: i32,
    pub correct_answers: i32,
    pub time_taken_seconds: i32,
    pub quiz_title: String,
    pub unit_id: String,
    pub unit_title: String,
    pub topic_id: String,
    pub topic_title: String,
    pub course_id: String,
    pub course_title: String,
    pub is_past_paper: bool,
    pub paper_title: String,
    pub paper_year: i32,
    pub learning_path_title: String,
}

#[derive(Debug, sqlx::FromRow)]
pub struct QuizAttemptHistoryStats {
    pub total_attempts: i64,
    pub visible_attempt_count: i64,
    pub average_score: Option<f64>,
    pub best_score: Option<f64>,
    pub total_time_spent_seconds: Option<i64>,
}

pub async fn get_quiz_attempt_history(
    user_id: &str,
    limit: Option<i32>,
    offset: Option<i32>,
    completed_only: bool,
    enforce_results_visibility: bool,
    pool: &Pool<Postgres>,
) -> Result<(Vec<QuizAttemptHistoryItem>, QuizAttemptHistoryStats, f64), Error> {
    let mut query_string = String::from(
        "SELECT qa.id AS attempt_id,
                qa.quiz_id,
                CASE WHEN $2 AND NOT q.show_results THEN 0
                     ELSE COALESCE(qa.percentage, qa.score) END::double precision AS score,
                q.show_results AS results_available,
                qa.completed_at AS date,
                qa.total_questions,
                qa.correct_answers,
                COALESCE(qa.time_taken, 0) AS time_taken_seconds,
                q.title AS quiz_title,
                COALESCE(u.id, practice_topic.unit_id, '') AS unit_id,
                COALESCE(u.title, u.name, '') AS unit_title,
                COALESCE(q.topic_practice_for_id, q.topic_id, '') AS topic_id,
                COALESCE(practice_topic.name, assessment_topic.name, '') AS topic_title,
                COALESCE(c.id, '') AS course_id,
                COALESCE(c.title, c.name, '') AS course_title,
                (ep.id IS NOT NULL) AS is_past_paper,
                COALESCE(ep.title, '') AS paper_title,
                COALESCE(ep.exam_year, 0) AS paper_year,
                COALESCE((
                    SELECT lp.title
                    FROM learning_path_modules lpm
                    JOIN learning_path_phases lpp ON lpp.id = lpm.phase_id
                    JOIN learning_paths lp ON lp.id = lpp.learning_path_id
                    WHERE lpm.type = 'assessment'
                      AND (lpm.quiz_id = q.id OR lpm.resource_id = q.id)
                    ORDER BY lpm.created_at ASC
                    LIMIT 1
                ), '') AS learning_path_title
         FROM quiz_attempts qa
         JOIN quizzes q ON q.id = qa.quiz_id
         LEFT JOIN topics practice_topic ON practice_topic.id = q.topic_practice_for_id
         LEFT JOIN topics assessment_topic ON assessment_topic.id = q.topic_id
         LEFT JOIN units u ON u.id = COALESCE(q.unit_id, practice_topic.unit_id)
         LEFT JOIN courses c ON c.id = u.course_id
         LEFT JOIN exam_papers ep ON ep.quiz_id = q.id
         WHERE qa.user_id = $1
           AND ($3 = false OR qa.completed_at IS NOT NULL)
         ORDER BY qa.completed_at DESC, qa.id DESC",
    );
    let mut param_index = 4;

    if limit.is_some() {
        query_string.push_str(&format!(" LIMIT ${}", param_index));
        param_index += 1;
    }
    if offset.is_some() {
        query_string.push_str(&format!(" OFFSET ${}", param_index));
    }

    let mut query = sqlx::query_as::<_, QuizAttemptHistoryItem>(&query_string)
        .bind(user_id)
        .bind(enforce_results_visibility)
        .bind(completed_only);

    if let Some(l) = limit {
        query = query.bind(l);
    }
    if let Some(o) = offset {
        query = query.bind(o);
    }

    let attempts = query.fetch_all(pool).await?;
    let stats_query = "SELECT COUNT(*)::bigint AS total_attempts,
                COUNT(*) FILTER (WHERE q.show_results)::bigint AS visible_attempt_count,
                AVG(COALESCE(qa.percentage, qa.score))
                    FILTER (WHERE $2 = false OR q.show_results)::double precision AS average_score,
                MAX(COALESCE(qa.percentage, qa.score))
                    FILTER (WHERE $2 = false OR q.show_results)::double precision AS best_score,
                COALESCE(SUM(qa.time_taken), 0)::bigint AS total_time_spent_seconds
         FROM quiz_attempts qa
         JOIN quizzes q ON q.id = qa.quiz_id
         WHERE qa.user_id = $1
           AND ($3 = false OR qa.completed_at IS NOT NULL)";
    let stats = sqlx::query_as::<_, QuizAttemptHistoryStats>(&stats_query)
        .bind(user_id)
        .bind(enforce_results_visibility)
        .bind(completed_only)
        .fetch_one(pool)
        .await?;
    let recent_scores_query = "SELECT
             (ARRAY_AGG(COALESCE(qa.percentage, qa.score)
                 ORDER BY qa.completed_at DESC, qa.id DESC)
                 FILTER (WHERE $2 = false OR q.show_results))[1]::double precision AS latest,
             (ARRAY_AGG(COALESCE(qa.percentage, qa.score)
                 ORDER BY qa.completed_at ASC, qa.id ASC)
                 FILTER (WHERE $2 = false OR q.show_results))[1]::double precision AS oldest,
             (ARRAY_AGG(COALESCE(qa.percentage, qa.score)
                 ORDER BY qa.completed_at DESC, qa.id DESC)
                 FILTER (WHERE $2 = false OR q.show_results))[2]::double precision AS previous
         FROM quiz_attempts qa
         JOIN quizzes q ON q.id = qa.quiz_id
         WHERE qa.user_id = $1
           AND ($3 = false OR qa.completed_at IS NOT NULL)";
    let recent_scores = sqlx::query(&recent_scores_query)
        .bind(user_id)
        .bind(enforce_results_visibility)
        .bind(completed_only)
        .fetch_one(pool)
        .await?;
    let latest: Option<f64> = recent_scores.try_get("latest")?;
    let comparison_score: Option<f64> = recent_scores.try_get(if enforce_results_visibility {
        "oldest"
    } else {
        "previous"
    })?;
    let recent_improvement = match (latest, comparison_score) {
        (Some(latest), Some(comparison_score)) => latest - comparison_score,
        _ => 0.0,
    };

    Ok((attempts, stats, recent_improvement))
}
