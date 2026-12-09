use crate::analytics_proto::{
    GetMaterialStatsRequest, GetMaterialStatsResponse, GetPeerComparisonRequest,
    GetPeerComparisonResponse, GetUserCourseStatsRequest, GetUserCourseStatsResponse,
    GetWeakTopicScoresRequest, GetWeakTopicScoresResponse, WeakTopicScore,
};
use sqlx::postgres::PgRow;
use sqlx::{Pool, Postgres, Row};
use std::collections::{HashMap, HashSet};
use tonic::{Request, Response, Status};

pub struct UserAnalyticsService {
    pool: Pool<Postgres>,
}

#[derive(Clone)]
struct CohortEnrollment {
    user_id: String,
    progress_percentage: Option<f64>,
    institution: Option<String>,
}

impl UserAnalyticsService {
    pub fn new(pool: Pool<Postgres>) -> Self {
        Self { pool }
    }

    fn validate_user_id(user_id: &str) -> Result<(), Status> {
        if user_id.is_empty() {
            return Err(Status::invalid_argument("user_id cannot be empty"));
        }
        Ok(())
    }

    pub async fn get_material_stats(
        &self,
        request: Request<GetMaterialStatsRequest>,
    ) -> Result<Response<GetMaterialStatsResponse>, Status> {
        let material_id = request.into_inner().material_id;
        if material_id.is_empty() {
            return Err(Status::invalid_argument("material_id cannot be empty"));
        }

        let row = sqlx::query(
            "SELECT COALESCE(SUM(view_count) FILTER (WHERE event_type = 'view'), 0)::bigint AS views,
                    COALESCE(SUM(download_count) FILTER (WHERE event_type = 'download'), 0)::bigint AS downloads,
                    COUNT(*) FILTER (WHERE event_type = 'view')::bigint AS unique_viewers
             FROM material_events
             WHERE material_id = $1",
        )
        .bind(&material_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("Material statistics query failed: {error}")))?;

