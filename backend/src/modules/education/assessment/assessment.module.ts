import { Module, forwardRef } from '@nestjs/common';
import { PrismaModule } from '#infrastructure/prisma/prisma.module';
import { RedisModule } from '#infrastructure/redis/redis.module';
import { CoursesModule } from '../courses/modules/courses.module'; // Changed from LearningManagementModule
import { ConfigModule } from '@nestjs/config';
import { AssessmentConfigService } from '../../../config/assessment.config';
import { AuthModule } from '../../auth/auth.module'; // Added AuthModule import
import { GrpcModule } from '#infrastructure/grpc/grpc.module';
import { AiAnalyticsModule } from '../../ai-analytics/ai-analytics.module';
import { AnalyticsServicesModule } from '../../ai-analytics/analytics-services.module';
import { EngagementCommunicationModule } from '../../engagement-communication/engagement-communication.module';

import {
  ExamPaperController,
  QuizController,
} from './controllers/quiz.controller';
import { AdaptiveQuizController } from './controllers/adaptive-quiz.controller';
import { FlashcardsController } from './controllers/flashcards.controller';
import { FeedbackController } from './controllers/feedback.controller';
import { BlueprintController } from './controllers/blueprint.controller';

import { AssessmentProgressController } from './controllers/assessment-progress.controller';

import { QuizService } from './services/quiz.service';
import { QuizManagementService } from './services/quiz-management.service';
import { QuizAttemptService } from './services/quiz-attempt.service';
import { TopicQuizService } from './services/topic-quiz.service';
import { ExamPaperService } from './services/exam-paper.service';
import { AssessmentCacheService } from './services/assessment-cache.service';
import { FlashcardsService } from './services/flashcards.service';
import { FlashcardSchedulingService } from './services/flashcard-scheduling.service';
import { QuizReviewIngestionService } from './services/quiz-review-ingestion.service';
import { FlashcardSyncService } from './services/flashcard-sync.service';
import { AdaptiveQuizService } from './services/adaptive-quiz.service';
import { FeedbackService } from './services/feedback.service';
import { QuestionBankService } from './services/question-bank.service';
import { AssessmentProgressService } from './services/assessment-progress.service';
import { BlueprintService } from './services/blueprint.service';
import { ExaminationService } from './services/examination.service';
import { ExaminationController } from './controllers/examination.controller';
import { QuizGenerationService } from './services/quiz-generation.service';
import { WeaknessOrchestrationService } from './services/weakness-orchestration.service';
import { AssessmentRecommendationService } from './services/assessment-recommendation.service';
import { MaterialQuestionGenerationService } from './services/material-question-generation.service';

import { SM2AlgorithmService } from './services/sm2-algorithm.service';
import { QuizSubmissionListener } from './services/quiz-submission.listener';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    forwardRef(() => CoursesModule),
    ConfigModule,
    AuthModule,
    GrpcModule,
    AiAnalyticsModule,
    AnalyticsServicesModule,
    EngagementCommunicationModule,
  ],
  controllers: [
    QuizController,
    ExamPaperController,
    AdaptiveQuizController,
    FlashcardsController,
    FeedbackController,
    BlueprintController,
    ExaminationController,
    AssessmentProgressController,
  ],
  providers: [
    QuizService,
    QuizManagementService,
    QuizAttemptService,
    TopicQuizService,
    ExamPaperService,
    AssessmentCacheService,
    FlashcardsService,
    FlashcardSchedulingService,
    QuizReviewIngestionService,
    FlashcardSyncService,
    AdaptiveQuizService,
    FeedbackService,
    QuestionBankService,
    AssessmentConfigService,
    AssessmentProgressService,
    BlueprintService,
    ExaminationService,
    SM2AlgorithmService,
    QuizGenerationService,
    WeaknessOrchestrationService,
    AssessmentRecommendationService,
    MaterialQuestionGenerationService,
    QuizSubmissionListener,
  ],
  exports: [
    // Core quiz authoring and learner attempt services
    QuizService,
    QuizManagementService,
    QuizAttemptService,
    TopicQuizService,
    ExamPaperService,
    QuestionBankService,
    // Adaptive learning and mastery
    FlashcardsService,
    FlashcardSchedulingService,
    QuizReviewIngestionService,
    FlashcardSyncService,
    AdaptiveQuizService,
    // Analytics and blueprint/readiness
    FeedbackService,
    BlueprintService,
    ExaminationService,
    // Note: AssessmentAnalyticsService is provided/exported by AiAnalyticsModule
  ],
})
export class AssessmentModule {}
