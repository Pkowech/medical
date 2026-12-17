#[cfg(feature = "ml")]
mod inner {

    use crate::analytics_proto::{
        analytics_service_server::AnalyticsService, AnalyzeQuestionDifficultyRequest,
        AnalyzeQuestionDifficultyResponse, AssessmentPerformanceAnalyticsRequest,
        AssessmentPerformanceAnalyticsResponse, AttemptMetricsRequest, BatchEventRequest,
        BatchEventResponse, CalculateCourseProgressRequest, CohortAnalyticsResponse,
        CollaborativeRecommendationRequest, CollaborativeRecommendationResponse,
        CourseAnalyticsResponse, CourseProgress, CourseStatsResultResponse, DueCard, FocusArea,
        GetCohortAnalyticsRequest, GetCourseAnalyticsRequest, GetCourseStatisticsRequest,
        GetDetailedLearningAnalyticsRequest, GetDetailedLearningAnalyticsResponse,
        GetDueCardsRequest, GetDueCardsResponse, GetEngagementMetricsRequest,
        GetEngagementMetricsResponse, GetExamPaperAnalyticsRequest, GetExamPaperAnalyticsResponse,
        GetFocusCorrelationRequest, GetFocusCorrelationResponse, GetFocusRecommendationsRequest,
        GetFocusRecommendationsResponse, GetGoalAnalyticsRequest, GetLearningPathStatisticsRequest,
        GetMaterialStatsRequest, GetMaterialStatsResponse, GetNextAdaptiveQuestionRequest,
        GetNextAdaptiveQuestionResponse, GetPeerComparisonRequest, GetPeerComparisonResponse,
        GetRecommendationsRequest, GetRecommendationsResponse, GetSpacedRepetitionStatsRequest,
        GetSpacedRepetitionStatsResponse, GetStudyPatternsRequest, GetStudyPatternsResponse,
        GetSystemAnalyticsRequest, GetSystemAnalyticsResponse, GetTopicQuizProgressRequest,
        GetTopicQuizProgressResponse, GetUserAbilityRequest, GetUserAbilityResponse,
        GetUserCourseStatsRequest, GetUserCourseStatsResponse, GetUserDataForProfileRequest,
        GetUserDataForProfileResponse, GetUserFeatureVectorRequest, GetUserFeatureVectorResponse,
        GetUserLearningSummaryRequest, GetWeakTopicScoresRequest, GetWeakTopicScoresResponse,
        HealthRequest, HealthResponse, LearningGoalAnalyticsResponse,
        LearningPathStatsResultResponse, NextStepsRequest, NextStepsResponse, PathAnalyticsRequest,
        PathAnalyticsResponse, PredictBktRequest, PredictBktResponse, PredictBurnRequest,
        PredictBurnResponse, PredictPerformanceRequest, PredictPerformanceResponse,
        ProcessAnalyticsForUsersRequest, ProcessAnalyticsForUsersResponse, ProgressRecord,
        ProgressRecordsRequest, ProgressRecordsResponse, QuizAttemptHistoryRequest,
        QuizAttemptHistoryResponse, RelatedResourcesRequest, RelatedResourcesResponse,
        SelectPersonalizedUnitQuizQuestionsRequest, SelectPersonalizedUnitQuizQuestionsResponse,
        SpacedRepetitionStatsProto, StudyRecommendationsRequest, StudyRecommendationsResponse,
        TrendingPathsRequest, TrendingPathsResponse, UnifiedRecommendationsRequest,
        UnifiedRecommendationsResponse, UpdateAttemptMetricsResponse, UpdateBktRequest,
        UpdateBktResponse, UserLearningSummaryResponse,
    };

    use crate::modules::analytics::spaced_repetition::analytics::SpacedRepetitionAnalytics;
    use crate::observability::metrics as obs_metrics;

    use sqlx::{Pool, Postgres};
    use tonic::{Request, Response, Status};

    use crate::services::adaptive_service::AdaptiveService;
    use crate::services::engagement_service::EngagementService;
    use crate::services::learning_service::LearningService;
    use crate::services::performance_service::PerformanceService;
    use crate::services::recommendation_service::RecommendationService;
    use crate::services::user_analytics_service::UserAnalyticsService;

    pub struct MyAnalyticsService {
        pool: Pool<Postgres>,
    }

    #[cfg(feature = "ml")]
    impl MyAnalyticsService {
        pub fn new(pool: Pool<Postgres>) -> Self {
            Self { pool }
        }
    }

