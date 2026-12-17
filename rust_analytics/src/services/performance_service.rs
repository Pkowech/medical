use crate::analytics_proto::{
    AnalyzeQuestionDifficultyRequest, AnalyzeQuestionDifficultyResponse,
    AssessmentCategoryBreakdown, AssessmentDifficultyBreakdown, AssessmentLearningTrend,
    AssessmentPerformanceAnalyticsRequest, AssessmentPerformanceAnalyticsResponse,
    ExamPaperAnalytics, GetExamPaperAnalyticsRequest, GetExamPaperAnalyticsResponse,
    GetTopicQuizProgressRequest, GetTopicQuizProgressResponse, PredictPerformanceRequest,
    PredictPerformanceResponse, SelectPersonalizedUnitQuizQuestionsRequest,
    SelectPersonalizedUnitQuizQuestionsResponse, UpdateBktRequest, UpdateBktResponse,
};
use crate::application::use_cases::performance::{
    PredictPerformanceRequest as AppPredictPerformanceRequest, PredictPerformanceUseCase,
    UpdateBktRequest as AppUpdateBktRequest, UpdateBktUseCase,
};
use crate::infrastructure::database::repositories::PostgresSkillStateRepository;
use sqlx::{Pool, Postgres, Row};
use std::collections::HashMap;
use std::sync::Arc;
use tonic::{Request, Response, Status};

pub struct PerformanceService {
    pool: Pool<Postgres>,
}

impl PerformanceService {
    pub fn new(pool: Pool<Postgres>) -> Self {
        Self { pool }
    }

    fn validate_user_skill(user_id: &str, skill_id: &str) -> Result<(), Status> {
        if user_id.is_empty() {
            return Err(Status::invalid_argument("user_id cannot be empty"));
        }
        if skill_id.is_empty() {
            return Err(Status::invalid_argument("skill_id cannot be empty"));
        }
        Ok(())
    }

    pub async fn get_exam_paper_analytics(
        &self,
        request: Request<GetExamPaperAnalyticsRequest>,
    ) -> Result<Response<GetExamPaperAnalyticsResponse>, Status> {
        let request = request.into_inner();
        if request.user_id.is_empty() {
            return Err(Status::invalid_argument("user_id cannot be empty"));
        }

        let rows = sqlx::query(
            "SELECT ep.id AS paper_id,
                    ep.title,
                    ep.paper_type::text AS paper_type,
                    ep.exam_year,
                    COUNT(qa.id)::bigint AS attempt_count,
                    (ARRAY_AGG(qa.percentage ORDER BY qa.completed_at DESC))[1] AS latest_percentage,
                    MAX(qa.percentage) AS best_percentage,
                    to_char(
                        MAX(qa.completed_at) AT TIME ZONE 'UTC',
                        'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'
                    ) AS latest_attempt_at
             FROM exam_papers ep
             JOIN quizzes q ON q.id = ep.quiz_id
             LEFT JOIN quiz_attempts qa
               ON qa.quiz_id = q.id
              AND qa.user_id = $1
              AND qa.completed_at IS NOT NULL
             WHERE ep.status = 'published'
             GROUP BY ep.id, ep.title, ep.paper_type, ep.exam_year, ep.created_at
             ORDER BY ep.exam_year DESC, ep.created_at DESC",
        )
        .bind(&request.user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| {
            Status::internal(format!("Failed to load examination paper analytics: {error}"))
        })?;

        let papers = rows
            .into_iter()
            .map(|row| {
                Ok(ExamPaperAnalytics {
                    paper_id: row
                        .try_get("paper_id")
                        .map_err(|error| Status::internal(format!("Invalid paper ID: {error}")))?,
                    title: row.try_get("title").map_err(|error| {
                        Status::internal(format!("Invalid paper title: {error}"))
                    })?,
                    paper_type: row.try_get("paper_type").map_err(|error| {
                        Status::internal(format!("Invalid paper type: {error}"))
                    })?,
                    exam_year: row
                        .try_get("exam_year")
                        .map_err(|error| Status::internal(format!("Invalid exam year: {error}")))?,
                    attempt_count: row.try_get("attempt_count").map_err(|error| {
                        Status::internal(format!("Invalid attempt count: {error}"))
                    })?,
                    latest_percentage: row.try_get("latest_percentage").map_err(|error| {
                        Status::internal(format!("Invalid latest percentage: {error}"))
                    })?,
                    best_percentage: row.try_get("best_percentage").map_err(|error| {
                        Status::internal(format!("Invalid best percentage: {error}"))
                    })?,
                    latest_attempt_at: row.try_get("latest_attempt_at").map_err(|error| {
                        Status::internal(format!("Invalid latest attempt timestamp: {error}"))
                    })?,
                })
            })
            .collect::<Result<Vec<_>, Status>>()?;

        Ok(Response::new(GetExamPaperAnalyticsResponse { papers }))
    }