        Ok(Response::new(GetMaterialStatsResponse {
            views: row.try_get("views").map_err(|error| {
                Status::internal(format!("Invalid material view total: {error}"))
            })?,
            downloads: row.try_get("downloads").map_err(|error| {
                Status::internal(format!("Invalid material download total: {error}"))
            })?,
            unique_viewers: row.try_get("unique_viewers").map_err(|error| {
                Status::internal(format!("Invalid material viewer total: {error}"))
            })?,
        }))
    }

    pub async fn get_weak_topic_scores(
        &self,
        request: Request<GetWeakTopicScoresRequest>,
    ) -> Result<Response<GetWeakTopicScoresResponse>, Status> {
        let request = request.into_inner();
        Self::validate_user_id(&request.user_id)?;
        let limit = request.limit.max(0);

        let rows = sqlx::query(
            "WITH score_values AS (
                 SELECT t.id AS topic_id,
                        t.name AS title,
                        t.unit_id,
                        COALESCE(
                            CASE WHEN jsonb_typeof(entry.value->'score') = 'number'
                                 THEN (entry.value->>'score')::double precision END,
                            CASE WHEN jsonb_typeof(entry.value->'bestScore') = 'number'
                                 THEN (entry.value->>'bestScore')::double precision END,
                            CASE WHEN jsonb_typeof(entry.value->'lastScore') = 'number'
                                 THEN (entry.value->>'lastScore')::double precision END
                        ) AS raw_score
                 FROM topic_progress p
                 JOIN topics t ON t.id = p.topic_id
                 CROSS JOIN LATERAL jsonb_array_elements(
                     CASE jsonb_typeof(p.quiz_scores)
                         WHEN 'array' THEN p.quiz_scores
                         WHEN 'object' THEN jsonb_build_array(p.quiz_scores)
                         ELSE '[]'::jsonb
                     END
                 ) AS entry(value)
                 WHERE p.user_id = $1
                   AND p.topic_id IS NOT NULL
             ),
             normalized_scores AS (
                 SELECT topic_id,
                        title,
                        unit_id,
                        CASE WHEN raw_score <= 1 THEN raw_score * 100 ELSE raw_score END AS score
                 FROM score_values
                 WHERE raw_score >= 0
             )
             SELECT topic_id,
                    title,
                    unit_id,
                    AVG(score)::double precision AS average_score,
                    COUNT(*)::bigint AS score_count
             FROM normalized_scores
             GROUP BY topic_id, title, unit_id
             HAVING AVG(score) < 70
             ORDER BY AVG(score), topic_id
             LIMIT $2",
        )
        .bind(&request.user_id)
        .bind(limit)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("Weak-topic score query failed: {error}")))?;

        let topics = rows
            .into_iter()
            .map(|row| {
                let score_count: i64 = row.try_get("score_count").map_err(|error| {
                    Status::internal(format!("Invalid topic score count: {error}"))
                })?;
                Ok(WeakTopicScore {
                    topic_id: row
                        .try_get("topic_id")
                        .map_err(|error| Status::internal(format!("Invalid topic ID: {error}")))?,
                    title: row.try_get("title").map_err(|error| {
                        Status::internal(format!("Invalid topic title: {error}"))
                    })?,
                    unit_id: row.try_get("unit_id").map_err(|error| {
                        Status::internal(format!("Invalid topic unit ID: {error}"))
                    })?,
                    average_score: row.try_get("average_score").map_err(|error| {
                        Status::internal(format!("Invalid topic average score: {error}"))
                    })?,
                    score_count: score_count.min(i32::MAX as i64) as i32,
                })
            })
            .collect::<Result<Vec<_>, Status>>()?;

        Ok(Response::new(GetWeakTopicScoresResponse { topics }))
    }

    pub async fn get_user_course_stats(
        &self,
        request: Request<GetUserCourseStatsRequest>,
    ) -> Result<Response<GetUserCourseStatsResponse>, Status> {
        let user_id = request.into_inner().user_id;
        Self::validate_user_id(&user_id)?;

        let row = sqlx::query(
            "SELECT COUNT(*) FILTER (
                        WHERE status::text IN ('active', 'ACTIVE', 'completed', 'COMPLETED')
                    )::bigint AS total_enrolled,
                    COUNT(*) FILTER (
                        WHERE status::text IN ('completed', 'COMPLETED')
                    )::bigint AS completed,
                    COUNT(*) FILTER (
                        WHERE status::text IN ('active', 'ACTIVE')
                    )::bigint AS in_progress,
                    (
                        SELECT ROUND(AVG(topic_scores.best_score)::numeric)::double precision
                        FROM (
                            SELECT q.topic_id,
                                   GREATEST(MAX(qa.percentage), 0) AS best_score
                            FROM quiz_attempts qa
                            JOIN quizzes q ON q.id = qa.quiz_id
                            WHERE qa.user_id = $1
                              AND qa.completed_at IS NOT NULL
                              AND q.topic_id IS NOT NULL
                            GROUP BY q.topic_id
                        ) topic_scores
                    ) AS average_score,
                    (
                        SELECT ROUND(COALESCE(SUM(duration), 0)::numeric / 60, 1)::double precision
                        FROM study_sessions
                        WHERE user_id = $1
                          AND is_valid = true
                          AND end_time IS NOT NULL
                          AND duration >= 0
                    ) AS hours_spent
             FROM course_enrollments
             WHERE user_id = $1",
        )
        .bind(&user_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|error| {
            Status::internal(format!("User course statistics query failed: {error}"))
        })?;

        let streak: i64 = sqlx::query_scalar(
            "WITH activity_days AS (
                 SELECT DISTINCT (created_at AT TIME ZONE 'UTC')::date AS activity_day
                 FROM user_activities
                 WHERE user_id = $1
                   AND created_at >= NOW() - INTERVAL '60 days'
             ),
             numbered_days AS (
                 SELECT activity_day,
                        ROW_NUMBER() OVER (ORDER BY activity_day DESC) - 1 AS day_index
                 FROM activity_days
             )
             SELECT COUNT(*) FILTER (
                        WHERE (NOW() AT TIME ZONE 'UTC')::date - activity_day <= day_index
                    )::bigint
             FROM numbered_days",
        )
        .bind(&user_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("User activity streak query failed: {error}")))?;

        Ok(Response::new(GetUserCourseStatsResponse {
            total_enrolled: row
                .try_get::<i64, _>("total_enrolled")
                .map_err(|error| Status::internal(format!("Invalid enrollment count: {error}")))?
                .min(i32::MAX as i64) as i32,
            completed: row
                .try_get::<i64, _>("completed")
                .map_err(|error| Status::internal(format!("Invalid completion count: {error}")))?
                .min(i32::MAX as i64) as i32,
            in_progress: row
                .try_get::<i64, _>("in_progress")
                .map_err(|error| Status::internal(format!("Invalid in-progress count: {error}")))?
                .min(i32::MAX as i64) as i32,
            average_score: row.try_get("average_score").map_err(|error| {
                Status::internal(format!("Invalid average course score: {error}"))
            })?,
            hours_spent: row
                .try_get("hours_spent")
                .map_err(|error| Status::internal(format!("Invalid study hours: {error}")))?,
            streak: streak.min(i32::MAX as i64) as i32,
        }))
    }

    pub async fn get_peer_comparison(
        &self,
        request: Request<GetPeerComparisonRequest>,
    ) -> Result<Response<GetPeerComparisonResponse>, Status> {
        let user_id = request.into_inner().user_id;
        Self::validate_user_id(&user_id)?;

        let profile = sqlx::query(
            "SELECT healthcare_field,
                    study_year,
                    CASE WHEN jsonb_typeof(preferences->'institution') = 'string'
                         THEN NULLIF(BTRIM(preferences->>'institution'), '') END AS institution
             FROM users
             WHERE id = $1",
        )
        .bind(&user_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("Peer profile query failed: {error}")))?;

        let field: Option<String> = profile
            .as_ref()
            .map(|row| row.try_get("healthcare_field"))
            .transpose()
            .map_err(|error| Status::internal(format!("Invalid healthcare field: {error}")))?
            .flatten()
            .map(|value: String| value.trim().to_string())
            .filter(|value| !value.is_empty());
        let year: Option<i32> = profile
            .as_ref()
            .map(|row| row.try_get("study_year"))
            .transpose()
            .map_err(|error| Status::internal(format!("Invalid study year: {error}")))?
            .flatten();
        let institution: Option<String> = profile
            .as_ref()
            .map(|row| row.try_get("institution"))
            .transpose()
            .map_err(|error| Status::internal(format!("Invalid institution: {error}")))?
            .flatten();

        let user_rows = sqlx::query(
            "SELECT course_id, progress_percentage
             FROM course_enrollments
             WHERE user_id = $1",
        )
        .bind(&user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("User enrollment query failed: {error}")))?;
        let user_course_ids = user_rows
            .iter()
            .map(|row| row.try_get::<String, _>("course_id"))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| Status::internal(format!("Invalid user course ID: {error}")))?;
        let user_progress = user_rows
            .iter()
            .map(|row| row.try_get::<Option<f64>, _>("progress_percentage"))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| Status::internal(format!("Invalid user course progress: {error}")))?;
        let user_average =
            rounded_average(user_progress.iter().map(|progress| progress.unwrap_or(0.0)));

        let mut cohort_enrollments = Vec::new();
        let mut cohort_label = "Platform-Wide Medical Learners".to_string();
        let mut cohort_tier = "GLOBAL".to_string();

        if let (Some(field), Some(year)) = (field.as_deref(), year) {
            let rows = sqlx::query(
                "SELECT ce.user_id,
                        ce.progress_percentage,
                        CASE WHEN jsonb_typeof(u.preferences->'institution') = 'string'
                             THEN u.preferences->>'institution' END AS institution
                 FROM course_enrollments ce
                 JOIN users u ON u.id = ce.user_id
                 WHERE LOWER(u.healthcare_field) = LOWER($1)
                   AND u.study_year = $2",
            )
            .bind(field)
            .bind(year)
            .fetch_all(&self.pool)
            .await
            .map_err(|error| {
                Status::internal(format!("Discipline-year cohort query failed: {error}"))
            })?;
            let discipline_year = decode_cohort_rows(rows)?;
            let distinct_users = distinct_cohort_users(&discipline_year);

            if let Some(institution) = institution.as_deref().filter(|_| distinct_users.len() >= 2)
            {
                let institution_key = institution.to_lowercase();
                let institution_rows: Vec<_> = discipline_year
                    .iter()
                    .filter(|row| {
                        row.institution
                            .as_deref()
                            .is_some_and(|value| value.to_lowercase().contains(&institution_key))
                    })
                    .cloned()
                    .collect();
                if distinct_cohort_users(&institution_rows).len() >= 2 {
                    cohort_enrollments = institution_rows;
                    cohort_label = format!(
                        "{} - {} Year {}",
                        institution,
                        capitalize_first(field),
                        year
                    );
                    cohort_tier = "INSTITUTION".to_string();
                }
            }

            if cohort_enrollments.is_empty() && distinct_users.len() >= 2 {
                cohort_enrollments = discipline_year;
                cohort_label = format!("{} Year {} Cohort", capitalize_first(field), year);
                cohort_tier = "DISCIPLINE_YEAR".to_string();
            }
        }

        if cohort_enrollments.is_empty() {
            if let Some(field) = field.as_deref() {
                let rows = sqlx::query(
                    "SELECT ce.user_id,
                            ce.progress_percentage,
                            CASE WHEN jsonb_typeof(u.preferences->'institution') = 'string'
                                 THEN u.preferences->>'institution' END AS institution
                     FROM course_enrollments ce
                     JOIN users u ON u.id = ce.user_id
                     WHERE LOWER(u.healthcare_field) = LOWER($1)",
                )
                .bind(field)
                .fetch_all(&self.pool)
                .await
                .map_err(|error| {
                    Status::internal(format!("Discipline cohort query failed: {error}"))
                })?;
                let discipline = decode_cohort_rows(rows)?;
                if distinct_cohort_users(&discipline).len() >= 2 {
                    cohort_enrollments = discipline;
                    cohort_label = format!("{} Students", capitalize_first(field));
                    cohort_tier = "DISCIPLINE".to_string();
                }
            }
        }

        if cohort_enrollments.is_empty() && !user_course_ids.is_empty() {
            let rows = sqlx::query(
                "SELECT ce.user_id,
                        ce.progress_percentage,
                        CASE WHEN jsonb_typeof(u.preferences->'institution') = 'string'
                             THEN u.preferences->>'institution' END AS institution
                 FROM course_enrollments ce
                 JOIN users u ON u.id = ce.user_id
                 WHERE ce.course_id = ANY($1)",
            )
            .bind(&user_course_ids)
            .fetch_all(&self.pool)
            .await
            .map_err(|error| {
                Status::internal(format!("Course peer cohort query failed: {error}"))
            })?;
            let course_peers = decode_cohort_rows(rows)?;
            if distinct_cohort_users(&course_peers).len() >= 2 {
                cohort_enrollments = course_peers;
                cohort_label = "Classmates in Your Enrolled Courses".to_string();
                cohort_tier = "COURSE".to_string();
            }
        }

        if cohort_enrollments.is_empty() {
            let rows = sqlx::query(
                "SELECT ce.user_id,
                        ce.progress_percentage,
                        CASE WHEN jsonb_typeof(u.preferences->'institution') = 'string'
                             THEN u.preferences->>'institution' END AS institution
                 FROM course_enrollments ce
                 JOIN users u ON u.id = ce.user_id",
            )
            .fetch_all(&self.pool)
            .await
            .map_err(|error| {
                Status::internal(format!("Global peer cohort query failed: {error}"))
            })?;
            cohort_enrollments = decode_cohort_rows(rows)?;
        }

        let distinct_users = distinct_cohort_users(&cohort_enrollments);
        let total_students = distinct_users
            .len()
            .max(if user_progress.is_empty() { 0 } else { 1 });
        let cohort_average = rounded_average(
            cohort_enrollments
                .iter()
                .map(|row| row.progress_percentage.unwrap_or(0.0)),
        );

        let mut user_averages = HashMap::<String, (f64, usize)>::new();
        for enrollment in &cohort_enrollments {
            let current = user_averages
                .entry(enrollment.user_id.clone())
                .or_insert((0.0, 0));
            current.0 += enrollment.progress_percentage.unwrap_or(0.0);
            current.1 += 1;
        }
        if !user_progress.is_empty() && !user_averages.contains_key(&user_id) {
            user_averages.insert(user_id.clone(), (user_average as f64, 1));
        }
        let all_user_averages: Vec<i32> = user_averages
            .values()
            .map(|(sum, count)| rounded_value(sum / *count as f64))
            .collect();
        let top_performer = all_user_averages.iter().copied().max().unwrap_or(0);
        let users_ahead = all_user_averages
            .iter()
            .filter(|average| **average > user_average)
            .count();
        let rank = if user_progress.is_empty() {
            0
        } else {
            users_ahead.saturating_add(1).min(i32::MAX as usize) as i32
        };
        let percentile = if !all_user_averages.is_empty() && !user_progress.is_empty() {
            (((all_user_averages.len() - users_ahead) as f64 / all_user_averages.len() as f64)
                * 100.0)
                .round()
                .clamp(1.0, 100.0) as i32
        } else {
            0
        };

        Ok(Response::new(GetPeerComparisonResponse {
            your_average: user_average,
            cohort_average,
            top_performer,
            rank,
            total_students: total_students.min(i32::MAX as usize) as i32,
            percentile,
            cohort_label,
            cohort_tier,
        }))
    }
}