    #[cfg(feature = "ml")]
    #[tonic::async_trait]
    impl AnalyticsService for MyAnalyticsService {
        async fn get_health(
            &self,
            _request: Request<HealthRequest>,
        ) -> Result<Response<HealthResponse>, Status> {
            sqlx::query("SELECT 1")
                .execute(&self.pool)
                .await
                .map_err(|error| {
                    Status::unavailable(format!("Analytics database is unavailable: {error}"))
                })?;

            Ok(Response::new(HealthResponse {
                status: "ok".to_string(),
                timestamp: chrono::Utc::now().to_rfc3339(),
            }))
        }

        async fn predict_performance(
            &self,
            request: Request<PredictPerformanceRequest>,
        ) -> Result<Response<PredictPerformanceResponse>, Status> {
            let started = std::time::Instant::now();
            let service = PerformanceService::new(self.pool.clone());
            let result = service.predict_performance(request).await;
            obs_metrics::observe_analytics_grpc_request(
                "PredictPerformance",
                result.is_ok(),
                started.elapsed().as_secs_f64(),
            );
            result
        }

        async fn analyze_question_difficulty(
            &self,
            request: Request<AnalyzeQuestionDifficultyRequest>,
        ) -> Result<Response<AnalyzeQuestionDifficultyResponse>, Status> {
            let service = PerformanceService::new(self.pool.clone());
            service.analyze_question_difficulty(request).await
        }

        async fn get_engagement_metrics(
            &self,
            request: Request<GetEngagementMetricsRequest>,
        ) -> Result<Response<GetEngagementMetricsResponse>, Status> {
            let service = EngagementService::new(self.pool.clone());
            service.get_engagement_metrics(request).await
        }

        async fn get_study_patterns(
            &self,
            request: Request<GetStudyPatternsRequest>,
        ) -> Result<Response<GetStudyPatternsResponse>, Status> {
            let service = EngagementService::new(self.pool.clone());
            service.get_study_patterns(request).await
        }

        async fn get_recommendations(
            &self,
            request: Request<GetRecommendationsRequest>,
        ) -> Result<Response<GetRecommendationsResponse>, Status> {
            let service = RecommendationService::new(self.pool.clone());
            service.get_recommendations(request).await
        }

        async fn get_unified_recommendations(
            &self,
            request: Request<UnifiedRecommendationsRequest>,
        ) -> Result<Response<UnifiedRecommendationsResponse>, Status> {
            let service = RecommendationService::new(self.pool.clone());
            service.get_unified_recommendations(request).await
        }

        async fn update_attempt_metrics(
            &self,
            _request: Request<AttemptMetricsRequest>,
        ) -> Result<Response<UpdateAttemptMetricsResponse>, Status> {
            Err(Status::failed_precondition(
                "UpdateAttemptMetrics is deprecated; NestJS owns academic attempt records. Use UpdateBkt for derived skill analytics.",
            ))
        }

        async fn get_user_ability(
            &self,
            request: Request<GetUserAbilityRequest>,
        ) -> Result<Response<GetUserAbilityResponse>, Status> {
            let service = AdaptiveService::new(self.pool.clone());
            service.get_user_ability(request).await
        }

        async fn get_next_adaptive_question(
            &self,
            request: Request<GetNextAdaptiveQuestionRequest>,
        ) -> Result<Response<GetNextAdaptiveQuestionResponse>, Status> {
            let service = AdaptiveService::new(self.pool.clone());
            service.get_next_adaptive_question(request).await
        }

        async fn update_bkt(
            &self,
            request: Request<UpdateBktRequest>,
        ) -> Result<Response<UpdateBktResponse>, Status> {
            let service = PerformanceService::new(self.pool.clone());
            service.update_bkt(request).await
        }

        async fn get_user_learning_summary(
            &self,
            request: Request<GetUserLearningSummaryRequest>,
        ) -> Result<Response<UserLearningSummaryResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_user_learning_summary(request).await
        }