    pub async fn get_topic_quiz_progress(
        &self,
        request: Request<GetTopicQuizProgressRequest>,
    ) -> Result<Response<GetTopicQuizProgressResponse>, Status> {
        let request = request.into_inner();
        if request.user_id.is_empty() || request.topic_id.is_empty() {
            return Err(Status::invalid_argument(
                "user_id and topic_id cannot be empty",
            ));
        }

        let row = sqlx::query(
            "SELECT COUNT(qa.id)::bigint AS total_attempts,
                    COUNT(qa.id) FILTER (WHERE q.show_results)::bigint AS visible_attempts,
                    (ARRAY_AGG(COALESCE(qa.percentage, qa.score)
                        ORDER BY qa.completed_at DESC)
                        FILTER (WHERE q.show_results))[1] AS latest_score,
                    MAX(COALESCE(qa.percentage, qa.score))
                        FILTER (WHERE q.show_results) AS best_score,
                    AVG(COALESCE(qa.percentage, qa.score))
                        FILTER (WHERE q.show_results)::double precision AS average_score,
                    BOOL_OR(qa.is_passed) FILTER (WHERE q.show_results) AS is_passed,
                    to_char(
                        MAX(qa.completed_at) AT TIME ZONE 'UTC',
                        'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'
                    ) AS last_attempted_at
             FROM quiz_attempts qa
             JOIN quizzes q ON q.id = qa.quiz_id
             WHERE qa.user_id = $1
               AND q.topic_id = $2
               AND qa.completed_at IS NOT NULL",
        )
        .bind(&request.user_id)
        .bind(&request.topic_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|error| {
            Status::internal(format!("Failed to aggregate topic quiz progress: {error}"))
        })?;

        let visible_attempts: i64 = row
            .try_get("visible_attempts")
            .map_err(|error| Status::internal(format!("Invalid visible attempt count: {error}")))?;
        Ok(Response::new(GetTopicQuizProgressResponse {
            total_attempts: row
                .try_get("total_attempts")
                .map_err(|error| Status::internal(format!("Invalid attempt count: {error}")))?,
            results_available: visible_attempts > 0,
            latest_score: row
                .try_get("latest_score")
                .map_err(|error| Status::internal(format!("Invalid latest score: {error}")))?,
            best_score: row
                .try_get("best_score")
                .map_err(|error| Status::internal(format!("Invalid best score: {error}")))?,
            average_score: row
                .try_get("average_score")
                .map_err(|error| Status::internal(format!("Invalid average score: {error}")))?,
            is_passed: row
                .try_get("is_passed")
                .map_err(|error| Status::internal(format!("Invalid pass status: {error}")))?,
            last_attempted_at: row
                .try_get("last_attempted_at")
                .map_err(|error| Status::internal(format!("Invalid attempt timestamp: {error}")))?,
        }))
    }

    pub async fn select_personalized_unit_quiz_questions(
        &self,
        request: Request<SelectPersonalizedUnitQuizQuestionsRequest>,
    ) -> Result<Response<SelectPersonalizedUnitQuizQuestionsResponse>, Status> {
        let request = request.into_inner();
        if request.user_id.is_empty() || request.topic_questions.is_empty() {
            return Err(Status::invalid_argument(
                "user_id and topic questions are required",
            ));
        }
        if request
            .topic_questions
            .iter()
            .any(|bucket| bucket.topic_id.is_empty())
        {
            return Err(Status::invalid_argument("topic IDs cannot be empty"));
        }

        let topic_ids = request
            .topic_questions
            .iter()
            .map(|bucket| bucket.topic_id.clone())
            .collect::<Vec<_>>();
        let response_rows = sqlx::query(
            "SELECT ur.question_id, ur.is_correct, q.topic_ids
             FROM user_responses ur
             JOIN quiz_attempts qa ON qa.id = ur.attempt_id
             JOIN questions q ON q.id = ur.question_id
             WHERE ur.user_id = $1
               AND qa.completed_at IS NOT NULL
               AND q.topic_ids && $2::text[]
             ORDER BY ur.created_at DESC
             LIMIT 1000",
        )
        .bind(&request.user_id)
        .bind(&topic_ids)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| {
            Status::internal(format!("Failed to load topic quiz performance: {error}"))
        })?;