fn decode_cohort_rows(rows: Vec<PgRow>) -> Result<Vec<CohortEnrollment>, Status> {
    rows.into_iter()
        .map(|row| {
            Ok(CohortEnrollment {
                user_id: row.try_get("user_id").map_err(|error| {
                    Status::internal(format!("Invalid cohort user ID: {error}"))
                })?,
                progress_percentage: row.try_get("progress_percentage").map_err(|error| {
                    Status::internal(format!("Invalid cohort progress: {error}"))
                })?,
                institution: row.try_get("institution").map_err(|error| {
                    Status::internal(format!("Invalid cohort institution: {error}"))
                })?,
            })
        })
        .collect()
}

fn distinct_cohort_users(enrollments: &[CohortEnrollment]) -> HashSet<&str> {
    enrollments
        .iter()
        .map(|enrollment| enrollment.user_id.as_str())
        .collect()
}

fn rounded_average(values: impl Iterator<Item = f64>) -> i32 {
    let (sum, count) = values.fold((0.0, 0usize), |(sum, count), value| {
        (sum + value, count + 1)
    });
    if count == 0 {
        0
    } else {
        rounded_value(sum / count as f64)
    }
}

fn rounded_value(value: f64) -> i32 {
    value.round().clamp(i32::MIN as f64, i32::MAX as f64) as i32
}

fn capitalize_first(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}