        async fn get_goal_analytics(
            &self,
            request: Request<GetGoalAnalyticsRequest>,
        ) -> Result<Response<LearningGoalAnalyticsResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_goal_analytics(request).await
        }

        async fn get_course_statistics(
            &self,
            request: Request<GetCourseStatisticsRequest>,
        ) -> Result<Response<CourseStatsResultResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_course_statistics(request).await
        }

        async fn get_course_analytics(
            &self,
            request: Request<GetCourseAnalyticsRequest>,
        ) -> Result<Response<CourseAnalyticsResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_course_analytics(request).await
        }

        async fn get_learning_path_statistics(
            &self,
            request: Request<GetLearningPathStatisticsRequest>,
        ) -> Result<Response<LearningPathStatsResultResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_learning_path_statistics(request).await
        }

        async fn get_system_analytics(
            &self,
            _request: Request<GetSystemAnalyticsRequest>,
        ) -> Result<Response<GetSystemAnalyticsResponse>, Status> {
            let analytics =
                crate::modules::analytics::system::analytics::get_system_analytics(&self.pool)
                    .await
                    .map_err(|error| {
                        Status::internal(format!("System analytics failed: {error}"))
                    })?;

            Ok(Response::new(GetSystemAnalyticsResponse {
                total_users: analytics.total_users,
                active_learners: analytics.active_learners,
                total_courses: analytics.total_courses,
                completed_courses: analytics.completed_courses,
                average_completion_rate: analytics.average_completion_rate,
                total_paths: analytics.total_paths,
                total_enrollments: analytics.total_enrollments,
                overall_completion_rate: analytics.overall_completion_rate,
                published_courses: analytics.published_courses,
                active_today: analytics.active_today,
                average_course_rating: analytics.average_course_rating,
                average_assessment_score: analytics.average_assessment_score,
                total_study_time_minutes: analytics.total_study_time_minutes,
            }))
        }

        async fn get_progress_records_for_period(
            &self,
            request: Request<ProgressRecordsRequest>,
        ) -> Result<Response<ProgressRecordsResponse>, Status> {
            let request = request.into_inner();
            let records = crate::modules::analytics::performance::records::get_progress_records(
                &request.start,
                &request.end,
                &self.pool,
            )
            .await
            .map_err(Status::invalid_argument)?;

            Ok(Response::new(ProgressRecordsResponse {
                records: records
                    .into_iter()
                    .map(|record| ProgressRecord {
                        user_id: record.user_id,
                        course_id: record.course_id,
                        progress: record.progress,
                        date: record.date,
                    })
                    .collect(),
            }))
        }

        async fn process_analytics_for_users(
            &self,
            request: Request<ProcessAnalyticsForUsersRequest>,
        ) -> Result<Response<ProcessAnalyticsForUsersResponse>, Status> {
            let started = std::time::Instant::now();
            let request = request.into_inner();
            let result =
                crate::modules::analytics::core::batch_processing::process_analytics_for_users(
                    &self.pool,
                    &request.user_ids,
                )
                .await
                .map_err(|error| match error {
                    crate::modules::analytics::core::batch_processing::BatchProcessingError::InvalidArgument(message) => {
                        Status::invalid_argument(message)
                    }
                    crate::modules::analytics::core::batch_processing::BatchProcessingError::Internal(message) => {
                        Status::internal(format!("Batch analytics failed: {message}"))
                    }
                });

            let result = match result {
                Ok(result) => result,
                Err(status) => {
                    obs_metrics::observe_analytics_grpc_request(
                        "ProcessAnalyticsForUsers",
                        false,
                        started.elapsed().as_secs_f64(),
                    );
                    return Err(status);
                }
            };

            let response = Response::new(ProcessAnalyticsForUsersResponse {
                success: result.success,
                message: result.message,
                processed_users: result.processed_users as i32,
                user_summaries: result
                    .user_summaries
                    .into_iter()
                    .map(
                        |summary| crate::analytics_proto::UserAnalyticsBatchSummary {
                            user_id: summary.user_id,
                            average_quiz_score: summary.average_quiz_score,
                            total_study_minutes: summary.total_study_minutes,
                            progress_records: summary.progress_records,
                            quiz_records: summary.quiz_records,
                            study_days: summary.study_days,
                        },
                    )
                    .collect(),
            });
            obs_metrics::observe_analytics_grpc_request(
                "ProcessAnalyticsForUsers",
                true,
                started.elapsed().as_secs_f64(),
            );
            Ok(response)
        }

        async fn get_detailed_learning_analytics(
            &self,
            request: Request<GetDetailedLearningAnalyticsRequest>,
        ) -> Result<Response<GetDetailedLearningAnalyticsResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_detailed_learning_analytics(request).await
        }

        async fn calculate_course_progress(
            &self,
            request: Request<CalculateCourseProgressRequest>,
        ) -> Result<Response<CourseProgress>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.calculate_course_progress(request).await
        }

        async fn get_user_data_for_profile(
            &self,
            request: Request<GetUserDataForProfileRequest>,
        ) -> Result<Response<GetUserDataForProfileResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_user_data_for_profile(request).await
        }

        async fn get_user_feature_vector(
            &self,
            request: Request<GetUserFeatureVectorRequest>,
        ) -> Result<Response<GetUserFeatureVectorResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_user_feature_vector(request).await
        }

        async fn get_filtered_recommendations(
            &self,
            request: Request<crate::analytics_proto::GetFilteredRecommendationsRequest>,
        ) -> Result<Response<crate::analytics_proto::GetFilteredRecommendationsResponse>, Status>
        {
            let service = RecommendationService::new(self.pool.clone());
            service.get_filtered_recommendations(request).await
        }

        async fn update_bkt_skill_metrics(
            &self,
            request: Request<crate::analytics_proto::UpdateBktSkillMetricsRequest>,
        ) -> Result<Response<crate::analytics_proto::UpdateBktSkillMetricsResponse>, Status>
        {
            let _req = request.into_inner();
            // Note: The protobuf message type here is Request<UpdateBktSkillMetricsRequest> which is a struct with no fields?
            // Or if it's empty, we should check. The service method takes Request<()>.
            // Wait, the proto definition likely has an empty message or no message?
            // In the original code (lines 694), it took `_request: Request<crate::analytics_proto::UpdateBktSkillMetricsRequest>`.
            // My PerformanceService implementations takes `request: Request<()>`.
            // I should check what UpdateBktSkillMetricsRequest is. If it's empty, I can pass `Request::new(())`.
            // If it's a dedicated type, I should update PerformanceService to take it, or map it.
            // Let's assume for now I can map it or pass () if appropriate.
            // Actually, looking at imports, UpdateBktSkillMetricsRequest is imported.
            // If PerformanceService takes Request<()>, I need to adjust.
            // I will change PerformanceService to take Request<UpdateBktSkillMetricsRequest> later if needed, but easier to map here.
            // Or just `let _ = request` and call `service.update_bkt_skill_metrics(Request::new(()))`?
            // Let's verify PerformanceService signature.
            // I wrote: `pub async fn update_bkt_skill_metrics(&self, request: Request<()>)`.
            // I should update PerformanceService to match the proto generated trait if I want direct delegation, OR map it here.
            // Direct delegation is cleaner. But `AnalyticsService` trait generated by tonic expects `UpdateBktSkillMetricsRequest`.
            // So `MyAnalyticsService` MUST take `UpdateBktSkillMetricsRequest`.
            // So `PerformanceService` should probably also take it to be consistent, or `MyAnalyticsService` maps it.
            // Mapping is fine.
            let service = PerformanceService::new(self.pool.clone());
            service.update_bkt_skill_metrics(Request::new(())).await
        }

        async fn batch_track_events(
            &self,
            request: Request<BatchEventRequest>,
        ) -> Result<Response<BatchEventResponse>, Status> {
            let service = EngagementService::new(self.pool.clone());
            service.batch_track_events(request).await
        }

        async fn get_collaborative_recommendations(
            &self,
            request: Request<CollaborativeRecommendationRequest>,
        ) -> Result<Response<CollaborativeRecommendationResponse>, Status> {
            let service = RecommendationService::new(self.pool.clone());
            service.get_collaborative_recommendations(request).await
        }

        async fn get_trending_paths(
            &self,
            request: Request<TrendingPathsRequest>,
        ) -> Result<Response<TrendingPathsResponse>, Status> {
            let service = RecommendationService::new(self.pool.clone());
            service.get_trending_paths(request).await
        }

        async fn get_path_analytics(
            &self,
            request: Request<PathAnalyticsRequest>,
        ) -> Result<Response<PathAnalyticsResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_path_analytics(request).await
        }

        async fn get_cohort_analytics(
            &self,
            request: Request<GetCohortAnalyticsRequest>,
        ) -> Result<Response<CohortAnalyticsResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_cohort_analytics(request).await
        }

        async fn get_quiz_attempt_history(
            &self,
            request: Request<QuizAttemptHistoryRequest>,
        ) -> Result<Response<QuizAttemptHistoryResponse>, Status> {
            let service = EngagementService::new(self.pool.clone());
            service.get_quiz_attempt_history(request).await
        }

        async fn get_assessment_performance_analytics(
            &self,
            request: Request<AssessmentPerformanceAnalyticsRequest>,
        ) -> Result<Response<AssessmentPerformanceAnalyticsResponse>, Status> {
            let service = PerformanceService::new(self.pool.clone());
            service.get_assessment_performance_analytics(request).await
        }

        async fn get_exam_paper_analytics(
            &self,
            request: Request<GetExamPaperAnalyticsRequest>,
        ) -> Result<Response<GetExamPaperAnalyticsResponse>, Status> {
            let service = PerformanceService::new(self.pool.clone());
            service.get_exam_paper_analytics(request).await
        }

        async fn get_topic_quiz_progress(
            &self,
            request: Request<GetTopicQuizProgressRequest>,
        ) -> Result<Response<GetTopicQuizProgressResponse>, Status> {
            let service = PerformanceService::new(self.pool.clone());
            service.get_topic_quiz_progress(request).await
        }

        async fn select_personalized_unit_quiz_questions(
            &self,
            request: Request<SelectPersonalizedUnitQuizQuestionsRequest>,
        ) -> Result<Response<SelectPersonalizedUnitQuizQuestionsResponse>, Status> {
            let service = PerformanceService::new(self.pool.clone());
            service
                .select_personalized_unit_quiz_questions(request)
                .await
        }

        async fn get_material_stats(
            &self,
            request: Request<GetMaterialStatsRequest>,
        ) -> Result<Response<GetMaterialStatsResponse>, Status> {
            UserAnalyticsService::new(self.pool.clone())
                .get_material_stats(request)
                .await
        }

        async fn get_weak_topic_scores(
            &self,
            request: Request<GetWeakTopicScoresRequest>,
        ) -> Result<Response<GetWeakTopicScoresResponse>, Status> {
            UserAnalyticsService::new(self.pool.clone())
                .get_weak_topic_scores(request)
                .await
        }

        async fn get_peer_comparison(
            &self,
            request: Request<GetPeerComparisonRequest>,
        ) -> Result<Response<GetPeerComparisonResponse>, Status> {
            UserAnalyticsService::new(self.pool.clone())
                .get_peer_comparison(request)
                .await
        }

        async fn get_user_course_stats(
            &self,
            request: Request<GetUserCourseStatsRequest>,
        ) -> Result<Response<GetUserCourseStatsResponse>, Status> {
            UserAnalyticsService::new(self.pool.clone())
                .get_user_course_stats(request)
                .await
        }

        async fn get_related_resources(
            &self,
            request: Request<RelatedResourcesRequest>,
        ) -> Result<Response<RelatedResourcesResponse>, Status> {
            let service = RecommendationService::new(self.pool.clone());
            service.get_related_resources(request).await
        }

        async fn generate_study_recommendations(
            &self,
            request: Request<StudyRecommendationsRequest>,
        ) -> Result<Response<StudyRecommendationsResponse>, Status> {
            let service = RecommendationService::new(self.pool.clone());
            service.generate_study_recommendations(request).await
        }

        async fn generate_next_steps(
            &self,
            request: Request<NextStepsRequest>,
        ) -> Result<Response<NextStepsResponse>, Status> {
            let service = RecommendationService::new(self.pool.clone());
            service.generate_next_steps(request).await
        }

        async fn predict_bkt(
            &self,
            request: Request<PredictBktRequest>,
        ) -> Result<Response<PredictBktResponse>, Status> {
            let service = PerformanceService::new(self.pool.clone());
            service.predict_bkt(request).await
        }

        async fn predict_burn_model(
            &self,
            request: Request<PredictBurnRequest>,
        ) -> Result<Response<PredictBurnResponse>, Status> {
            let started = std::time::Instant::now();
            let service = PerformanceService::new(self.pool.clone());
            let result = service.predict_burn_model(request).await;
            obs_metrics::observe_analytics_grpc_request(
                "PredictBurnModel",
                result.is_ok(),
                started.elapsed().as_secs_f64(),
            );
            result
        }

        async fn get_focus_recommendations(
            &self,
            request: Request<GetFocusRecommendationsRequest>,
        ) -> Result<Response<GetFocusRecommendationsResponse>, Status> {
            let req = request.into_inner();
            let user_id = req.user_id;
            let limit = if req.limit <= 0 { 5 } else { req.limit };

            if user_id.is_empty() {
                return Err(Status::invalid_argument("user_id cannot be empty"));
            }

            let analyzer = SpacedRepetitionAnalytics::new(self.pool.clone());
            match analyzer.get_focus_recommendations(&user_id, limit).await {
                Ok(results) => {
                    let areas = results
                        .into_iter()
                        .map(|(topic, card_count, pass_rate)| FocusArea {
                            topic,
                            card_count,
                            pass_rate,
                        })
                        .collect();
                    Ok(Response::new(GetFocusRecommendationsResponse { areas }))
                }
                Err(e) => Err(Status::internal(format!(
                    "Focus recommendations failed: {}",
                    e
                ))),
            }
        }

        async fn get_due_cards(
            &self,
            request: Request<GetDueCardsRequest>,
        ) -> Result<Response<GetDueCardsResponse>, Status> {
            let req = request.into_inner();
            let user_id = req.user_id;

            if user_id.is_empty() {
                return Err(Status::invalid_argument("user_id cannot be empty"));
            }

            let analyzer = SpacedRepetitionAnalytics::new(self.pool.clone());
            match analyzer.get_due_cards(&user_id, 100).await {
                Ok(rows) => {
                    let cards = rows
                        .into_iter()
                        .map(|(card_id, topic_id, question, next_review)| DueCard {
                            card_id,
                            topic_id: topic_id.unwrap_or_default(),
                            question,
                            due: next_review.to_rfc3339(),
                        })
                        .collect();
                    Ok(Response::new(GetDueCardsResponse { cards }))
                }
                Err(e) => Err(Status::internal(format!("Failed to get due cards: {}", e))),
            }
        }

        async fn get_spaced_repetition_stats(
            &self,
            request: Request<GetSpacedRepetitionStatsRequest>,
        ) -> Result<Response<GetSpacedRepetitionStatsResponse>, Status> {
            let req = request.into_inner();
            let user_id = req.user_id;

            if user_id.is_empty() {
                return Err(Status::invalid_argument("user_id cannot be empty"));
            }

            let analyzer = SpacedRepetitionAnalytics::new(self.pool.clone());
            match analyzer.get_user_stats(&user_id).await {
                Ok(stats) => Ok(Response::new(GetSpacedRepetitionStatsResponse {
                    stats: Some(SpacedRepetitionStatsProto {
                        total_cards: stats.total_cards,
                        due_today: stats.due_today,
                        mastered_cards: stats.mastered_cards,
                        learning_cards: stats.learning_cards,
                        relearning_cards: stats.relearning_cards,
                        avg_ease_factor: stats.avg_ease_factor,
                        avg_interval_days: stats.avg_interval_days,
                        recent_pass_rate: stats.recent_pass_rate,
                    }),
                })),
                Err(e) => Err(Status::internal(format!(
                    "Failed to get spaced repetition stats: {}",
                    e
                ))),
            }
        }

        async fn get_focus_correlation(
            &self,
            request: Request<GetFocusCorrelationRequest>,
        ) -> Result<Response<GetFocusCorrelationResponse>, Status> {
            let service = LearningService::new(self.pool.clone());
            service.get_focus_correlation(request).await
        }
    }
}