        let mut question_performance: HashMap<String, (i64, i64)> = HashMap::new();
        let mut topic_performance: HashMap<String, (i64, i64)> = HashMap::new();
        for row in response_rows {
            let question_id: String = row
                .try_get("question_id")
                .map_err(|error| Status::internal(format!("Invalid question ID: {error}")))?;
            let is_correct: bool = row
                .try_get("is_correct")
                .map_err(|error| Status::internal(format!("Invalid response score: {error}")))?;
            let response_topic_ids: Vec<String> = row
                .try_get("topic_ids")
                .map_err(|error| Status::internal(format!("Invalid question topics: {error}")))?;
            let question = question_performance.entry(question_id).or_default();
            question.1 += 1;
            if is_correct {
                question.0 += 1;
            }
            for topic_id in response_topic_ids {
                if topic_ids.contains(&topic_id) {
                    let topic = topic_performance.entry(topic_id).or_default();
                    topic.1 += 1;
                    if is_correct {
                        topic.0 += 1;
                    }
                }
            }
        }

        let observed_weaknesses = topic_ids
            .iter()
            .filter_map(|topic_id| topic_performance.get(topic_id))
            .map(|(correct, total)| (total - correct + 2) as f64 / (total + 4) as f64)
            .collect::<Vec<_>>();
        let neutral_weight = if observed_weaknesses.is_empty() {
            0.5
        } else {
            observed_weaknesses.iter().sum::<f64>() / observed_weaknesses.len() as f64
        };
        let topic_weights = request
            .topic_questions
            .iter()
            .map(|bucket| {
                let weight = topic_performance
                    .get(&bucket.topic_id)
                    .map(|(correct, total)| (total - correct + 2) as f64 / (total + 4) as f64)
                    .unwrap_or(neutral_weight)
                    .max(0.1);
                (bucket.topic_id.clone(), weight)
            })
            .collect::<HashMap<_, _>>();

        let mut sorted_buckets = request.topic_questions.clone();
        for bucket in &mut sorted_buckets {
            bucket.question_ids.sort_by(|left, right| {
                let accuracy = |question_id: &str| {
                    question_performance
                        .get(question_id)
                        .map(|(correct, total)| *correct as f64 / *total as f64)
                        .unwrap_or(-1.0)
                };
                accuracy(left).total_cmp(&accuracy(right))
            });
        }

        let mut selected_question_ids = Vec::new();
        let mut selected = std::collections::HashSet::new();
        let mut selections_by_topic: HashMap<String, usize> = HashMap::new();
        while selected_question_ids.len() < 10 {
            let next_bucket = sorted_buckets
                .iter()
                .enumerate()
                .filter_map(|(index, bucket)| {
                    let question_id = bucket
                        .question_ids
                        .iter()
                        .find(|question_id| !selected.contains(*question_id))?;
                    let priority = topic_weights
                        .get(&bucket.topic_id)
                        .copied()
                        .unwrap_or(neutral_weight)
                        / (1 + selections_by_topic
                            .get(&bucket.topic_id)
                            .copied()
                            .unwrap_or(0)) as f64;
                    Some((index, bucket, question_id, priority))
                })
                .max_by(|left, right| {
                    left.3
                        .total_cmp(&right.3)
                        .then_with(|| right.0.cmp(&left.0))
                });
            let Some((_, bucket, question_id, _)) = next_bucket else {
                break;
            };
            let question_id = question_id.clone();
            selected.insert(question_id.clone());
            selected_question_ids.push(question_id);
            *selections_by_topic
                .entry(bucket.topic_id.clone())
                .or_default() += 1;
        }

        for question_id in request.unit_question_ids {
            if selected_question_ids.len() >= 10 {
                break;
            }
            if selected.insert(question_id.clone()) {
                selected_question_ids.push(question_id);
            }
        }

        let weakest_topic = request
            .topic_questions
            .iter()
            .enumerate()
            .max_by(|(left_index, left), (right_index, right)| {
                topic_weights
                    .get(&left.topic_id)
                    .unwrap_or(&neutral_weight)
                    .total_cmp(
                        topic_weights
                            .get(&right.topic_id)
                            .unwrap_or(&neutral_weight),
                    )
                    .then_with(|| right_index.cmp(left_index))
            })
            .map(|(_, topic)| topic)
            .ok_or_else(|| Status::invalid_argument("topic questions are required"))?;
        let weakest_weight = topic_weights
            .get(&weakest_topic.topic_id)
            .copied()
            .unwrap_or(neutral_weight);
        let weakest_accuracy = 1.0 - weakest_weight;
        let risk_level = if weakest_accuracy < 0.5 {
            "HIGH"
        } else if weakest_accuracy < 0.7 {
            "MEDIUM"
        } else {
            "LOW"
        };