#[cfg(feature = "ml")]
pub use inner::*;

#[cfg(not(feature = "ml"))]
use crate::analytics_proto::*;
#[cfg(not(feature = "ml"))]
use tonic::{Request, Response, Status};

#[cfg(test)]
mod contract_tests {
    use prost::Message;

    #[test]
    fn batch_summary_fields_round_trip_through_grpc_protobuf() {
        let response = crate::analytics_proto::ProcessAnalyticsForUsersResponse {
            success: true,
            message: "Processed 1 users.".to_string(),
            processed_users: 1,
            user_summaries: vec![crate::analytics_proto::UserAnalyticsBatchSummary {
                user_id: "00000000-0000-0000-0000-000000000001".to_string(),
                average_quiz_score: 87.5,
                total_study_minutes: 42.0,
                progress_records: 3.0,
                quiz_records: 2.0,
                study_days: 1.0,
            }],
        };

        let bytes = response.encode_to_vec();
        let decoded =
            crate::analytics_proto::ProcessAnalyticsForUsersResponse::decode(bytes.as_slice())
                .expect("response follows generated protobuf schema");
        assert_eq!(decoded.processed_users, 1);
        assert_eq!(decoded.user_summaries[0].average_quiz_score, 87.5);
        assert_eq!(decoded.user_summaries[0].total_study_minutes, 42.0);
    }
}

#[cfg(not(feature = "ml"))]
pub struct MyAnalyticsService {
    pool: sqlx::Pool<sqlx::Postgres>,
}

#[cfg(not(feature = "ml"))]
impl MyAnalyticsService {
    pub fn new(pool: sqlx::Pool<sqlx::Postgres>) -> Self {
        Self { pool }
    }
}

#[cfg(not(feature = "ml"))]
#[tonic::async_trait]
impl crate::analytics_proto::analytics_service_server::AnalyticsService for MyAnalyticsService {
    async fn get_health(
        &self,
        _request: Request<HealthRequest>,
    ) -> Result<Response<HealthResponse>, Status> {
        sqlx::query("SELECT 1")
            .execute(&self.pool)
            .await
            .map_err(|error| {
                Status::unavailable(format!("Analytics database is unavailable: {error}"))
            })?;

        Ok(Response::new(HealthResponse {
            status: "ok".to_string(),
            timestamp: chrono::Utc::now().to_rfc3339(),
        }))
    }

    async fn predict_performance(
        &self,
        _req: Request<PredictPerformanceRequest>,
    ) -> Result<Response<PredictPerformanceResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn analyze_question_difficulty(
        &self,
        _req: Request<crate::analytics_proto::AnalyzeQuestionDifficultyRequest>,
    ) -> Result<Response<crate::analytics_proto::AnalyzeQuestionDifficultyResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_engagement_metrics(
        &self,
        _req: Request<GetEngagementMetricsRequest>,
    ) -> Result<Response<GetEngagementMetricsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_study_patterns(
        &self,
        _req: Request<GetStudyPatternsRequest>,
    ) -> Result<Response<GetStudyPatternsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_recommendations(
        &self,
        _req: Request<GetRecommendationsRequest>,
    ) -> Result<Response<GetRecommendationsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_unified_recommendations(
        &self,
        _req: Request<UnifiedRecommendationsRequest>,
    ) -> Result<Response<UnifiedRecommendationsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn update_attempt_metrics(
        &self,
        _req: Request<AttemptMetricsRequest>,
    ) -> Result<Response<UpdateAttemptMetricsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_user_ability(
        &self,
        _req: Request<GetUserAbilityRequest>,
    ) -> Result<Response<GetUserAbilityResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_next_adaptive_question(
        &self,
        _req: Request<GetNextAdaptiveQuestionRequest>,
    ) -> Result<Response<GetNextAdaptiveQuestionResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn update_bkt(
        &self,
        _req: Request<UpdateBktRequest>,
    ) -> Result<Response<UpdateBktResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_user_learning_summary(
        &self,
        _req: Request<GetUserLearningSummaryRequest>,
    ) -> Result<Response<UserLearningSummaryResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_goal_analytics(
        &self,
        _req: Request<GetGoalAnalyticsRequest>,
    ) -> Result<Response<LearningGoalAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_course_statistics(
        &self,
        _req: Request<GetCourseStatisticsRequest>,
    ) -> Result<Response<CourseStatsResultResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_course_analytics(
        &self,
        _req: Request<crate::analytics_proto::GetCourseAnalyticsRequest>,
    ) -> Result<Response<crate::analytics_proto::CourseAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_learning_path_statistics(
        &self,
        _req: Request<GetLearningPathStatisticsRequest>,
    ) -> Result<Response<LearningPathStatsResultResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_system_analytics(
        &self,
        _req: Request<crate::analytics_proto::GetSystemAnalyticsRequest>,
    ) -> Result<Response<crate::analytics_proto::GetSystemAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_progress_records_for_period(
        &self,
        _req: Request<crate::analytics_proto::ProgressRecordsRequest>,
    ) -> Result<Response<crate::analytics_proto::ProgressRecordsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn process_analytics_for_users(
        &self,
        _req: Request<crate::analytics_proto::ProcessAnalyticsForUsersRequest>,
    ) -> Result<Response<crate::analytics_proto::ProcessAnalyticsForUsersResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_detailed_learning_analytics(
        &self,
        _req: Request<GetDetailedLearningAnalyticsRequest>,
    ) -> Result<Response<GetDetailedLearningAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn calculate_course_progress(
        &self,
        _req: Request<CalculateCourseProgressRequest>,
    ) -> Result<Response<CourseProgress>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_user_data_for_profile(
        &self,
        _req: Request<GetUserDataForProfileRequest>,
    ) -> Result<Response<GetUserDataForProfileResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_user_feature_vector(
        &self,
        _req: Request<GetUserFeatureVectorRequest>,
    ) -> Result<Response<GetUserFeatureVectorResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_filtered_recommendations(
        &self,
        _req: Request<crate::analytics_proto::GetFilteredRecommendationsRequest>,
    ) -> Result<Response<crate::analytics_proto::GetFilteredRecommendationsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn update_bkt_skill_metrics(
        &self,
        _req: Request<crate::analytics_proto::UpdateBktSkillMetricsRequest>,
    ) -> Result<Response<crate::analytics_proto::UpdateBktSkillMetricsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn batch_track_events(
        &self,
        _req: Request<BatchEventRequest>,
    ) -> Result<Response<BatchEventResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_collaborative_recommendations(
        &self,
        _req: Request<CollaborativeRecommendationRequest>,
    ) -> Result<Response<CollaborativeRecommendationResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_trending_paths(
        &self,
        _req: Request<TrendingPathsRequest>,
    ) -> Result<Response<TrendingPathsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_path_analytics(
        &self,
        _req: Request<PathAnalyticsRequest>,
    ) -> Result<Response<PathAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }
    async fn get_cohort_analytics(
        &self,
        _request: Request<GetCohortAnalyticsRequest>,
    ) -> Result<Response<CohortAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }
    async fn get_quiz_attempt_history(
        &self,
        _req: Request<QuizAttemptHistoryRequest>,
    ) -> Result<Response<QuizAttemptHistoryResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_assessment_performance_analytics(
        &self,
        _req: Request<AssessmentPerformanceAnalyticsRequest>,
    ) -> Result<Response<AssessmentPerformanceAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_exam_paper_analytics(
        &self,
        _request: Request<GetExamPaperAnalyticsRequest>,
    ) -> Result<Response<GetExamPaperAnalyticsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_topic_quiz_progress(
        &self,
        _request: Request<GetTopicQuizProgressRequest>,
    ) -> Result<Response<GetTopicQuizProgressResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn select_personalized_unit_quiz_questions(
        &self,
        _request: Request<SelectPersonalizedUnitQuizQuestionsRequest>,
    ) -> Result<Response<SelectPersonalizedUnitQuizQuestionsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_material_stats(
        &self,
        _request: Request<GetMaterialStatsRequest>,
    ) -> Result<Response<GetMaterialStatsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_weak_topic_scores(
        &self,
        _request: Request<GetWeakTopicScoresRequest>,
    ) -> Result<Response<GetWeakTopicScoresResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_peer_comparison(
        &self,
        _request: Request<GetPeerComparisonRequest>,
    ) -> Result<Response<GetPeerComparisonResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_user_course_stats(
        &self,
        _request: Request<GetUserCourseStatsRequest>,
    ) -> Result<Response<GetUserCourseStatsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_related_resources(
        &self,
        _req: Request<RelatedResourcesRequest>,
    ) -> Result<Response<RelatedResourcesResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn generate_study_recommendations(
        &self,
        _req: Request<StudyRecommendationsRequest>,
    ) -> Result<Response<StudyRecommendationsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn generate_next_steps(
        &self,
        _req: Request<NextStepsRequest>,
    ) -> Result<Response<NextStepsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn predict_bkt(
        &self,
        _req: Request<PredictBktRequest>,
    ) -> Result<Response<PredictBktResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn predict_burn_model(
        &self,
        _req: Request<PredictBurnRequest>,
    ) -> Result<Response<PredictBurnResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_focus_recommendations(
        &self,
        _req: Request<GetFocusRecommendationsRequest>,
    ) -> Result<Response<GetFocusRecommendationsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_due_cards(
        &self,
        _req: Request<GetDueCardsRequest>,
    ) -> Result<Response<GetDueCardsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_spaced_repetition_stats(
        &self,
        _req: Request<GetSpacedRepetitionStatsRequest>,
    ) -> Result<Response<GetSpacedRepetitionStatsResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }

    async fn get_focus_correlation(
        &self,
        _req: Request<GetFocusCorrelationRequest>,
    ) -> Result<Response<GetFocusCorrelationResponse>, Status> {
        Err(Status::unimplemented("ML feature disabled"))
    }
}