        Ok(Response::new(SelectPersonalizedUnitQuizQuestionsResponse {
            question_ids: selected_question_ids,
            weakest_topic_id: weakest_topic.topic_id.clone(),
            risk_level: risk_level.to_string(),
        }))
    }

    pub async fn get_assessment_performance_analytics(
        &self,
        request: Request<AssessmentPerformanceAnalyticsRequest>,
    ) -> Result<Response<AssessmentPerformanceAnalyticsResponse>, Status> {
        let request = request.into_inner();
        if request.user_id.is_empty() {
            return Err(Status::invalid_argument("user_id cannot be empty"));
        }

        let quiz_id = if request.quiz_id.is_empty() {
            None
        } else {
            Some(request.quiz_id.as_str())
        };
        let aggregate = sqlx::query(
            "SELECT COUNT(*)::bigint AS total_attempts,
                    COALESCE(AVG(COALESCE(percentage, score)), 0)::double precision AS average_score,
                    COALESCE(SUM(total_questions), 0)::bigint AS questions_attempted,
                    COALESCE(SUM(correct_answers), 0)::bigint AS correct_answers,
                    COALESCE(SUM(time_taken), 0)::bigint AS time_taken
             FROM quiz_attempts
             WHERE user_id = $1
               AND completed_at IS NOT NULL
               AND ($2::text IS NULL OR quiz_id = $2)",
        )
        .bind(&request.user_id)
        .bind(quiz_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|error| {
            Status::internal(format!("Failed to aggregate assessment performance: {error}"))
        })?;

        let total_attempts: i64 = aggregate
            .try_get("total_attempts")
            .map_err(|error| Status::internal(format!("Invalid attempt count: {error}")))?;
        let average_score: f64 = aggregate
            .try_get("average_score")
            .map_err(|error| Status::internal(format!("Invalid average score: {error}")))?;
        let questions_attempted: i64 = aggregate
            .try_get("questions_attempted")
            .map_err(|error| Status::internal(format!("Invalid question count: {error}")))?;
        let correct_answers: i64 = aggregate
            .try_get("correct_answers")
            .map_err(|error| Status::internal(format!("Invalid correct answer count: {error}")))?;
        let time_taken: i64 = aggregate
            .try_get("time_taken")
            .map_err(|error| Status::internal(format!("Invalid time taken: {error}")))?;

        let attempts_filter =
            "user_id = $1 AND completed_at IS NOT NULL AND ($2::text IS NULL OR quiz_id = $2)";
        let recent_scores: Vec<f64> = sqlx::query_scalar(&format!(
            "SELECT COALESCE(percentage, score)::double precision
             FROM quiz_attempts WHERE {attempts_filter}
             ORDER BY started_at DESC LIMIT 5"
        ))
        .bind(&request.user_id)
        .bind(quiz_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("Failed to load recent scores: {error}")))?;

        let trend_rows = sqlx::query(&format!(
            "SELECT to_char(started_at, 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS date,
                    COALESCE(percentage, score)::double precision AS score
             FROM quiz_attempts WHERE {attempts_filter}
             ORDER BY started_at DESC"
        ))
        .bind(&request.user_id)
        .bind(quiz_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("Failed to load learning trends: {error}")))?;
        let mut learning_trends = Vec::with_capacity(trend_rows.len());
        let mut progress_trend = HashMap::new();
        for row in trend_rows {
            let date: String = row
                .try_get("date")
                .map_err(|error| Status::internal(format!("Invalid trend date: {error}")))?;
            let score: f64 = row
                .try_get("score")
                .map_err(|error| Status::internal(format!("Invalid trend score: {error}")))?;
            progress_trend.entry(date.clone()).or_insert(score);
            learning_trends.push(AssessmentLearningTrend { date, score });
        }

        let category_rows = sqlx::query(
            "SELECT q.category::text AS category,
                    COUNT(*)::bigint AS total,
                    COUNT(*) FILTER (WHERE ur.is_correct)::bigint AS correct,
                    AVG(COALESCE(ur.response_time, 0))::double precision AS average_time
             FROM user_responses ur
             JOIN quiz_attempts qa ON qa.id = ur.attempt_id
             JOIN questions q ON q.id = ur.question_id
             WHERE qa.user_id = $1
               AND ur.user_id = $1
               AND qa.completed_at IS NOT NULL
               AND ($2::text IS NULL OR qa.quiz_id = $2)
             GROUP BY q.category
             ORDER BY q.category::text",
        )
        .bind(&request.user_id)
        .bind(quiz_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| {
            Status::internal(format!("Failed to aggregate category performance: {error}"))
        })?;
        let mut category_breakdown = Vec::with_capacity(category_rows.len());
        let mut strengths = Vec::new();
        let mut weaknesses = Vec::new();
        for row in category_rows {
            let raw_category: String = row
                .try_get("category")
                .map_err(|error| Status::internal(format!("Invalid category: {error}")))?;
            let total: i64 = row
                .try_get("total")
                .map_err(|error| Status::internal(format!("Invalid category count: {error}")))?;
            let correct: i64 = row
                .try_get("correct")
                .map_err(|error| Status::internal(format!("Invalid category score: {error}")))?;
            let average_time: f64 = row
                .try_get("average_time")
                .map_err(|error| Status::internal(format!("Invalid category time: {error}")))?;
            let category = raw_category
                .split('_')
                .map(|part| {
                    let mut chars = part.chars();
                    match chars.next() {
                        Some(first) => first.to_uppercase().chain(chars).collect::<String>(),
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ");
            let score = if total > 0 {
                correct as f64 / total as f64 * 100.0
            } else {
                0.0
            };
            let is_strength = score >= 80.0;
            let is_weakness = score < 60.0;
            if is_strength {
                strengths.push(category.clone());
            }
            if is_weakness {
                weaknesses.push(category.clone());
            }
            category_breakdown.push(AssessmentCategoryBreakdown {
                category,
                score,
                questions_answered: i32::try_from(total).map_err(|error| {
                    Status::internal(format!("Category question count overflow: {error}"))
                })?,
                average_time,
                is_strength,
                is_weakness,
                correct: i32::try_from(correct).map_err(|error| {
                    Status::internal(format!("Category correct count overflow: {error}"))
                })?,
                total: i32::try_from(total).map_err(|error| {
                    Status::internal(format!("Category total count overflow: {error}"))
                })?,
            });
        }

        let difficulty_rows = sqlx::query(
            "SELECT q.difficulty::text AS difficulty,
                    COUNT(*) FILTER (WHERE ur.is_correct)::bigint AS correct_answers
             FROM user_responses ur
             JOIN quiz_attempts qa ON qa.id = ur.attempt_id
             JOIN questions q ON q.id = ur.question_id
             WHERE qa.user_id = $1
               AND ur.user_id = $1
               AND qa.completed_at IS NOT NULL
               AND ($2::text IS NULL OR qa.quiz_id = $2)
             GROUP BY q.difficulty
             ORDER BY q.difficulty::text",
        )
        .bind(&request.user_id)
        .bind(quiz_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| {
            Status::internal(format!(
                "Failed to aggregate difficulty performance: {error}"
            ))
        })?;
        let mut difficulty_breakdown = Vec::with_capacity(difficulty_rows.len());
        for row in difficulty_rows {
            let difficulty: String = row
                .try_get("difficulty")
                .map_err(|error| Status::internal(format!("Invalid difficulty: {error}")))?;
            let correct: i64 = row.try_get("correct_answers").map_err(|error| {
                Status::internal(format!("Invalid difficulty answer count: {error}"))
            })?;
            let correct = i32::try_from(correct).map_err(|error| {
                Status::internal(format!("Difficulty answer count overflow: {error}"))
            })?;
            difficulty_breakdown.push(AssessmentDifficultyBreakdown {
                difficulty,
                correct_answers: correct,
            });
        }

        let total_attempts = i32::try_from(total_attempts)
            .map_err(|error| Status::internal(format!("Attempt count overflow: {error}")))?;
        let questions_attempted = i32::try_from(questions_attempted)
            .map_err(|error| Status::internal(format!("Question count overflow: {error}")))?;
        let correct_answers = i32::try_from(correct_answers)
            .map_err(|error| Status::internal(format!("Correct answer count overflow: {error}")))?;
        let time_spent_minutes = time_taken / 60 + i64::from(time_taken % 60 >= 30);
        let time_spent = i32::try_from(time_spent_minutes)
            .map_err(|error| Status::internal(format!("Time spent overflow: {error}")))?;
        let time_per_question = if questions_attempted > 0 {
            (time_taken as f64 / questions_attempted as f64 * 100.0).round() / 100.0
        } else {
            0.0
        };

        Ok(Response::new(AssessmentPerformanceAnalyticsResponse {
            user_id: request.user_id,
            quiz_id: quiz_id.unwrap_or_default().to_string(),
            overall_score: average_score,
            average_score,
            recent_scores,
            questions_attempted,
            correct_answers,
            time_taken,
            time_spent,
            time_per_question,
            total_attempts,
            category_breakdown,
            learning_trends,
            strengths,
            weaknesses,
            difficulty_breakdown,
            progress_trend,
            average_time_per_question: time_per_question,
        }))
    }

    pub async fn analyze_question_difficulty(
        &self,
        request: Request<AnalyzeQuestionDifficultyRequest>,
    ) -> Result<Response<AnalyzeQuestionDifficultyResponse>, Status> {
        let request = request.into_inner();
        if request.user_id.is_empty() {
            return Err(Status::invalid_argument("user_id cannot be empty"));
        }
        if request.question_id.is_empty() {
            return Err(Status::invalid_argument("question_id cannot be empty"));
        }

        let question = sqlx::query(
            "SELECT difficulty::text AS difficulty, difficulty_index \
             FROM questions WHERE id = $1 AND is_active = TRUE",
        )
        .bind(&request.question_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("Failed to load question: {error}")))?
        .ok_or_else(|| Status::not_found("Question was not found or is inactive"))?;

        let difficulty: String = question
            .try_get("difficulty")
            .map_err(|error| Status::internal(format!("Invalid question difficulty: {error}")))?;
        let difficulty_index: Option<f64> = question
            .try_get("difficulty_index")
            .map_err(|error| Status::internal(format!("Invalid difficulty index: {error}")))?;
        let base_difficulty = match difficulty_index.filter(|value| value.is_finite()) {
            Some(value) => value.clamp(0.0, 1.0),
            None => match difficulty.as_str() {
                "easy" => 0.3,
                "medium" => 0.5,
                "hard" => 0.7,
                _ => {
                    return Err(Status::internal(format!(
                        "Unsupported question difficulty: {difficulty}"
                    )));
                }
            },
        };

        let history = sqlx::query(
            r#"
            SELECT COUNT(*) AS sample_size,
                   AVG(answered_response.is_correct::int)::float8 AS accuracy
            FROM user_responses answered_response
            JOIN questions answered_question
              ON answered_question.id = answered_response.question_id
            JOIN questions target_question
              ON target_question.id = $2
            WHERE answered_response.user_id = $1
              AND answered_response.question_id <> $2
              AND (
                  target_question.topic_ids && answered_question.topic_ids
                  OR (
                      cardinality(target_question.topic_ids) = 0
                      AND target_question.category = answered_question.category
                  )
              )
            "#,
        )
        .bind(&request.user_id)
        .bind(&request.question_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|error| Status::internal(format!("Failed to load learner history: {error}")))?;

        let sample_size: i64 = history
            .try_get("sample_size")
            .map_err(|error| Status::internal(format!("Invalid history sample size: {error}")))?;
        let accuracy: Option<f64> = history
            .try_get("accuracy")
            .map_err(|error| Status::internal(format!("Invalid learner accuracy: {error}")))?;
        let difficulty_score = match accuracy.filter(|_| sample_size > 0) {
            Some(value) if value.is_finite() => {
                (base_difficulty * 0.6 + (1.0 - value.clamp(0.0, 1.0)) * 0.4).clamp(0.0, 1.0)
            }
            _ => base_difficulty,
        };
        let accuracy =
            if sample_size > 0 {
                Some(accuracy.ok_or_else(|| {
                    Status::internal("Question history has samples but no accuracy")
                })?)
            } else {
                None
            };
        let suggestion = if sample_size < 3 {
            format!(
                "Limited topic history ({sample_size} prior responses); estimate is primarily based on the question's tagged difficulty."
            )
        } else if accuracy.is_some_and(|value| value < 0.4) {
            "Learner history suggests this topic is currently challenging.".to_string()
        } else if accuracy.is_some_and(|value| value >= 0.8) {
            "Learner history suggests this topic is currently manageable.".to_string()
        } else {
            "Learner history suggests a moderate challenge for this topic.".to_string()
        };
        let sample_size = i32::try_from(sample_size)
            .map_err(|error| Status::internal(format!("History sample size overflow: {error}")))?;

        Ok(Response::new(AnalyzeQuestionDifficultyResponse {
            difficulty_score,
            suggestion,
            sample_size,
        }))
    }

    pub async fn predict_performance(
        &self,
        request: Request<PredictPerformanceRequest>,
    ) -> Result<Response<PredictPerformanceResponse>, Status> {
        let req = request.into_inner();
        let user_id = req.user_id;
        let skill_id = req.skill_id;

        Self::validate_user_skill(&user_id, &skill_id)?;

        let repo = PostgresSkillStateRepository::new(Arc::new(self.pool.clone()));
        let quiz_repo = crate::infrastructure::database::repositories::quiz_repository::PostgresQuizRepository::new(Arc::new(self.pool.clone()));
        let use_case = PredictPerformanceUseCase::new(repo, quiz_repo);

        let app_req = AppPredictPerformanceRequest {
            user_id: user_id.clone(),
            skill_id: skill_id.clone(),
        };
        let result = use_case
            .execute(app_req)
            .await
            .map_err(|e| Status::internal(format!("Prediction failed: {}", e)))?;

        let mut score = result.score;
        let mut feature_values = Vec::new();
        let mut feature_schema_version = String::new();
        if let Some((linfa_score, weight, values)) = self.linfa_prediction_for_user(&user_id).await
        {
            score = (score * (1.0 - weight) + linfa_score * weight).clamp(0.0, 1.0);
            feature_values = values;
            feature_schema_version = crate::modules::analytics::performance::prediction::PERFORMANCE_FEATURE_SCHEMA_VERSION.to_string();
            if weight > 0.0 {
                crate::observability::metrics::inc_linfa_prediction_blended();
            }
        }

        Ok(Response::new(PredictPerformanceResponse {
            score,
            feature_values,
            feature_schema_version,
        }))
    }

    /// Use a pre-trained, offline Linfa artifact when one is explicitly
    /// configured. The established BKT/history estimate remains available if
    /// no artifact is deployed or the optional model cannot be used.
    async fn linfa_prediction_for_user(&self, user_id: &str) -> Option<(f32, f32, Vec<f64>)> {
        let settings = match crate::config::LinfaSettings::from_env() {
            Ok(settings) => settings,
            Err(error) => {
                tracing::error!(%error, "Invalid Linfa configuration; using BKT/history prediction");
                crate::observability::metrics::inc_linfa_failure();
                crate::observability::metrics::inc_linfa_fallback();
                return None;
            }
        };
        if !settings.enabled {
            crate::observability::metrics::inc_linfa_fallback();
            return None;
        }
        let path = crate::config::model_paths::linfa_model_path();
        let Some(path) = path.to_str() else {
            crate::observability::metrics::inc_linfa_failure();
            crate::observability::metrics::inc_linfa_fallback();
            return None;
        };
        if !crate::modules::analytics::performance::prediction::performance_model_source_exists(
            std::path::Path::new(path),
        ) {
            crate::observability::metrics::inc_linfa_fallback();
            return None;
        }

        let model = match crate::modules::analytics::performance::prediction::load_verified_performance_model(path) {
            Ok(model) => model,
            Err(error) => {
                tracing::warn!(%error, "Linfa model unavailable; using BKT/history prediction");
                crate::observability::metrics::inc_linfa_failure();
                crate::observability::metrics::inc_linfa_fallback();
                return None;
            }
        };
        let features =
            match crate::modules::analytics::core::feature_extraction::extract_user_features(
                user_id.to_string(),
                &self.pool,
            )
            .await
            {
                Ok(features) => features,
                Err(error) => {
                    tracing::warn!(%error, "Linfa features unavailable; using BKT/history prediction");
                    crate::observability::metrics::inc_linfa_failure();
                    crate::observability::metrics::inc_linfa_fallback();
                    return None;
                }
            };
        let values = if model.model_version
            == crate::modules::analytics::performance::prediction::PERFORMANCE_MODEL_VERSION
        {
            features.linfa_model_features()
        } else {
            // Burn and legacy Linfa artifacts retain their original feature
            // semantics, including the historical all-time quiz field.
            features.model_features()
        };
        if let Err(error) =
            crate::modules::analytics::core::feature_extraction::validate_model_features(&values)
        {
            tracing::warn!(%error, "Linfa features violated the training schema; using BKT/history prediction");
            crate::observability::metrics::inc_linfa_failure();
            crate::observability::metrics::inc_linfa_fallback();
            return None;
        }
        let input = match ndarray::Array2::from_shape_vec((1, values.len()), values.to_vec()) {
            Ok(input) => input,
            Err(error) => {
                tracing::warn!(%error, "Could not shape Linfa features");
                crate::observability::metrics::inc_linfa_failure();
                crate::observability::metrics::inc_linfa_fallback();
                return None;
            }
        };
        let predicted =
            match crate::modules::analytics::performance::prediction::predict_with_performance_model(
                &model, &input,
            ) {
                Ok(predicted) => predicted,
                Err(error) => {
                    tracing::warn!(%error, "Linfa prediction failed; using BKT/history prediction");
                    crate::observability::metrics::inc_linfa_failure();
                    crate::observability::metrics::inc_linfa_fallback();
                    return None;
                }
            };
        let Some(score) = predicted.first().copied().filter(|score| score.is_finite()) else {
            crate::observability::metrics::inc_linfa_failure();
            crate::observability::metrics::inc_linfa_fallback();
            return None;
        };
        Some((
            score.clamp(0.0, 1.0) as f32,
            settings.weight,
            values.to_vec(),
        ))
    }

    pub async fn update_bkt(
        &self,
        request: Request<UpdateBktRequest>,
    ) -> Result<Response<UpdateBktResponse>, Status> {
        let req = request.into_inner();
        let user_id = req.user_id;
        let skill_id = req.skill_id;
        let is_correct = req.is_correct;
        let event_id = if req.event_id.is_empty() {
            None
        } else {
            Some(req.event_id)
        };

        Self::validate_user_skill(&user_id, &skill_id)?;

        let repo = PostgresSkillStateRepository::new(Arc::new(self.pool.clone()));
        let use_case = UpdateBktUseCase::new(repo);

        let app_req = AppUpdateBktRequest {
            user_id: user_id.clone(),
            skill_id: skill_id.clone(),
            is_correct,
            event_id,
        };
        let result = use_case
            .execute(app_req)
            .await
            .map_err(|e| Status::internal(format!("BKT update failed: {}", e)))?;

        Ok(Response::new(UpdateBktResponse {
            user_id: result.user_id,
            skill_id: result.skill_id,
            p_known: result.p_known,
        }))
    }

    pub async fn predict_burn_model(
        &self,
        request: Request<crate::analytics_proto::PredictBurnRequest>,
    ) -> Result<Response<crate::analytics_proto::PredictBurnResponse>, Status> {
        let result = self.predict_burn_model_inner(request).await;
        if result.is_ok() {
            crate::observability::metrics::inc_burn_prediction();
        } else {
            crate::observability::metrics::inc_burn_failure();
        }
        result
    }

    async fn predict_burn_model_inner(
        &self,
        request: Request<crate::analytics_proto::PredictBurnRequest>,
    ) -> Result<Response<crate::analytics_proto::PredictBurnResponse>, Status> {
        let r = request.into_inner();

        let user_id = uuid::Uuid::parse_str(&r.user_id)
            .map_err(|_| Status::invalid_argument("user_id must be a UUID"))?;
        let registered_model_path = sqlx::query_scalar::<_, String>(
            r#"SELECT path FROM ml_models WHERE id = $1 AND is_active = TRUE AND "type" = $2"#,
        )
        .bind(user_id.to_string())
        .bind("logistic_regression")
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| error.to_string());
        let registry_unavailable = registered_model_path.is_err();
        if let Err(error) = &registered_model_path {
            tracing::warn!(%error, "Burn registry lookup failed; checking model volume manifest");
        }
        let model_path = match crate::config::model_paths::resolve_burn_model_path(
            &user_id.to_string(),
            registered_model_path,
        ) {
            Ok(path) => path.to_string_lossy().into_owned(),
            Err(error) => {
                tracing::error!(%error, "Could not resolve active Burn model artifact");
                if registry_unavailable {
                    return Err(Status::internal(
                        "The model registry and persistent model volume are unavailable",
                    ));
                }
                return Err(Status::failed_precondition(
                    "No active trained model is registered or deployed on the model volume",
                ));
            }
        };
        let features_f32: Vec<f32> = if r.features.is_empty() {
            let features =
                crate::modules::analytics::core::feature_extraction::extract_user_features(
                    user_id.to_string(),
                    &self.pool,
                )
                .await
                .map_err(|error| {
                    Status::internal(format!("Failed to extract model features: {error}"))
                })?;
            features
                .model_features()
                .into_iter()
                .map(|value| value as f32)
                .collect()
        } else {
            r.features.iter().map(|value| *value as f32).collect()
        };
        if features_f32.iter().any(|value| !value.is_finite()) {
            return Err(Status::invalid_argument(
                "Model features must be finite and representable as f32",
            ));
        }
        let model_features = features_f32
            .iter()
            .map(|value| f64::from(*value))
            .collect::<Vec<_>>();
        crate::modules::analytics::core::feature_extraction::validate_model_features(
            &model_features,
        )
        .map_err(Status::invalid_argument)?;
        let (score, version) =
            crate::domain::services::burn_model_service::predict_with_saved_model(
                &r.user_id,
                features_f32,
                &model_path,
            )
            .map_err(Status::failed_precondition)?;
        Ok(Response::new(crate::analytics_proto::PredictBurnResponse {
            retention_score: score as f64,
            model_version: version,
        }))
    }

    pub async fn update_bkt_skill_metrics(
        &self,
        _request: Request<()>,
    ) -> Result<Response<crate::analytics_proto::UpdateBktSkillMetricsResponse>, Status> {
        match crate::modules::analytics::core::batch_processing::update_bkt_skill_avg_metrics(
            &self.pool,
        )
        .await
        {
            Ok(_) => Ok(Response::new(
                crate::analytics_proto::UpdateBktSkillMetricsResponse {
                    success: true,
                    message: "BKT skill metrics updated successfully".to_string(),
                },
            )),
            Err(e) => Err(Status::internal(format!(
                "Failed to update BKT metrics: {}",
                e
            ))),
        }
    }

    pub async fn predict_bkt(
        &self,
        request: Request<crate::analytics_proto::PredictBktRequest>,
    ) -> Result<Response<crate::analytics_proto::PredictBktResponse>, Status> {
        let r = request.into_inner();

        match crate::domain::services::bkt_service::predict_bkt(
            &r.user_id,
            &r.skill_id,
            &r.feature_vector,
            &self.pool,
        )
        .await
        {
            Ok((p_known, p_next)) => {
                Ok(Response::new(crate::analytics_proto::PredictBktResponse {
                    p_known,
                    p_next_correct: p_next,
                }))
            }
            Err(e) => Err(Status::internal(format!("predict bkt failed: {}", e))),
        }
    }
}
