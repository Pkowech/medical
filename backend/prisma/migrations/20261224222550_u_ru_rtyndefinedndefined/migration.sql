-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateEnum
CREATE TYPE "PathModuleType" AS ENUM ('course', 'unit', 'assessment', 'clinical_case', 'milestone', 'resource');

-- CreateEnum
CREATE TYPE "RoleName" AS ENUM ('admin', 'instructor', 'moderator', 'student');

-- CreateEnum
CREATE TYPE "CourseDifficulty" AS ENUM ('beginner', 'intermediate', 'advanced', 'expert');

-- CreateEnum
CREATE TYPE "CourseStatus" AS ENUM ('draft', 'published', 'archived', 'under_review');

-- CreateEnum
CREATE TYPE "CurriculumStatus" AS ENUM ('draft', 'under_review', 'published', 'retired');

-- CreateEnum
CREATE TYPE "AcademicContentStatus" AS ENUM ('draft', 'under_review', 'published', 'archived', 'withdrawn');

-- CreateEnum
CREATE TYPE "MaterialFolderPermission" AS ENUM ('view', 'edit');

-- CreateEnum
CREATE TYPE "AcademicContentEntityType" AS ENUM ('course', 'unit', 'topic', 'material', 'question', 'quiz', 'exam_paper');

-- CreateEnum
CREATE TYPE "AcademicReviewDecision" AS ENUM ('approved', 'changes_requested', 'rejected');

-- CreateEnum
CREATE TYPE "AcademicReportStatus" AS ENUM ('open', 'reviewing', 'resolved', 'dismissed');

-- CreateEnum
CREATE TYPE "QuestionModerationStatus" AS ENUM ('open', 'in_review', 'resolved', 'dismissed');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('active', 'completed', 'dropped', 'suspended');

-- CreateEnum
CREATE TYPE "ProgressStatus" AS ENUM ('not_started', 'in_progress', 'completed', 'paused', 'active', 'skipped', 'dropped', 'reviewed');

-- CreateEnum
CREATE TYPE "MaterialType" AS ENUM ('pdf', 'video', 'slide', 'quiz_guide', 'notes', 'audio', 'interactive', 'flashcard', 'other');

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('multiple_choice', 'multiple_select', 'true_false', 'short_answer', 'essay', 'fill_in_blank', 'matching', 'ordering');

-- CreateEnum
CREATE TYPE "QuestionAuditActorType" AS ENUM ('user', 'system', 'unknown');

-- CreateEnum
CREATE TYPE "QuestionSourceType" AS ENUM ('instructor_created', 'past_paper_original', 'past_paper_adapted', 'course_aligned_supplement', 'ai_generated');

-- CreateEnum
CREATE TYPE "QuestionDifficulty" AS ENUM ('easy', 'medium', 'hard');

-- CreateEnum
CREATE TYPE "QuestionCategory" AS ENUM ('general', 'anatomy', 'basic_life_support', 'biochemistry', 'chemistry', 'clinical_pharmacy', 'physiology', 'pathology', 'pharmacology', 'pharmaceutics', 'pharmaceutical_chemistry', 'pharmacognosy', 'surgery', 'internal_medicine', 'pediatrics', 'obstetrics', 'psychiatry', 'radiology', 'laboratory', 'emergency_medicine', 'public_health');

-- CreateEnum
CREATE TYPE "CaseComplexity" AS ENUM ('basic', 'intermediate', 'advanced', 'expert');

-- CreateEnum
CREATE TYPE "CaseSpecialty" AS ENUM ('general', 'cardiology', 'neurology', 'oncology', 'pediatrics', 'surgery', 'emergency', 'psychiatry', 'dermatology', 'orthopedics', 'gynecology', 'urology');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('draft', 'published', 'archived', 'under_review');

-- CreateEnum
CREATE TYPE "CaseAttemptStatus" AS ENUM ('in_progress', 'completed');

-- CreateEnum
CREATE TYPE "StudyGroupType" AS ENUM ('general', 'course_specific', 'exam_prep', 'research', 'clinical_cases');

-- CreateEnum
CREATE TYPE "StudyGroupPrivacy" AS ENUM ('public', 'private', 'invite_only');

-- CreateEnum
CREATE TYPE "StudyGroupStatus" AS ENUM ('active', 'inactive', 'archived');

-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('admin', 'moderator', 'member');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('active', 'inactive', 'banned');

-- CreateEnum
CREATE TYPE "DiscussionType" AS ENUM ('general', 'question', 'announcement', 'study_session', 'poll');

-- CreateEnum
CREATE TYPE "DiscussionStatus" AS ENUM ('active', 'closed', 'pinned');

-- CreateEnum
CREATE TYPE "MessageType" AS ENUM ('text', 'image', 'file', 'link', 'poll');

-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('user', 'assistant');

-- CreateEnum
CREATE TYPE "NotificationPriority" AS ENUM ('low', 'medium', 'high', 'urgent');

-- CreateEnum
CREATE TYPE "DigestStatus" AS ENUM ('pending', 'sent', 'read', 'failed');

-- CreateEnum
CREATE TYPE "CPDActivityType" AS ENUM ('course_completion', 'quiz_completion', 'reading', 'webinar', 'conference', 'workshop', 'clinical_case', 'research', 'other');

-- CreateEnum
CREATE TYPE "LearningPathType" AS ENUM ('STANDARD_STUDY', 'EXAM_BLUEPRINT', 'CLINICAL_COMPETENCY');

-- CreateEnum
CREATE TYPE "FocusContext" AS ENUM ('THEORY', 'APPLICATION');

-- CreateEnum
CREATE TYPE "GuidanceLevel" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "PrerequisiteType" AS ENUM ('required', 'optional', 'recommended');

-- CreateEnum
CREATE TYPE "TimeRange" AS ENUM ('day', 'week', 'month', 'quarter', 'year', 'custom');

-- CreateEnum
CREATE TYPE "ExamType" AS ENUM ('USMLE_STEP_1', 'USMLE_STEP_2', 'NCLEX_RN', 'MCAT', 'OTHER');

-- CreateEnum
CREATE TYPE "ExamPaperType" AS ENUM ('cat', 'end_of_semester', 'end_of_year', 'board', 'mock');

-- CreateEnum
CREATE TYPE "ExamPaperStatus" AS ENUM ('draft', 'imported', 'structured', 'topic_mapped', 'under_review', 'approved', 'published', 'withdrawn');

-- CreateEnum
CREATE TYPE "EnrollmentType" AS ENUM ('full_time', 'part_time', 'self_paced');

-- CreateEnum
CREATE TYPE "AnalyticsMetricType" AS ENUM ('studyTime', 'completionRate', 'engagementScore', 'performanceScore', 'consistencyScore', 'dailyActiveUsers', 'weeklyActiveUsers', 'monthlyActiveUsers', 'sessionDuration', 'pagesPerSession', 'progressRate', 'totalStudyTime', 'averageScore', 'averageProgress');

-- CreateEnum
CREATE TYPE "StudyPattern" AS ENUM ('morningPerson', 'nightOwl', 'consistentDaily', 'weekendWarrior', 'burstLearner', 'steadyPaced', 'spacedRepetition', 'interleaved', 'blocked', 'varied');

-- CreateEnum
CREATE TYPE "PredictionType" AS ENUM ('completionLikelihood', 'dropoutRisk', 'successProbability', 'timeToComplete', 'performanceTrend', 'retention');

-- CreateEnum
CREATE TYPE "PredictionModelType" AS ENUM ('userEngagement', 'contentRecommendation', 'learningPathOptimization', 'performancePrediction', 'dropoutPrevention');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('low', 'medium', 'high');

-- CreateEnum
CREATE TYPE "GoalType" AS ENUM ('shortTerm', 'longTerm', 'recurring', 'custom');

-- CreateEnum
CREATE TYPE "GoalCategory" AS ENUM ('study_time', 'course_completion', 'assessment_score', 'skill_mastery', 'streak_maintenance', 'learning_path', 'clinical_cases', 'personal', 'academic', 'professional', 'custom');

-- CreateEnum
CREATE TYPE "RecurrencePattern" AS ENUM ('daily', 'weekly', 'monthly', 'yearly');

-- CreateEnum
CREATE TYPE "ReminderType" AS ENUM ('email', 'sms', 'push');

-- CreateEnum
CREATE TYPE "GoalRecommendationSource" AS ENUM ('ai_tutor', 'peer_trends', 'performance_analytics', 'course_content');

-- CreateEnum
CREATE TYPE "LearningPathCategory" AS ENUM ('medicine', 'surgery', 'nursing', 'pharmacy', 'dentistry', 'alliedHealth');

-- CreateEnum
CREATE TYPE "LearningPathStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "LearningPathAccess" AS ENUM ('public', 'private', 'invite_only', 'restricted');

-- CreateEnum
CREATE TYPE "LearningPathEntryType" AS ENUM ('module', 'assessment', 'clinicalCase');

-- CreateEnum
CREATE TYPE "AssessmentType" AS ENUM ('quiz', 'exam', 'practice', 'flashcard');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('notStarted', 'inProgress', 'completed', 'expired');

-- CreateEnum
CREATE TYPE "LearningResourceType" AS ENUM ('article', 'video', 'book', 'website', 'other', 'material');

-- CreateEnum
CREATE TYPE "QuizStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "ProgressEntryType" AS ENUM ('automatic', 'manual', 'milestone');

-- CreateEnum
CREATE TYPE "ProgressUpdateSource" AS ENUM ('user', 'system');

-- CreateEnum
CREATE TYPE "NoteType" AS ENUM ('student', 'ai_generated', 'peer_shared');

-- CreateEnum
CREATE TYPE "GoalPriority" AS ENUM ('low', 'medium', 'high', 'critical');

-- CreateEnum
CREATE TYPE "GoalStatus" AS ENUM ('active', 'completed', 'paused', 'cancelled', 'expired');

-- CreateEnum
CREATE TYPE "GoalLifecycleStatus" AS ENUM ('planned', 'active', 'paused', 'completed', 'cancelled', 'abandoned', 'expired', 'blocked');

-- CreateEnum
CREATE TYPE "UserActivityType" AS ENUM ('LEARNING', 'login', 'logout', 'course_enrollment', 'course_completion', 'quiz_completion', 'quiz_attempt', 'study_session', 'achievement_earned', 'profile_update', 'goal_created', 'goal_completed', 'flashcard_session', 'flashcard_review');

-- CreateTable
CREATE TABLE "questions" (
    "id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "type" "QuestionType" NOT NULL DEFAULT 'multiple_choice',
    "difficulty" "QuestionDifficulty" NOT NULL DEFAULT 'medium',
    "category" "QuestionCategory" NOT NULL DEFAULT 'general',
    "explanation" TEXT,
    "concepts_covered" TEXT[],
    "tags" TEXT[],
    "points" INTEGER NOT NULL DEFAULT 1,
    "metadata" JSONB,
    "choices" JSONB,
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "success_rate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "average_time" INTEGER NOT NULL DEFAULT 0,
    "difficulty_index" DOUBLE PRECISION,
    "discrimination" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "guessing" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "average_score" DOUBLE PRECISION DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "source_type" "QuestionSourceType" NOT NULL DEFAULT 'instructor_created',
    "source_label" TEXT,
    "source_material_id" TEXT,
    "source_page" INTEGER,
    "original_question_number" TEXT,
    "created_by" TEXT,
    "course_id" TEXT,
    "unit_id" TEXT,
    "topic_ids" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_topics" (
    "question_id" TEXT NOT NULL,
    "topic_id" TEXT NOT NULL,

    CONSTRAINT "question_topics_pkey" PRIMARY KEY ("question_id","topic_id")
);

-- CreateTable
CREATE TABLE "question_versions" (
    "id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "type" "QuestionType" NOT NULL,
    "difficulty" "QuestionDifficulty" NOT NULL,
    "category" "QuestionCategory" NOT NULL,
    "explanation" TEXT,
    "choices" JSONB,
    "options_snapshot" JSONB NOT NULL,
    "concepts_covered" TEXT[],
    "tags" TEXT[],
    "points" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "change_note" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),

    CONSTRAINT "question_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_audit_events" (
    "id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "version_id" TEXT,
    "actor_id" TEXT,
    "actor_type" "QuestionAuditActorType" NOT NULL DEFAULT 'user',
    "actor_label" TEXT,
    "action" VARCHAR(50) NOT NULL,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_options" (
    "id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "is_correct" BOOLEAN NOT NULL DEFAULT false,
    "explanation" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "question_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_activities" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "source_key" TEXT,
    "type" "UserActivityType" NOT NULL,
    "description" TEXT,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offline_practice_attempts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "topic_id" TEXT NOT NULL,
    "responses" JSONB NOT NULL,
    "score" INTEGER NOT NULL,
    "validated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offline_practice_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "timestamp" TIMESTAMPTZ(6) NOT NULL,
    "session_id" TEXT,
    "duration" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_accesses" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accessed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "time_spent" INTEGER DEFAULT 0,

    CONSTRAINT "unit_accesses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quizzes" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "instructions" TEXT,
    "time_limit" INTEGER,
    "max_attempts" INTEGER DEFAULT 3,
    "passing_score" DOUBLE PRECISION DEFAULT 70.0,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "available_from" TIMESTAMP(3),
    "available_until" TIMESTAMP(3),
    "question_count" INTEGER NOT NULL DEFAULT 0,
    "shuffle_questions" BOOLEAN NOT NULL DEFAULT false,
    "show_results" BOOLEAN NOT NULL DEFAULT true,
    "is_adaptive" BOOLEAN NOT NULL DEFAULT false,
    "adaptive_config" JSONB,
    "category_id" TEXT,
    "unit_id" TEXT,
    "topic_id" TEXT,
    "topic_practice_for_id" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "fts" tsvector,

    CONSTRAINT "quizzes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auto_generated_quizzes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "quiz_id" TEXT NOT NULL,
    "weakness_topic_id" TEXT NOT NULL,
    "detected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "risk_level" TEXT NOT NULL,
    "score_improvement" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auto_generated_quizzes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_questions" (
    "id" TEXT NOT NULL,
    "quiz_id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "question_version_id" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER NOT NULL DEFAULT 1,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "original_question_number" TEXT,
    "section" TEXT,
    "source_page" INTEGER,
    "marks" DOUBLE PRECISION,

    CONSTRAINT "quiz_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_attempts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "quiz_id" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "time_taken" INTEGER,
    "is_passed" BOOLEAN NOT NULL DEFAULT false,
    "correct_answers" INTEGER NOT NULL DEFAULT 0,
    "total_questions" INTEGER NOT NULL DEFAULT 0,
    "answers" JSONB,
    "feedback" JSONB,
    "adaptive_state" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_attempt_question_snapshots" (
    "attempt_id" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_attempt_question_snapshots_pkey" PRIMARY KEY ("attempt_id")
);

-- CreateTable
CREATE TABLE "exam_papers" (
    "id" TEXT NOT NULL,
    "quiz_id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "paper_type" "ExamPaperType" NOT NULL,
    "course_id" TEXT,
    "unit_id" TEXT,
    "institution_id" TEXT,
    "year_of_study" INTEGER,
    "exam_year" INTEGER NOT NULL,
    "semester" INTEGER,
    "sequence" VARCHAR(100),
    "duration_minutes" INTEGER,
    "total_marks" DOUBLE PRECISION,
    "status" "ExamPaperStatus" NOT NULL DEFAULT 'draft',
    "source_material_id" TEXT,
    "marking_scheme_id" TEXT,
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),
    "withdrawn_at" TIMESTAMP(3),
    "examination_id" TEXT,
    "examination_blueprint_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exam_papers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "examination_definitions" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "authority" VARCHAR(255),
    "institution_id" TEXT,
    "healthcare_field" VARCHAR(80),
    "profession_cadre" VARCHAR(100),
    "jurisdiction" VARCHAR(100),
    "category" VARCHAR(100) NOT NULL,
    "programme_id" TEXT,
    "progression_stage" VARCHAR(64),
    "part_or_level" VARCHAR(100),
    "description" TEXT,
    "eligibility" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "official_url" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "examination_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "examination_blueprints" (
    "id" TEXT NOT NULL,
    "examination_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "effective_from" TIMESTAMPTZ(6),
    "effective_to" TIMESTAMPTZ(6),
    "status" VARCHAR(32) NOT NULL DEFAULT 'draft',
    "publication_status" VARCHAR(32) NOT NULL DEFAULT 'draft',
    "provenance" JSONB,
    "description" TEXT,
    "metadata" JSONB,
    "institution_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "examination_blueprints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_responses" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "attempt_id" TEXT NOT NULL,
    "answer" JSONB NOT NULL,
    "is_correct" BOOLEAN NOT NULL DEFAULT false,
    "score" DOUBLE PRECISION DEFAULT 0,
    "response_time" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flashcards" (
    "id" TEXT NOT NULL,
    "question_id" TEXT,
    "front" TEXT NOT NULL,
    "back" TEXT NOT NULL,
    "hints" TEXT[],
    "tags" TEXT[],
    "difficulty" "QuestionDifficulty" NOT NULL DEFAULT 'medium',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flashcards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flashcard_results" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "flashcard_id" TEXT NOT NULL,
    "source_key" TEXT,
    "passed" BOOLEAN NOT NULL,
    "attempted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "flashcard_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_flashcard_progress" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "flashcard_id" TEXT NOT NULL,
    "ease_factor" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    "interval" INTEGER NOT NULL DEFAULT 0,
    "repetitions" INTEGER NOT NULL DEFAULT 0,
    "correct_streak" INTEGER NOT NULL DEFAULT 0,
    "last_review" TIMESTAMP(3),
    "next_review" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "scheduling_state" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_flashcard_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flashcard_review_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'due',
    "course_id" TEXT,
    "unit_id" TEXT,
    "topic_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "cards_shown" INTEGER NOT NULL DEFAULT 0,
    "cards_reviewed" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "flashcard_review_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "first_name" VARCHAR(255),
    "last_name" VARCHAR(255),
    "username" VARCHAR(100),
    "password" VARCHAR(255),
    "phone_number" VARCHAR(50),
    "profile_image" VARCHAR(2048),
    "bio" TEXT,
    "location" VARCHAR(255),
    "career_stage" VARCHAR(32),
    "progression_stage" VARCHAR(64),
    "programme_id" TEXT,
    "institution_id" TEXT,
    "jurisdiction" VARCHAR(100),
    "healthcare_field" VARCHAR(80),
    "study_year" INTEGER,
    "year_of_experience" INTEGER,
    "streak_days" INTEGER NOT NULL DEFAULT 0,
    "preferences" JSONB,
    "guidance_level" "GuidanceLevel",
    "guidance_level_override" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "locked_until" TIMESTAMP(3),
    "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER NOT NULL DEFAULT 0,
    "rewards" JSONB NOT NULL DEFAULT '[]',
    "specialization" TEXT,
    "last_login" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "enrollment_type" "EnrollmentType" NOT NULL DEFAULT 'self_paced',
    "fts" tsvector,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_system_settings" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "settings" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_system_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "google_drive_connections" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "encrypted_refresh_token" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "google_drive_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_bkt_updates" (
    "event_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_bkt_updates_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "user_skill_states" (
    "user_id" TEXT NOT NULL,
    "skill_id" TEXT NOT NULL,
    "p_known" DOUBLE PRECISION NOT NULL,
    "last_updated" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "user_skill_states_pkey" PRIMARY KEY ("user_id","skill_id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL,
    "name" "RoleName" NOT NULL,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "color" VARCHAR(50),
    "hierarchy_level" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "resource" VARCHAR(100) NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "category" VARCHAR(100),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "permission_id" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assigned_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "files" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimetype" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "key" TEXT,
    "hash" TEXT,
    "uploaded_by_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_security_settings" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "two_factor_enabled" BOOLEAN NOT NULL DEFAULT false,
    "two_factor_secret" TEXT,
    "login_notifications" BOOLEAN NOT NULL DEFAULT true,
    "session_timeout" INTEGER NOT NULL DEFAULT 3600,
    "password_last_changed" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailVerificationToken" TEXT,
    "emailVerificationExpires" TIMESTAMP(3),
    "isEmailVerified" BOOLEAN NOT NULL DEFAULT false,
    "backupCodes" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "accept_terms" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "user_security_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_verification_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "deviceId" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_accessed" TIMESTAMP(3),

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "event_type" VARCHAR(100) NOT NULL,
    "description" TEXT NOT NULL,
    "eventData" JSONB,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "severity" VARCHAR(50),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_audits" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "action" VARCHAR(100) NOT NULL,
    "resource" VARCHAR(100) NOT NULL,
    "details" JSONB,
    "is_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT,
    "role" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "security_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_audit_outbox" (
    "id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "login_audit_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_outbox_events" (
    "id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "aggregate_id" TEXT,
    "dedupe_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "locked_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),

    CONSTRAINT "application_outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_categories" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "parent_id" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "course_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "institutions" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "country" VARCHAR(100),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "institutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_programmes" (
    "id" TEXT NOT NULL,
    "institution_id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "code" VARCHAR(50),
    "slug" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academic_programmes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "progression_stages" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "broad_career_stage" VARCHAR(32) NOT NULL,
    "healthcare_field" VARCHAR(80),
    "programme_id" TEXT,
    "institution_id" TEXT,
    "jurisdiction" VARCHAR(100),
    "specialization" VARCHAR(120),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "progression_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_progression_profiles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "stage_id" TEXT NOT NULL,
    "institution_id" TEXT,
    "programme_id" TEXT,
    "specialization" VARCHAR(120),
    "jurisdiction" VARCHAR(100),
    "start_date" TIMESTAMPTZ(6),
    "end_date" TIMESTAMPTZ(6),
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_progression_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "programme_curricula" (
    "id" TEXT NOT NULL,
    "programme_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "status" "CurriculumStatus" NOT NULL DEFAULT 'draft',
    "effective_from" DATE,
    "effective_to" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "programme_curricula_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_years" (
    "id" TEXT NOT NULL,
    "curriculum_id" TEXT NOT NULL,
    "year_number" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,

    CONSTRAINT "academic_years_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "title" VARCHAR(255),
    "code" VARCHAR(50),
    "description" TEXT,
    "difficulty" "CourseDifficulty" NOT NULL DEFAULT 'beginner',
    "status" "CourseStatus" NOT NULL DEFAULT 'draft',
    "content_version" INTEGER NOT NULL DEFAULT 1,
    "category_id" TEXT,
    "institution_id" TEXT,
    "created_by_id" TEXT,
    "estimated_hours" INTEGER DEFAULT 0,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rating" DOUBLE PRECISION DEFAULT 0,
    "price" DOUBLE PRECISION DEFAULT 0,
    "enrollment_count" INTEGER DEFAULT 0,
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "fts" tsvector,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_prerequisites" (
    "course_id" TEXT NOT NULL,
    "prerequisite_id" TEXT NOT NULL,
    "type" "PrerequisiteType" NOT NULL DEFAULT 'required',

    CONSTRAINT "course_prerequisites_pkey" PRIMARY KEY ("course_id","prerequisite_id")
);

-- CreateTable
CREATE TABLE "curriculum_courses" (
    "id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "term" VARCHAR(100),
    "order" INTEGER NOT NULL,
    "is_required" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "curriculum_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "curriculum_course_prerequisites" (
    "curriculum_course_id" TEXT NOT NULL,
    "prerequisite_curriculum_course_id" TEXT NOT NULL,
    "type" "PrerequisiteType" NOT NULL DEFAULT 'required',

    CONSTRAINT "curriculum_course_prerequisites_pkey" PRIMARY KEY ("curriculum_course_id","prerequisite_curriculum_course_id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "order" INTEGER NOT NULL,
    "content" TEXT,
    "estimated_duration" INTEGER,
    "learning_objectives" JSONB,
    "content_version" INTEGER NOT NULL DEFAULT 1,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "course_id" TEXT NOT NULL,
    "estimated_minutes" INTEGER DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "fts" tsvector,
    "slug" VARCHAR(255),

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "topics" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "order" INTEGER NOT NULL,
    "unit_id" TEXT NOT NULL,
    "category_id" TEXT,
    "estimated_minutes" INTEGER DEFAULT 0,
    "quiz_question_count" INTEGER NOT NULL DEFAULT 10,
    "learning_objectives" JSONB,
    "content_version" INTEGER NOT NULL DEFAULT 1,
    "status" "AcademicContentStatus" NOT NULL DEFAULT 'published',
    "parent_topic_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "fts" tsvector,
    "slug" VARCHAR(255),
    "is_mandatory" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "materials" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "type" "MaterialType" NOT NULL,
    "file_id" TEXT,
    "preview_file_id" TEXT,
    "content" TEXT,
    "description" TEXT,
    "category" TEXT,
    "difficulty" DOUBLE PRECISION DEFAULT 0.5,
    "duration" INTEGER DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "AcademicContentStatus" NOT NULL DEFAULT 'published',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "learning_objectives" JSONB,
    "source_citation" TEXT,
    "copyright_holder" TEXT,
    "copyright_license" TEXT,
    "archived_at" TIMESTAMP(3),
    "withdrawn_at" TIMESTAMP(3),
    "metadata" JSONB,
    "course_id" TEXT,
    "unit_id" TEXT,
    "topic_id" TEXT,
    "user_id" TEXT,
    "folder_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "fts" tsvector,

    CONSTRAINT "materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_content_versions" (
    "id" TEXT NOT NULL,
    "entity_type" "AcademicContentEntityType" NOT NULL,
    "entity_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academic_content_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_folders" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "owner_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "material_folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_folder_shares" (
    "folder_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "permission" "MaterialFolderPermission" NOT NULL DEFAULT 'view',
    "shared_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "material_folder_shares_pkey" PRIMARY KEY ("folder_id","user_id")
);

-- CreateTable
CREATE TABLE "academic_content_reviews" (
    "id" TEXT NOT NULL,
    "entity_type" "AcademicContentEntityType" NOT NULL,
    "entity_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "decision" "AcademicReviewDecision" NOT NULL,
    "feedback" TEXT,
    "reviewer_id" TEXT NOT NULL,
    "reviewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academic_content_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_content_reports" (
    "id" TEXT NOT NULL,
    "entity_type" "AcademicContentEntityType" NOT NULL,
    "entity_id" TEXT NOT NULL,
    "material_id" TEXT,
    "reporter_id" TEXT NOT NULL,
    "moderator_id" TEXT,
    "reason" VARCHAR(100) NOT NULL,
    "details" TEXT,
    "status" "AcademicReportStatus" NOT NULL DEFAULT 'open',
    "resolution" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academic_content_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendation_scores" (
    "item_id" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recommendation_scores_pkey" PRIMARY KEY ("item_id")
);

-- CreateTable
CREATE TABLE "material_shares" (
    "id" TEXT NOT NULL,
    "material_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "shared_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "material_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "material_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "view_count" INTEGER NOT NULL DEFAULT 0,
    "download_count" INTEGER NOT NULL DEFAULT 0,
    "last_page" INTEGER,
    "last_occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "is_override" BOOLEAN NOT NULL DEFAULT false,
    "override_reason" TEXT,

    CONSTRAINT "material_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_event_deliveries" (
    "event_id" TEXT NOT NULL,
    "material_event_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "material_event_deliveries_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "xapi_statements" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "material_id" TEXT,
    "verb" TEXT NOT NULL,
    "actor" JSONB,
    "object" JSONB,
    "result" JSONB,
    "context" JSONB,
    "raw" JSONB NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "stored_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "statement_id" TEXT,

    CONSTRAINT "xapi_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_engagements" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "material_id" TEXT NOT NULL,
    "engagement_score" DOUBLE PRECISION NOT NULL,
    "components" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "material_engagements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "topic_progress" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "topic_id" TEXT,
    "material_id" TEXT,
    "unit_id" TEXT,
    "course_id" TEXT,
    "status" "ProgressStatus" NOT NULL DEFAULT 'not_started',
    "progress_percentage" INTEGER NOT NULL DEFAULT 0,
    "time_spent" INTEGER NOT NULL DEFAULT 0,
    "completion_percentage" INTEGER NOT NULL DEFAULT 0,
    "streak_days" INTEGER NOT NULL DEFAULT 0,
    "quiz_scores" JSONB,
    "is_completed" BOOLEAN NOT NULL DEFAULT false,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "last_accessed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "material_version" INTEGER,
    "is_stale" BOOLEAN NOT NULL DEFAULT false,
    "last_studied_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "last_updated" BIGINT NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "topic_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_enrollments" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'active',
    "enrolled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "total_units" INTEGER,
    "completed_units" INTEGER,
    "progress_percentage" DOUBLE PRECISION,
    "last_accessed" TIMESTAMP(3),

    CONSTRAINT "course_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_instructors" (
    "id" TEXT NOT NULL,
    "course_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "course_instructors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_progress" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "assessment_id" TEXT NOT NULL,
    "completion_percentage" INTEGER NOT NULL DEFAULT 0,
    "last_attempted_at" TIMESTAMP(3),
    "total_attempts" INTEGER NOT NULL DEFAULT 0,
    "best_score" DOUBLE PRECISION DEFAULT 0,
    "is_passed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinical_cases" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT NOT NULL,
    "complexity" "CaseComplexity" NOT NULL DEFAULT 'basic',
    "specialty" "CaseSpecialty" NOT NULL DEFAULT 'general',
    "status" "CaseStatus" NOT NULL DEFAULT 'draft',
    "course_id" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "fts" tsvector,

    CONSTRAINT "clinical_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_attempts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "answers" JSONB,
    "feedback" JSONB,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "status" "CaseAttemptStatus" NOT NULL DEFAULT 'in_progress',

    CONSTRAINT "case_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_paths" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "difficulty" "CourseDifficulty" NOT NULL DEFAULT 'beginner',
    "estimated_hours" INTEGER,
    "estimated_duration_weeks" INTEGER,
    "estimated_hours_per_week" INTEGER,
    "analytics" JSONB,
    "milestones_achieved" JSONB,
    "status" "CourseStatus" NOT NULL DEFAULT 'draft',
    "is_template" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "created_by" TEXT,
    "category_id" TEXT,
    "specialization" TEXT,
    "target_career_stages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "target_progression_stages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "healthcare_field" TEXT,
    "programme_id" TEXT,
    "institution_id" TEXT,
    "jurisdiction" TEXT,
    "prerequisites" JSONB,
    "eligibility_metadata" JSONB,
    "examination_id" TEXT,
    "examination_blueprint_id" TEXT,
    "path_type" "LearningPathType" NOT NULL DEFAULT 'STANDARD_STUDY',

    CONSTRAINT "learning_paths_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blueprint_mappings" (
    "id" TEXT NOT NULL,
    "learning_path_id" TEXT NOT NULL,
    "topic_id" TEXT NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "focusContext" "FocusContext" NOT NULL DEFAULT 'THEORY',
    "examination_blueprint_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blueprint_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_path_progress" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "learning_path_id" TEXT NOT NULL,
    "status" "ProgressStatus" NOT NULL DEFAULT 'not_started',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "overall_progress_percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_time_spent_minutes" INTEGER NOT NULL DEFAULT 0,
    "streak_days" INTEGER NOT NULL DEFAULT 0,
    "module_progress" JSONB,
    "phase_progress" JSONB,
    "milestones_achieved" JSONB,
    "analytics" JSONB,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),
    "last_accessed_at" TIMESTAMP(3),
    "last_activity_date" TIMESTAMP(3),

    CONSTRAINT "learning_path_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_path_milestones" (
    "id" TEXT NOT NULL,
    "learning_path_id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "order" INTEGER NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "criteria" JSONB,
    "status" "ProgressStatus" NOT NULL DEFAULT 'not_started',

    CONSTRAINT "learning_path_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_path_phases" (
    "id" TEXT NOT NULL,
    "learning_path_id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "order" INTEGER NOT NULL DEFAULT 1,
    "estimated_weeks" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_path_phases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_path_modules" (
    "id" TEXT NOT NULL,
    "phase_id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "type" "PathModuleType" NOT NULL DEFAULT 'course',
    "resource_id" TEXT NOT NULL,
    "course_id" TEXT,
    "unit_id" TEXT,
    "quiz_id" TEXT,
    "order" INTEGER NOT NULL DEFAULT 1,
    "estimated_minutes" INTEGER,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "unlock_conditions" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_path_modules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_path_phase_progress" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "phase_id" TEXT NOT NULL,
    "status" "ProgressStatus" NOT NULL DEFAULT 'not_started',
    "progress_percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMP(3),
    "last_accessed_at" TIMESTAMP(3),

    CONSTRAINT "learning_path_phase_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_path_module_progress" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "module_id" TEXT NOT NULL,
    "status" "ProgressStatus" NOT NULL DEFAULT 'not_started',
    "progress_percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "time_spent_minutes" INTEGER NOT NULL DEFAULT 0,
    "best_score" DOUBLE PRECISION,
    "completed_at" TIMESTAMP(3),
    "last_accessed_at" TIMESTAMP(3),

    CONSTRAINT "learning_path_module_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_goals" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "source_key" TEXT,
    "courseId" TEXT,
    "title" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "target_date" TIMESTAMP(3),
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "type" TEXT,
    "completed_at" TIMESTAMP(3),
    "start_date" TIMESTAMP(3),
    "category" TEXT,
    "metadata" JSONB,
    "priority" INTEGER DEFAULT 0,
    "streak_count" INTEGER DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "status" "ProgressStatus" NOT NULL DEFAULT 'not_started',
    "lifecycle_status" "GoalLifecycleStatus" NOT NULL DEFAULT 'planned',
    "estimated_remaining_hours" DOUBLE PRECISION,
    "escalation_level" INTEGER NOT NULL DEFAULT 0,
    "last_escalated_at" TIMESTAMP(3),
    "depends_on_goal_id" TEXT,
    "blocked_reason" TEXT,
    "material_id" TEXT,
    "topic_id" TEXT,
    "learning_path_id" TEXT,

    CONSTRAINT "learning_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_goal_progress" (
    "id" TEXT NOT NULL,
    "learning_goal_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "idempotency_key" TEXT,
    "entry_type" TEXT,
    "notes" TEXT,
    "metadata" JSONB,
    "status" "ProgressStatus" NOT NULL DEFAULT 'not_started',
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMP(3),
    "start_date" TIMESTAMP(3),
    "streak_count" INTEGER DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_goal_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_history" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "material_id" TEXT,
    "category" TEXT NOT NULL,
    "type" TEXT,
    "details" TEXT,
    "score" DOUBLE PRECISION,
    "duration" DOUBLE PRECISION,
    "difficulty" DOUBLE PRECISION DEFAULT 0.5,
    "engagement" DOUBLE PRECISION DEFAULT 0,
    "interaction_score" DOUBLE PRECISION DEFAULT 0,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_suggestions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "material_id" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "algorithm" TEXT DEFAULT 'collaborative_filtering',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "learning_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "source_key" TEXT,
    "event_type" VARCHAR(100) NOT NULL,
    "duration" INTEGER,
    "resource_id" TEXT,
    "resource_type" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "study_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_events" (
    "id" TEXT NOT NULL,
    "source_key" TEXT,
    "series_id" TEXT,
    "cancelled_occurrences" JSONB,
    "user_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "type" TEXT,
    "location" TEXT,
    "time_zone" TEXT,
    "instructor" TEXT,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "category" TEXT NOT NULL DEFAULT 'academic',
    "color" TEXT DEFAULT '#6366F1',
    "isRecurring" BOOLEAN NOT NULL DEFAULT false,
    "recurrencePattern" JSONB,
    "reminders" INTEGER[] DEFAULT ARRAY[15, 1440]::INTEGER[],
    "attendees" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB,
    "goal_id" TEXT,
    "study_session_id" TEXT,
    "unit_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "topic_id" TEXT,
    "course_id" TEXT,
    "learning_path_id" TEXT,

    CONSTRAINT "schedule_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_groups" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "StudyGroupType" NOT NULL,
    "privacy" "StudyGroupPrivacy" NOT NULL,
    "max_members" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "next_meeting" TIMESTAMP(3),
    "status" "StudyGroupStatus" NOT NULL,
    "metadata" JSONB,
    "invite_code" TEXT NOT NULL,

    CONSTRAINT "study_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_group_members" (
    "id" TEXT NOT NULL,
    "study_group_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "MemberRole" NOT NULL,
    "status" "MemberStatus" NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "study_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_discussions" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "DiscussionType" NOT NULL,
    "study_group_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "status" "DiscussionStatus" NOT NULL,
    "metadata" JSONB,

    CONSTRAINT "group_discussions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discussion_messages" (
    "id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "type" "MessageType" NOT NULL,
    "discussion_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "reply_to_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "metadata" JSONB,

    CONSTRAINT "discussion_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "topic_id" TEXT,
    "material_id" TEXT,
    "start_time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "end_time" TIMESTAMP(3),
    "duration" INTEGER,
    "focus_score" INTEGER NOT NULL DEFAULT 0,
    "activities" JSONB,
    "notes" TEXT,
    "metadata" JSONB,
    "is_valid" BOOLEAN NOT NULL DEFAULT true,
    "invalid_reason" TEXT,
    "learning_gain" DOUBLE PRECISION,
    "quiz_attempt_ids" TEXT[],

    CONSTRAINT "study_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "topic" VARCHAR(100),
    "context" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "role" "MessageRole" NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_conversations" (
    "id" TEXT NOT NULL,
    "pair_key" VARCHAR(73) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "direct_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "direct_conversation_participants" (
    "conversation_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "last_read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "direct_conversation_participants_pkey" PRIMARY KEY ("conversation_id","user_id")
);

-- CreateTable
CREATE TABLE "direct_messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "direct_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "source_key" TEXT,
    "message" TEXT NOT NULL,
    "type" VARCHAR(50),
    "read" BOOLEAN NOT NULL DEFAULT false,
    "priority" "NotificationPriority" NOT NULL DEFAULT 'low',
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "throttled" BOOLEAN NOT NULL DEFAULT false,
    "sent_via_push" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "endpoint" VARCHAR(2048) NOT NULL,
    "p256dh" VARCHAR(256) NOT NULL,
    "auth" VARCHAR(256) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weekly_digests" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "week_start_date" TIMESTAMP(3) NOT NULL,
    "week_end_date" TIMESTAMP(3) NOT NULL,
    "status" "DigestStatus" NOT NULL DEFAULT 'pending',
    "content" JSONB NOT NULL,
    "is_sent" BOOLEAN NOT NULL DEFAULT false,
    "sent_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "weekly_digests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cpd_cycles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "required_points" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cpd_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cpd_activities" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "activity_date" TIMESTAMP(3) NOT NULL,
    "activity_type" "CPDActivityType" NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "material_id" TEXT,
    "cycle_id" TEXT,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cpd_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_relations" (
    "id" TEXT NOT NULL,
    "source_unit_id" TEXT NOT NULL,
    "target_unit_id" TEXT NOT NULL,
    "relation_type" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "algorithm" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "unit_relations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_interactions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "interaction_type" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_interactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recommendations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "recommended_unit_id" TEXT NOT NULL,
    "source_unit_id" TEXT,
    "score" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "algorithm" TEXT NOT NULL,
    "is_dismissed" BOOLEAN NOT NULL DEFAULT false,
    "is_engaged" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ml_models" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "training_data_path" TEXT,
    "metrics" JSONB,
    "trained_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_evaluated_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ml_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubrics" (
    "id" TEXT NOT NULL,
    "quiz_id" TEXT NOT NULL,
    "criteria" JSONB NOT NULL,
    "weights" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rubrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deadlines" (
    "id" TEXT NOT NULL,
    "source_key" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "due_date" TIMESTAMP(3) NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "priority" VARCHAR(50),
    "course_id" TEXT,
    "unit_id" TEXT,
    "user_id" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deadlines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_plan_approvals" (
    "id" TEXT NOT NULL,
    "proposal_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL,
    "scope_id" TEXT NOT NULL,
    "items_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academic_plan_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_learning_analytics" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "totalStudyTime" INTEGER NOT NULL DEFAULT 0,
    "averageSessionLength" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "completionRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "averageScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "streak_days" INTEGER NOT NULL DEFAULT 0,
    "longest_streak" INTEGER NOT NULL DEFAULT 0,
    "strongestSubjects" TEXT[],
    "weakestSubjects" TEXT[],
    "predictedSuccessRate" DOUBLE PRECISION,
    "recommendedStudyTime" DOUBLE PRECISION,
    "personalizedTips" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_learning_analytics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "badges" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "image_url" VARCHAR(2048),
    "criteria" JSONB,
    "tier" VARCHAR(50),
    "points" INTEGER NOT NULL DEFAULT 0,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "badges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_badges" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "badge_id" TEXT NOT NULL,
    "awarded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "user_badges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_analytics" (
    "id" TEXT NOT NULL,
    "total_users" INTEGER NOT NULL DEFAULT 0,
    "active_users" INTEGER NOT NULL DEFAULT 0,
    "total_courses" INTEGER NOT NULL DEFAULT 0,
    "total_enrollments" INTEGER NOT NULL DEFAULT 0,
    "metrics" JSONB,
    "meta" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_analytics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_completions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "completed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "score" DOUBLE PRECISION,
    "feedback" TEXT,

    CONSTRAINT "unit_completions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_mappings" (
    "id" TEXT NOT NULL,
    "topic_id" TEXT NOT NULL,
    "exam_type" "ExamType" NOT NULL,
    "correlation" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "exam_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_flags" (
    "id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "issueType" VARCHAR(50) NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_moderation_cases" (
    "id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "status" "QuestionModerationStatus" NOT NULL DEFAULT 'open',
    "assigned_moderator_id" TEXT,
    "resolution" VARCHAR(50),
    "resolution_note" TEXT,
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "question_moderation_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_moderation_events" (
    "id" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "action" VARCHAR(30) NOT NULL,
    "from_status" "QuestionModerationStatus",
    "to_status" "QuestionModerationStatus" NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_moderation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prediction_audits" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "prediction_type" VARCHAR(100) NOT NULL,
    "prediction" DOUBLE PRECISION NOT NULL,
    "confidence" DOUBLE PRECISION,
    "explanation" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prediction_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prediction_validations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "topic_id" TEXT,
    "prediction_date" TIMESTAMP(3) NOT NULL,
    "predicted_score" DOUBLE PRECISION NOT NULL,
    "actual_score" DOUBLE PRECISION,
    "outcome_attempt_id" TEXT,
    "actual_passed" BOOLEAN,
    "actual_outcome_date" TIMESTAMP(3),
    "feature_snapshot" JSONB,
    "feature_schema_version" VARCHAR(80),
    "precision" DOUBLE PRECISION,
    "recall" DOUBLE PRECISION,
    "is_calibrated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prediction_validations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intervention_experiments" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "control_group" VARCHAR(100) NOT NULL DEFAULT 'descriptive',
    "treatment_group" VARCHAR(100) NOT NULL DEFAULT 'prescriptive',
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "metrics" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intervention_experiments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "experiment_assignments" (
    "id" TEXT NOT NULL,
    "experiment_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "group" VARCHAR(50) NOT NULL,
    "outcomes" JSONB,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "experiment_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_trajectories" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "topic_id" TEXT NOT NULL,
    "p_known" DOUBLE PRECISION NOT NULL,
    "trend" VARCHAR(20) NOT NULL DEFAULT 'stable',
    "snapshot_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skill_trajectories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "instructor_overrides" (
    "id" TEXT NOT NULL,
    "instructor_id" TEXT NOT NULL,
    "question_id" TEXT NOT NULL,
    "action" VARCHAR(50) NOT NULL,
    "reason" TEXT,
    "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instructor_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_overrides" (
    "id" TEXT NOT NULL,
    "instructor_id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "topic_id" TEXT NOT NULL,
    "action" VARCHAR(50) NOT NULL,
    "reason" TEXT,
    "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_logs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "resource_type" VARCHAR(50) NOT NULL,
    "resource_id" TEXT NOT NULL,
    "conflict_type" VARCHAR(50),
    "resolution" VARCHAR(50),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "global_search_index" (
    "id" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "content" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "fts" tsvector,

    CONSTRAINT "global_search_index_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medical_synonyms" (
    "id" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "synonyms" TEXT[],
    "category" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "medical_synonyms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "topic_id" TEXT NOT NULL,
    "material_id" TEXT,
    "type" "NoteType" NOT NULL DEFAULT 'student',
    "content" TEXT NOT NULL,
    "linked_quiz_ids" TEXT[],
    "linked_concept_ids" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_updated_at" TIMESTAMP(3) NOT NULL,
    "is_stale" BOOLEAN NOT NULL DEFAULT false,
    "staled_at" TIMESTAMP(3),

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note_versions" (
    "id" TEXT NOT NULL,
    "note_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "note_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "questions_course_id_idx" ON "questions"("course_id");

-- CreateIndex
CREATE INDEX "questions_unit_id_idx" ON "questions"("unit_id");

-- CreateIndex
CREATE INDEX "questions_topic_ids_gin_idx" ON "questions" USING GIN ("topic_ids");

-- CreateIndex
CREATE INDEX "questions_category_idx" ON "questions"("category");

-- CreateIndex
CREATE INDEX "questions_type_idx" ON "questions"("type");

-- CreateIndex
CREATE INDEX "questions_difficulty_idx" ON "questions"("difficulty");

-- CreateIndex
CREATE INDEX "question_topics_topic_id_idx" ON "question_topics"("topic_id");

-- CreateIndex
CREATE INDEX "question_versions_question_id_status_idx" ON "question_versions"("question_id", "status");

-- CreateIndex
CREATE INDEX "question_versions_status_published_at_idx" ON "question_versions"("status", "published_at");

-- CreateIndex
CREATE UNIQUE INDEX "question_versions_question_id_version_key" ON "question_versions"("question_id", "version");

-- CreateIndex
CREATE INDEX "question_audit_events_question_id_created_at_idx" ON "question_audit_events"("question_id", "created_at");

-- CreateIndex
CREATE INDEX "question_audit_events_actor_id_created_at_idx" ON "question_audit_events"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "question_audit_events_action_created_at_idx" ON "question_audit_events"("action", "created_at");

-- CreateIndex
CREATE INDEX "question_options_question_id_idx" ON "question_options"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_activities_source_key_key" ON "user_activities"("source_key");

-- CreateIndex
CREATE INDEX "user_activities_user_id_idx" ON "user_activities"("user_id");

-- CreateIndex
CREATE INDEX "user_activities_type_idx" ON "user_activities"("type");

-- CreateIndex
CREATE INDEX "user_activities_user_id_created_at_idx" ON "user_activities"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "offline_practice_attempts_user_id_created_at_idx" ON "offline_practice_attempts"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "offline_practice_attempts_topic_id_idx" ON "offline_practice_attempts"("topic_id");

-- CreateIndex
CREATE INDEX "analytics_events_user_id_timestamp_idx" ON "analytics_events"("user_id", "timestamp");

-- CreateIndex
CREATE INDEX "analytics_events_event_type_idx" ON "analytics_events"("event_type");

-- CreateIndex
CREATE INDEX "unit_accesses_user_id_idx" ON "unit_accesses"("user_id");

-- CreateIndex
CREATE INDEX "unit_accesses_unit_id_idx" ON "unit_accesses"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "quizzes_topic_practice_for_id_key" ON "quizzes"("topic_practice_for_id");

-- CreateIndex
CREATE INDEX "quizzes_unit_id_idx" ON "quizzes"("unit_id");

-- CreateIndex
CREATE INDEX "quizzes_topic_id_idx" ON "quizzes"("topic_id");

-- CreateIndex
CREATE INDEX "quizzes_category_id_idx" ON "quizzes"("category_id");

-- CreateIndex
CREATE INDEX "quizzes_created_by_idx" ON "quizzes"("created_by");

-- CreateIndex
CREATE INDEX "quizzes_fts_idx" ON "quizzes" USING GIN ("fts");

-- CreateIndex
CREATE INDEX "quizzes_title_idx" ON "quizzes"("title");

-- CreateIndex
CREATE INDEX "auto_generated_quizzes_user_id_idx" ON "auto_generated_quizzes"("user_id");

-- CreateIndex
CREATE INDEX "auto_generated_quizzes_detected_at_idx" ON "auto_generated_quizzes"("detected_at");

-- CreateIndex
CREATE INDEX "auto_generated_quizzes_completed_at_idx" ON "auto_generated_quizzes"("completed_at");

-- CreateIndex
CREATE INDEX "auto_generated_quizzes_risk_level_idx" ON "auto_generated_quizzes"("risk_level");

-- CreateIndex
CREATE UNIQUE INDEX "auto_generated_quizzes_user_id_quiz_id_key" ON "auto_generated_quizzes"("user_id", "quiz_id");

-- CreateIndex
CREATE INDEX "quiz_questions_quiz_id_idx" ON "quiz_questions"("quiz_id");

-- CreateIndex
CREATE INDEX "quiz_questions_question_id_idx" ON "quiz_questions"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_questions_quiz_id_question_id_key" ON "quiz_questions"("quiz_id", "question_id");

-- CreateIndex
CREATE INDEX "quiz_attempts_user_id_idx" ON "quiz_attempts"("user_id");

-- CreateIndex
CREATE INDEX "quiz_attempts_quiz_id_idx" ON "quiz_attempts"("quiz_id");

-- CreateIndex
CREATE INDEX "quiz_attempts_started_at_idx" ON "quiz_attempts"("started_at");

-- CreateIndex
CREATE INDEX "quiz_attempts_completed_at_idx" ON "quiz_attempts"("completed_at");

-- CreateIndex
CREATE INDEX "quiz_attempts_user_id_completed_at_idx" ON "quiz_attempts"("user_id", "completed_at");

-- CreateIndex
CREATE UNIQUE INDEX "exam_papers_quiz_id_key" ON "exam_papers"("quiz_id");

-- CreateIndex
CREATE INDEX "exam_papers_paper_type_idx" ON "exam_papers"("paper_type");

-- CreateIndex
CREATE INDEX "exam_papers_course_id_idx" ON "exam_papers"("course_id");

-- CreateIndex
CREATE INDEX "exam_papers_unit_id_idx" ON "exam_papers"("unit_id");

-- CreateIndex
CREATE INDEX "exam_papers_institution_id_idx" ON "exam_papers"("institution_id");

-- CreateIndex
CREATE INDEX "exam_papers_exam_year_idx" ON "exam_papers"("exam_year");

-- CreateIndex
CREATE INDEX "exam_papers_status_idx" ON "exam_papers"("status");

-- CreateIndex
CREATE UNIQUE INDEX "examination_definitions_code_key" ON "examination_definitions"("code");

-- CreateIndex
CREATE INDEX "examination_definitions_healthcare_field_idx" ON "examination_definitions"("healthcare_field");

-- CreateIndex
CREATE INDEX "examination_definitions_jurisdiction_idx" ON "examination_definitions"("jurisdiction");

-- CreateIndex
CREATE INDEX "examination_definitions_category_idx" ON "examination_definitions"("category");

-- CreateIndex
CREATE INDEX "examination_definitions_progression_stage_idx" ON "examination_definitions"("progression_stage");

-- CreateIndex
CREATE INDEX "examination_definitions_is_active_idx" ON "examination_definitions"("is_active");

-- CreateIndex
CREATE INDEX "examination_blueprints_examination_id_status_idx" ON "examination_blueprints"("examination_id", "status");

-- CreateIndex
CREATE INDEX "examination_blueprints_effective_from_effective_to_idx" ON "examination_blueprints"("effective_from", "effective_to");

-- CreateIndex
CREATE UNIQUE INDEX "examination_blueprints_examination_id_version_key" ON "examination_blueprints"("examination_id", "version");

-- CreateIndex
CREATE INDEX "user_responses_user_id_idx" ON "user_responses"("user_id");

-- CreateIndex
CREATE INDEX "user_responses_question_id_idx" ON "user_responses"("question_id");

-- CreateIndex
CREATE INDEX "user_responses_user_id_question_id_created_at_idx" ON "user_responses"("user_id", "question_id", "created_at");

-- CreateIndex
CREATE INDEX "user_responses_attempt_id_idx" ON "user_responses"("attempt_id");

-- CreateIndex
CREATE UNIQUE INDEX "flashcards_question_id_key" ON "flashcards"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "flashcard_results_source_key_key" ON "flashcard_results"("source_key");

-- CreateIndex
CREATE INDEX "flashcard_results_user_id_attempted_at_idx" ON "flashcard_results"("user_id", "attempted_at");

-- CreateIndex
CREATE INDEX "flashcard_results_user_id_flashcard_id_attempted_at_idx" ON "flashcard_results"("user_id", "flashcard_id", "attempted_at");

-- CreateIndex
CREATE INDEX "user_flashcard_progress_user_id_idx" ON "user_flashcard_progress"("user_id");

-- CreateIndex
CREATE INDEX "user_flashcard_progress_flashcard_id_idx" ON "user_flashcard_progress"("flashcard_id");

-- CreateIndex
CREATE INDEX "user_flashcard_progress_next_review_idx" ON "user_flashcard_progress"("next_review");

-- CreateIndex
CREATE UNIQUE INDEX "user_flashcard_progress_user_id_flashcard_id_key" ON "user_flashcard_progress"("user_id", "flashcard_id");

-- CreateIndex
CREATE INDEX "flashcard_review_sessions_user_id_status_idx" ON "flashcard_review_sessions"("user_id", "status");

-- CreateIndex
CREATE INDEX "flashcard_review_sessions_user_id_started_at_idx" ON "flashcard_review_sessions"("user_id", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE INDEX "users_created_at_idx" ON "users"("created_at");

-- CreateIndex
CREATE INDEX "users_fts_idx" ON "users" USING GIN ("fts");

-- CreateIndex
CREATE UNIQUE INDEX "google_drive_connections_user_id_key" ON "google_drive_connections"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");

-- CreateIndex
CREATE INDEX "roles_is_system_idx" ON "roles"("is_system");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_name_key" ON "permissions"("name");

-- CreateIndex
CREATE INDEX "permissions_resource_action_idx" ON "permissions"("resource", "action");

-- CreateIndex
CREATE UNIQUE INDEX "role_permissions_role_id_permission_id_key" ON "role_permissions"("role_id", "permission_id");

-- CreateIndex
CREATE INDEX "user_roles_role_id_idx" ON "user_roles"("role_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_user_id_role_id_key" ON "user_roles"("user_id", "role_id");

-- CreateIndex
CREATE INDEX "files_hash_idx" ON "files"("hash");

-- CreateIndex
CREATE INDEX "files_uploaded_by_id_idx" ON "files"("uploaded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_security_settings_user_id_key" ON "user_security_settings"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_verification_tokens_user_id_key" ON "email_verification_tokens"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_verification_tokens_token_hash_key" ON "email_verification_tokens"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_user_id_key" ON "password_reset_tokens"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_token_hash_key" ON "user_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "user_sessions_user_id_idx" ON "user_sessions"("user_id");

-- CreateIndex
CREATE INDEX "user_sessions_expires_at_idx" ON "user_sessions"("expires_at");

-- CreateIndex
CREATE INDEX "security_events_user_id_idx" ON "security_events"("user_id");

-- CreateIndex
CREATE INDEX "security_events_event_type_idx" ON "security_events"("event_type");

-- CreateIndex
CREATE INDEX "security_events_created_at_idx" ON "security_events"("created_at");

-- CreateIndex
CREATE INDEX "security_audits_user_id_idx" ON "security_audits"("user_id");

-- CreateIndex
CREATE INDEX "security_audits_action_idx" ON "security_audits"("action");

-- CreateIndex
CREATE INDEX "security_audits_created_at_idx" ON "security_audits"("created_at");

-- CreateIndex
CREATE INDEX "login_audit_outbox_available_at_created_at_idx" ON "login_audit_outbox"("available_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "application_outbox_events_dedupe_key_key" ON "application_outbox_events"("dedupe_key");

-- CreateIndex
CREATE INDEX "application_outbox_events_processed_at_available_at_created_idx" ON "application_outbox_events"("processed_at", "available_at", "created_at");

-- CreateIndex
CREATE INDEX "application_outbox_events_failed_at_processed_at_available__idx" ON "application_outbox_events"("failed_at", "processed_at", "available_at");

-- CreateIndex
CREATE UNIQUE INDEX "course_categories_slug_key" ON "course_categories"("slug");

-- CreateIndex
CREATE INDEX "course_categories_parent_id_idx" ON "course_categories"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "institutions_slug_key" ON "institutions"("slug");

-- CreateIndex
CREATE INDEX "academic_programmes_institution_id_idx" ON "academic_programmes"("institution_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_programmes_institution_id_slug_key" ON "academic_programmes"("institution_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "academic_programmes_institution_id_code_key" ON "academic_programmes"("institution_id", "code");

-- CreateIndex
CREATE INDEX "progression_stages_broad_career_stage_idx" ON "progression_stages"("broad_career_stage");

-- CreateIndex
CREATE INDEX "progression_stages_healthcare_field_idx" ON "progression_stages"("healthcare_field");

-- CreateIndex
CREATE INDEX "progression_stages_programme_id_idx" ON "progression_stages"("programme_id");

-- CreateIndex
CREATE INDEX "progression_stages_institution_id_idx" ON "progression_stages"("institution_id");

-- CreateIndex
CREATE UNIQUE INDEX "progression_stages_code_healthcare_field_institution_id_key" ON "progression_stages"("code", "healthcare_field", "institution_id");

-- CreateIndex
CREATE INDEX "user_progression_profiles_user_id_is_primary_idx" ON "user_progression_profiles"("user_id", "is_primary");

-- CreateIndex
CREATE INDEX "user_progression_profiles_stage_id_idx" ON "user_progression_profiles"("stage_id");

-- CreateIndex
CREATE INDEX "programme_curricula_programme_id_status_idx" ON "programme_curricula"("programme_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "programme_curricula_programme_id_version_key" ON "programme_curricula"("programme_id", "version");

-- CreateIndex
CREATE INDEX "academic_years_curriculum_id_idx" ON "academic_years"("curriculum_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_years_curriculum_id_year_number_key" ON "academic_years"("curriculum_id", "year_number");

-- CreateIndex
CREATE UNIQUE INDEX "courses_code_key" ON "courses"("code");

-- CreateIndex
CREATE INDEX "courses_category_id_idx" ON "courses"("category_id");

-- CreateIndex
CREATE INDEX "courses_institution_id_idx" ON "courses"("institution_id");

-- CreateIndex
CREATE INDEX "courses_name_idx" ON "courses"("name");

-- CreateIndex
CREATE INDEX "courses_status_idx" ON "courses"("status");

-- CreateIndex
CREATE INDEX "courses_fts_idx" ON "courses" USING GIN ("fts");

-- CreateIndex
CREATE INDEX "courses_difficulty_idx" ON "courses"("difficulty");

-- CreateIndex
CREATE INDEX "courses_title_idx" ON "courses"("title");

-- CreateIndex
CREATE INDEX "curriculum_courses_course_id_idx" ON "curriculum_courses"("course_id");

-- CreateIndex
CREATE UNIQUE INDEX "curriculum_courses_academic_year_id_course_id_key" ON "curriculum_courses"("academic_year_id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "curriculum_courses_academic_year_id_order_key" ON "curriculum_courses"("academic_year_id", "order");

-- CreateIndex
CREATE INDEX "curriculum_course_prerequisites_prerequisite_curriculum_cou_idx" ON "curriculum_course_prerequisites"("prerequisite_curriculum_course_id");

-- CreateIndex
CREATE INDEX "units_course_id_idx" ON "units"("course_id");

-- CreateIndex
CREATE INDEX "units_fts_idx" ON "units" USING GIN ("fts");

-- CreateIndex
CREATE INDEX "units_name_idx" ON "units"("name");

-- CreateIndex
CREATE INDEX "units_title_idx" ON "units"("title");

-- CreateIndex
CREATE UNIQUE INDEX "units_course_id_order_key" ON "units"("course_id", "order");

-- CreateIndex
CREATE UNIQUE INDEX "units_course_id_slug_key" ON "units"("course_id", "slug");

-- CreateIndex
CREATE INDEX "topics_unit_id_idx" ON "topics"("unit_id");

-- CreateIndex
CREATE INDEX "topics_parent_topic_id_idx" ON "topics"("parent_topic_id");

-- CreateIndex
CREATE INDEX "topics_category_id_idx" ON "topics"("category_id");

-- CreateIndex
CREATE INDEX "topics_fts_idx" ON "topics" USING GIN ("fts");

-- CreateIndex
CREATE INDEX "topics_name_idx" ON "topics"("name");

-- CreateIndex
CREATE UNIQUE INDEX "topics_unit_id_order_key" ON "topics"("unit_id", "order");

-- CreateIndex
CREATE UNIQUE INDEX "topics_unit_id_slug_key" ON "topics"("unit_id", "slug");

-- CreateIndex
CREATE INDEX "materials_file_id_idx" ON "materials"("file_id");

-- CreateIndex
CREATE INDEX "materials_course_id_idx" ON "materials"("course_id");

-- CreateIndex
CREATE INDEX "materials_unit_id_idx" ON "materials"("unit_id");

-- CreateIndex
CREATE INDEX "materials_topic_id_idx" ON "materials"("topic_id");

-- CreateIndex
CREATE INDEX "materials_type_idx" ON "materials"("type");

-- CreateIndex
CREATE INDEX "materials_user_id_idx" ON "materials"("user_id");

-- CreateIndex
CREATE INDEX "materials_folder_id_idx" ON "materials"("folder_id");

-- CreateIndex
CREATE INDEX "materials_fts_idx" ON "materials" USING GIN ("fts");

-- CreateIndex
CREATE INDEX "materials_title_idx" ON "materials"("title");

-- CreateIndex
CREATE INDEX "academic_content_versions_entity_type_entity_id_created_at_idx" ON "academic_content_versions"("entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "academic_content_versions_entity_type_entity_id_version_key" ON "academic_content_versions"("entity_type", "entity_id", "version");

-- CreateIndex
CREATE INDEX "material_folders_owner_id_idx" ON "material_folders"("owner_id");

-- CreateIndex
CREATE INDEX "material_folders_parent_id_idx" ON "material_folders"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "material_folders_owner_id_parent_id_name_key" ON "material_folders"("owner_id", "parent_id", "name");

-- CreateIndex
CREATE INDEX "material_folder_shares_user_id_idx" ON "material_folder_shares"("user_id");

-- CreateIndex
CREATE INDEX "academic_content_reviews_entity_type_entity_id_version_idx" ON "academic_content_reviews"("entity_type", "entity_id", "version");

-- CreateIndex
CREATE INDEX "academic_content_reviews_reviewer_id_reviewed_at_idx" ON "academic_content_reviews"("reviewer_id", "reviewed_at");

-- CreateIndex
CREATE INDEX "academic_content_reports_entity_type_entity_id_status_idx" ON "academic_content_reports"("entity_type", "entity_id", "status");

-- CreateIndex
CREATE INDEX "academic_content_reports_reporter_id_created_at_idx" ON "academic_content_reports"("reporter_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "material_shares_material_id_user_id_key" ON "material_shares"("material_id", "user_id");

-- CreateIndex
CREATE INDEX "material_events_user_id_idx" ON "material_events"("user_id");

-- CreateIndex
CREATE INDEX "material_events_material_id_idx" ON "material_events"("material_id");

-- CreateIndex
CREATE INDEX "material_events_event_type_idx" ON "material_events"("event_type");

-- CreateIndex
CREATE INDEX "material_events_created_at_idx" ON "material_events"("created_at");

-- CreateIndex
CREATE INDEX "material_events_is_override_idx" ON "material_events"("is_override");

-- CreateIndex
CREATE UNIQUE INDEX "material_events_user_id_material_id_event_type_key" ON "material_events"("user_id", "material_id", "event_type");

-- CreateIndex
CREATE INDEX "material_event_deliveries_material_event_id_created_at_idx" ON "material_event_deliveries"("material_event_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "xapi_statements_statement_id_key" ON "xapi_statements"("statement_id");

-- CreateIndex
CREATE INDEX "xapi_statements_user_id_idx" ON "xapi_statements"("user_id");

-- CreateIndex
CREATE INDEX "xapi_statements_material_id_idx" ON "xapi_statements"("material_id");

-- CreateIndex
CREATE INDEX "xapi_statements_verb_idx" ON "xapi_statements"("verb");

-- CreateIndex
CREATE INDEX "xapi_statements_occurred_at_idx" ON "xapi_statements"("occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "material_engagements_user_id_material_id_key" ON "material_engagements"("user_id", "material_id");

-- CreateIndex
CREATE INDEX "topic_progress_topic_id_idx" ON "topic_progress"("topic_id");

-- CreateIndex
CREATE INDEX "topic_progress_material_id_idx" ON "topic_progress"("material_id");

-- CreateIndex
CREATE INDEX "topic_progress_course_id_idx" ON "topic_progress"("course_id");

-- CreateIndex
CREATE INDEX "topic_progress_unit_id_idx" ON "topic_progress"("unit_id");

-- CreateIndex
CREATE INDEX "topic_progress_status_idx" ON "topic_progress"("status");

-- CreateIndex
CREATE INDEX "topic_progress_last_accessed_at_idx" ON "topic_progress"("last_accessed_at");

-- CreateIndex
CREATE INDEX "topic_progress_user_id_status_idx" ON "topic_progress"("user_id", "status");

-- CreateIndex
CREATE INDEX "topic_progress_user_id_last_updated_idx" ON "topic_progress"("user_id", "last_updated");

-- CreateIndex
CREATE UNIQUE INDEX "topic_progress_user_id_topic_id_material_id_unit_id_course__key" ON "topic_progress"("user_id", "topic_id", "material_id", "unit_id", "course_id");

-- CreateIndex
CREATE INDEX "course_enrollments_course_id_idx" ON "course_enrollments"("course_id");

-- CreateIndex
CREATE INDEX "course_enrollments_status_idx" ON "course_enrollments"("status");

-- CreateIndex
CREATE UNIQUE INDEX "course_enrollments_user_id_course_id_key" ON "course_enrollments"("user_id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_instructors_course_id_user_id_key" ON "course_instructors"("course_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_progress_user_id_assessment_id_key" ON "assessment_progress"("user_id", "assessment_id");

-- CreateIndex
CREATE INDEX "clinical_cases_course_id_idx" ON "clinical_cases"("course_id");

-- CreateIndex
CREATE INDEX "clinical_cases_specialty_idx" ON "clinical_cases"("specialty");

-- CreateIndex
CREATE INDEX "clinical_cases_complexity_idx" ON "clinical_cases"("complexity");

-- CreateIndex
CREATE INDEX "clinical_cases_status_idx" ON "clinical_cases"("status");

-- CreateIndex
CREATE INDEX "clinical_cases_fts_idx" ON "clinical_cases" USING GIN ("fts");

-- CreateIndex
CREATE INDEX "clinical_cases_title_idx" ON "clinical_cases"("title");

-- CreateIndex
CREATE INDEX "case_attempts_user_id_idx" ON "case_attempts"("user_id");

-- CreateIndex
CREATE INDEX "case_attempts_case_id_idx" ON "case_attempts"("case_id");

-- CreateIndex
CREATE INDEX "case_attempts_completed_idx" ON "case_attempts"("completed");

-- CreateIndex
CREATE INDEX "case_attempts_status_idx" ON "case_attempts"("status");

-- CreateIndex
CREATE INDEX "learning_paths_difficulty_idx" ON "learning_paths"("difficulty");

-- CreateIndex
CREATE INDEX "learning_paths_is_template_idx" ON "learning_paths"("is_template");

-- CreateIndex
CREATE INDEX "learning_paths_status_idx" ON "learning_paths"("status");

-- CreateIndex
CREATE INDEX "learning_paths_category_id_idx" ON "learning_paths"("category_id");

-- CreateIndex
CREATE INDEX "learning_paths_path_type_idx" ON "learning_paths"("path_type");

-- CreateIndex
CREATE INDEX "blueprint_mappings_learning_path_id_idx" ON "blueprint_mappings"("learning_path_id");

-- CreateIndex
CREATE INDEX "blueprint_mappings_topic_id_idx" ON "blueprint_mappings"("topic_id");

-- CreateIndex
CREATE UNIQUE INDEX "blueprint_mappings_learning_path_id_topic_id_key" ON "blueprint_mappings"("learning_path_id", "topic_id");

-- CreateIndex
CREATE INDEX "learning_path_progress_user_id_idx" ON "learning_path_progress"("user_id");

-- CreateIndex
CREATE INDEX "learning_path_progress_learning_path_id_idx" ON "learning_path_progress"("learning_path_id");

-- CreateIndex
CREATE INDEX "learning_path_progress_status_idx" ON "learning_path_progress"("status");

-- CreateIndex
CREATE INDEX "learning_path_progress_user_id_last_accessed_at_idx" ON "learning_path_progress"("user_id", "last_accessed_at");

-- CreateIndex
CREATE UNIQUE INDEX "learning_path_progress_user_id_learning_path_id_key" ON "learning_path_progress"("user_id", "learning_path_id");

-- CreateIndex
CREATE INDEX "learning_path_milestones_learning_path_id_idx" ON "learning_path_milestones"("learning_path_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_path_milestones_learning_path_id_order_key" ON "learning_path_milestones"("learning_path_id", "order");

-- CreateIndex
CREATE INDEX "learning_path_phases_learning_path_id_idx" ON "learning_path_phases"("learning_path_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_path_phases_learning_path_id_order_key" ON "learning_path_phases"("learning_path_id", "order");

-- CreateIndex
CREATE INDEX "learning_path_modules_phase_id_idx" ON "learning_path_modules"("phase_id");

-- CreateIndex
CREATE INDEX "learning_path_modules_course_id_idx" ON "learning_path_modules"("course_id");

-- CreateIndex
CREATE INDEX "learning_path_modules_unit_id_idx" ON "learning_path_modules"("unit_id");

-- CreateIndex
CREATE INDEX "learning_path_modules_quiz_id_idx" ON "learning_path_modules"("quiz_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_path_modules_phase_id_order_key" ON "learning_path_modules"("phase_id", "order");

-- CreateIndex
CREATE INDEX "learning_path_phase_progress_user_id_idx" ON "learning_path_phase_progress"("user_id");

-- CreateIndex
CREATE INDEX "learning_path_phase_progress_phase_id_idx" ON "learning_path_phase_progress"("phase_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_path_phase_progress_user_id_phase_id_key" ON "learning_path_phase_progress"("user_id", "phase_id");

-- CreateIndex
CREATE INDEX "learning_path_module_progress_user_id_idx" ON "learning_path_module_progress"("user_id");

-- CreateIndex
CREATE INDEX "learning_path_module_progress_module_id_idx" ON "learning_path_module_progress"("module_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_path_module_progress_user_id_module_id_key" ON "learning_path_module_progress"("user_id", "module_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_goals_source_key_key" ON "learning_goals"("source_key");

-- CreateIndex
CREATE INDEX "learning_goals_user_id_idx" ON "learning_goals"("user_id");

-- CreateIndex
CREATE INDEX "learning_goals_status_idx" ON "learning_goals"("status");

-- CreateIndex
CREATE INDEX "learning_goals_courseId_idx" ON "learning_goals"("courseId");

-- CreateIndex
CREATE INDEX "learning_goals_user_id_target_date_priority_idx" ON "learning_goals"("user_id", "target_date", "priority");

-- CreateIndex
CREATE INDEX "learning_goals_user_id_status_target_date_priority_idx" ON "learning_goals"("user_id", "status", "target_date", "priority");

-- CreateIndex
CREATE INDEX "learning_goals_depends_on_goal_id_idx" ON "learning_goals"("depends_on_goal_id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_goal_progress_idempotency_key_key" ON "learning_goal_progress"("idempotency_key");

-- CreateIndex
CREATE INDEX "learning_goal_progress_learning_goal_id_idx" ON "learning_goal_progress"("learning_goal_id");

-- CreateIndex
CREATE INDEX "learning_goal_progress_user_id_idx" ON "learning_goal_progress"("user_id");

-- CreateIndex
CREATE INDEX "learning_goal_progress_status_idx" ON "learning_goal_progress"("status");

-- CreateIndex
CREATE INDEX "learning_history_user_id_idx" ON "learning_history"("user_id");

-- CreateIndex
CREATE INDEX "learning_history_material_id_idx" ON "learning_history"("material_id");

-- CreateIndex
CREATE INDEX "learning_history_timestamp_idx" ON "learning_history"("timestamp");

-- CreateIndex
CREATE INDEX "learning_history_category_idx" ON "learning_history"("category");

-- CreateIndex
CREATE INDEX "learning_suggestions_user_id_idx" ON "learning_suggestions"("user_id");

-- CreateIndex
CREATE INDEX "learning_suggestions_material_id_idx" ON "learning_suggestions"("material_id");

-- CreateIndex
CREATE INDEX "learning_suggestions_score_idx" ON "learning_suggestions"("score");

-- CreateIndex
CREATE UNIQUE INDEX "study_events_source_key_key" ON "study_events"("source_key");

-- CreateIndex
CREATE INDEX "study_events_user_id_idx" ON "study_events"("user_id");

-- CreateIndex
CREATE INDEX "study_events_resource_id_idx" ON "study_events"("resource_id");

-- CreateIndex
CREATE INDEX "study_events_event_type_idx" ON "study_events"("event_type");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_events_source_key_key" ON "schedule_events"("source_key");

-- CreateIndex
CREATE INDEX "schedule_events_user_id_idx" ON "schedule_events"("user_id");

-- CreateIndex
CREATE INDEX "schedule_events_user_series_idx" ON "schedule_events"("user_id", "series_id");

-- CreateIndex
CREATE INDEX "schedule_events_user_date_idx" ON "schedule_events"("user_id", "start_date");

-- CreateIndex
CREATE INDEX "schedule_events_start_date_end_date_idx" ON "schedule_events"("start_date", "end_date");

-- CreateIndex
CREATE INDEX "schedule_events_status_idx" ON "schedule_events"("status");

-- CreateIndex
CREATE INDEX "schedule_events_priority_idx" ON "schedule_events"("priority");

-- CreateIndex
CREATE INDEX "schedule_events_topic_id_idx" ON "schedule_events"("topic_id");

-- CreateIndex
CREATE INDEX "schedule_events_course_id_idx" ON "schedule_events"("course_id");

-- CreateIndex
CREATE INDEX "schedule_events_learning_path_id_idx" ON "schedule_events"("learning_path_id");

-- CreateIndex
CREATE INDEX "schedule_events_goal_id_idx" ON "schedule_events"("goal_id");

-- CreateIndex
CREATE INDEX "schedule_events_study_session_id_idx" ON "schedule_events"("study_session_id");

-- CreateIndex
CREATE INDEX "schedule_events_unit_id_idx" ON "schedule_events"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "study_groups_invite_code_key" ON "study_groups"("invite_code");

-- CreateIndex
CREATE INDEX "study_groups_status_idx" ON "study_groups"("status");

-- CreateIndex
CREATE INDEX "study_groups_type_idx" ON "study_groups"("type");

-- CreateIndex
CREATE INDEX "study_groups_next_meeting_idx" ON "study_groups"("next_meeting");

-- CreateIndex
CREATE INDEX "study_group_members_user_id_idx" ON "study_group_members"("user_id");

-- CreateIndex
CREATE INDEX "study_group_members_study_group_id_idx" ON "study_group_members"("study_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "study_group_members_user_id_study_group_id_key" ON "study_group_members"("user_id", "study_group_id");

-- CreateIndex
CREATE INDEX "group_discussions_study_group_id_idx" ON "group_discussions"("study_group_id");

-- CreateIndex
CREATE INDEX "group_discussions_status_idx" ON "group_discussions"("status");

-- CreateIndex
CREATE INDEX "discussion_messages_discussion_id_idx" ON "discussion_messages"("discussion_id");

-- CreateIndex
CREATE INDEX "discussion_messages_user_id_idx" ON "discussion_messages"("user_id");

-- CreateIndex
CREATE INDEX "discussion_messages_reply_to_id_idx" ON "discussion_messages"("reply_to_id");

-- CreateIndex
CREATE INDEX "study_sessions_user_id_idx" ON "study_sessions"("user_id");

-- CreateIndex
CREATE INDEX "study_sessions_topic_id_idx" ON "study_sessions"("topic_id");

-- CreateIndex
CREATE INDEX "study_sessions_material_id_idx" ON "study_sessions"("material_id");

-- CreateIndex
CREATE INDEX "study_sessions_user_id_start_time_idx" ON "study_sessions"("user_id", "start_time");

-- CreateIndex
CREATE INDEX "study_sessions_user_id_end_time_idx" ON "study_sessions"("user_id", "end_time");

-- CreateIndex
CREATE INDEX "chat_sessions_user_id_idx" ON "chat_sessions"("user_id");

-- CreateIndex
CREATE INDEX "chat_sessions_is_active_idx" ON "chat_sessions"("is_active");

-- CreateIndex
CREATE INDEX "chat_messages_session_id_idx" ON "chat_messages"("session_id");

-- CreateIndex
CREATE INDEX "chat_messages_user_id_idx" ON "chat_messages"("user_id");

-- CreateIndex
CREATE INDEX "chat_messages_created_at_idx" ON "chat_messages"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "direct_conversations_pair_key_key" ON "direct_conversations"("pair_key");

-- CreateIndex
CREATE INDEX "direct_conversations_updated_at_idx" ON "direct_conversations"("updated_at");

-- CreateIndex
CREATE INDEX "direct_conversation_participants_user_id_idx" ON "direct_conversation_participants"("user_id");

-- CreateIndex
CREATE INDEX "direct_messages_conversation_id_created_at_idx" ON "direct_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "direct_messages_sender_id_idx" ON "direct_messages"("sender_id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_source_key_key" ON "notifications"("source_key");

-- CreateIndex
CREATE INDEX "notifications_user_id_idx" ON "notifications"("user_id");

-- CreateIndex
CREATE INDEX "notifications_read_idx" ON "notifications"("read");

-- CreateIndex
CREATE INDEX "notifications_priority_idx" ON "notifications"("priority");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_user_id_endpoint_key" ON "push_subscriptions"("user_id", "endpoint");

-- CreateIndex
CREATE INDEX "weekly_digests_user_id_idx" ON "weekly_digests"("user_id");

-- CreateIndex
CREATE INDEX "weekly_digests_week_start_date_idx" ON "weekly_digests"("week_start_date");

-- CreateIndex
CREATE INDEX "weekly_digests_status_idx" ON "weekly_digests"("status");

-- CreateIndex
CREATE UNIQUE INDEX "weekly_digests_user_id_week_start_date_key" ON "weekly_digests"("user_id", "week_start_date");

-- CreateIndex
CREATE INDEX "cpd_cycles_is_active_idx" ON "cpd_cycles"("is_active");

-- CreateIndex
CREATE INDEX "cpd_cycles_start_date_idx" ON "cpd_cycles"("start_date");

-- CreateIndex
CREATE INDEX "cpd_cycles_end_date_idx" ON "cpd_cycles"("end_date");

-- CreateIndex
CREATE INDEX "cpd_activities_user_id_idx" ON "cpd_activities"("user_id");

-- CreateIndex
CREATE INDEX "cpd_activities_activity_date_idx" ON "cpd_activities"("activity_date");

-- CreateIndex
CREATE INDEX "cpd_activities_cycle_id_idx" ON "cpd_activities"("cycle_id");

-- CreateIndex
CREATE INDEX "cpd_activities_activity_type_idx" ON "cpd_activities"("activity_type");

-- CreateIndex
CREATE INDEX "cpd_activities_is_verified_idx" ON "cpd_activities"("is_verified");

-- CreateIndex
CREATE INDEX "unit_relations_source_unit_id_idx" ON "unit_relations"("source_unit_id");

-- CreateIndex
CREATE INDEX "unit_relations_target_unit_id_idx" ON "unit_relations"("target_unit_id");

-- CreateIndex
CREATE INDEX "unit_relations_relation_type_idx" ON "unit_relations"("relation_type");

-- CreateIndex
CREATE UNIQUE INDEX "unit_relations_source_unit_id_target_unit_id_relation_type_key" ON "unit_relations"("source_unit_id", "target_unit_id", "relation_type");

-- CreateIndex
CREATE INDEX "student_interactions_user_id_idx" ON "student_interactions"("user_id");

-- CreateIndex
CREATE INDEX "student_interactions_unit_id_idx" ON "student_interactions"("unit_id");

-- CreateIndex
CREATE INDEX "student_interactions_interaction_type_idx" ON "student_interactions"("interaction_type");

-- CreateIndex
CREATE INDEX "recommendations_user_id_idx" ON "recommendations"("user_id");

-- CreateIndex
CREATE INDEX "recommendations_recommended_unit_id_idx" ON "recommendations"("recommended_unit_id");

-- CreateIndex
CREATE INDEX "recommendations_source_unit_id_idx" ON "recommendations"("source_unit_id");

-- CreateIndex
CREATE INDEX "recommendations_algorithm_idx" ON "recommendations"("algorithm");

-- CreateIndex
CREATE INDEX "ml_models_name_idx" ON "ml_models"("name");

-- CreateIndex
CREATE INDEX "ml_models_type_idx" ON "ml_models"("type");

-- CreateIndex
CREATE INDEX "ml_models_is_active_idx" ON "ml_models"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "rubrics_quiz_id_key" ON "rubrics"("quiz_id");

-- CreateIndex
CREATE UNIQUE INDEX "deadlines_source_key_key" ON "deadlines"("source_key");

-- CreateIndex
CREATE INDEX "deadlines_user_id_idx" ON "deadlines"("user_id");

-- CreateIndex
CREATE INDEX "deadlines_course_id_idx" ON "deadlines"("course_id");

-- CreateIndex
CREATE INDEX "deadlines_unit_id_idx" ON "deadlines"("unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_plan_approvals_proposal_id_key" ON "academic_plan_approvals"("proposal_id");

-- CreateIndex
CREATE INDEX "academic_plan_approvals_user_id_idx" ON "academic_plan_approvals"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_learning_analytics_userId_key" ON "user_learning_analytics"("userId");

-- CreateIndex
CREATE INDEX "user_learning_analytics_userId_idx" ON "user_learning_analytics"("userId");

-- CreateIndex
CREATE INDEX "badges_name_idx" ON "badges"("name");

-- CreateIndex
CREATE INDEX "user_badges_user_id_idx" ON "user_badges"("user_id");

-- CreateIndex
CREATE INDEX "user_badges_badge_id_idx" ON "user_badges"("badge_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_badges_user_id_badge_id_key" ON "user_badges"("user_id", "badge_id");

-- CreateIndex
CREATE INDEX "unit_completions_unit_id_idx" ON "unit_completions"("unit_id");

-- CreateIndex
CREATE INDEX "unit_completions_user_id_idx" ON "unit_completions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "unit_completions_user_id_unit_id_key" ON "unit_completions"("user_id", "unit_id");

-- CreateIndex
CREATE INDEX "exam_mappings_topic_id_idx" ON "exam_mappings"("topic_id");

-- CreateIndex
CREATE INDEX "question_flags_question_id_idx" ON "question_flags"("question_id");

-- CreateIndex
CREATE INDEX "question_flags_user_id_idx" ON "question_flags"("user_id");

-- CreateIndex
CREATE INDEX "question_flags_issueType_idx" ON "question_flags"("issueType");

-- CreateIndex
CREATE INDEX "question_flags_question_id_issueType_idx" ON "question_flags"("question_id", "issueType");

-- CreateIndex
CREATE UNIQUE INDEX "question_moderation_cases_question_id_key" ON "question_moderation_cases"("question_id");

-- CreateIndex
CREATE INDEX "question_moderation_cases_status_updated_at_idx" ON "question_moderation_cases"("status", "updated_at");

-- CreateIndex
CREATE INDEX "question_moderation_cases_assigned_moderator_id_status_idx" ON "question_moderation_cases"("assigned_moderator_id", "status");

-- CreateIndex
CREATE INDEX "question_moderation_events_case_id_created_at_idx" ON "question_moderation_events"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "question_moderation_events_actor_id_created_at_idx" ON "question_moderation_events"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "prediction_audits_user_id_idx" ON "prediction_audits"("user_id");

-- CreateIndex
CREATE INDEX "prediction_audits_user_id_created_at_idx" ON "prediction_audits"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "prediction_audits_prediction_type_idx" ON "prediction_audits"("prediction_type");

-- CreateIndex
CREATE UNIQUE INDEX "prediction_validations_outcome_attempt_id_key" ON "prediction_validations"("outcome_attempt_id");

-- CreateIndex
CREATE INDEX "prediction_validations_user_id_idx" ON "prediction_validations"("user_id");

-- CreateIndex
CREATE INDEX "prediction_validations_topic_id_idx" ON "prediction_validations"("topic_id");

-- CreateIndex
CREATE INDEX "prediction_validations_prediction_date_idx" ON "prediction_validations"("prediction_date");

-- CreateIndex
CREATE INDEX "prediction_validations_is_calibrated_idx" ON "prediction_validations"("is_calibrated");

-- CreateIndex
CREATE INDEX "intervention_experiments_is_active_idx" ON "intervention_experiments"("is_active");

-- CreateIndex
CREATE INDEX "experiment_assignments_user_id_idx" ON "experiment_assignments"("user_id");

-- CreateIndex
CREATE INDEX "experiment_assignments_experiment_id_idx" ON "experiment_assignments"("experiment_id");

-- CreateIndex
CREATE UNIQUE INDEX "experiment_assignments_experiment_id_user_id_key" ON "experiment_assignments"("experiment_id", "user_id");

-- CreateIndex
CREATE INDEX "skill_trajectories_user_id_topic_id_idx" ON "skill_trajectories"("user_id", "topic_id");

-- CreateIndex
CREATE INDEX "skill_trajectories_snapshot_at_idx" ON "skill_trajectories"("snapshot_at");

-- CreateIndex
CREATE INDEX "skill_trajectories_user_id_snapshot_at_idx" ON "skill_trajectories"("user_id", "snapshot_at");

-- CreateIndex
CREATE INDEX "instructor_overrides_question_id_idx" ON "instructor_overrides"("question_id");

-- CreateIndex
CREATE INDEX "instructor_overrides_instructor_id_idx" ON "instructor_overrides"("instructor_id");

-- CreateIndex
CREATE INDEX "analytics_overrides_student_id_idx" ON "analytics_overrides"("student_id");

-- CreateIndex
CREATE INDEX "analytics_overrides_topic_id_idx" ON "analytics_overrides"("topic_id");

-- CreateIndex
CREATE INDEX "analytics_overrides_instructor_id_idx" ON "analytics_overrides"("instructor_id");

-- CreateIndex
CREATE INDEX "sync_logs_user_id_idx" ON "sync_logs"("user_id");

-- CreateIndex
CREATE INDEX "sync_logs_resource_type_resource_id_idx" ON "sync_logs"("resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "global_search_index_entity_id_idx" ON "global_search_index"("entity_id");

-- CreateIndex
CREATE INDEX "global_search_index_entity_type_idx" ON "global_search_index"("entity_type");

-- CreateIndex
CREATE INDEX "global_search_index_fts_idx" ON "global_search_index" USING GIN ("fts");

-- CreateIndex
CREATE UNIQUE INDEX "medical_synonyms_term_key" ON "medical_synonyms"("term");

-- CreateIndex
CREATE INDEX "notes_user_id_idx" ON "notes"("user_id");

-- CreateIndex
CREATE INDEX "notes_topic_id_idx" ON "notes"("topic_id");

-- CreateIndex
CREATE INDEX "notes_material_id_idx" ON "notes"("material_id");

-- CreateIndex
CREATE INDEX "note_versions_note_id_idx" ON "note_versions"("note_id");

-- AddForeignKey
ALTER TABLE "questions" ADD CONSTRAINT "questions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "questions" ADD CONSTRAINT "questions_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "questions" ADD CONSTRAINT "questions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_topics" ADD CONSTRAINT "question_topics_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_topics" ADD CONSTRAINT "question_topics_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_versions" ADD CONSTRAINT "question_versions_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_audit_events" ADD CONSTRAINT "question_audit_events_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_audit_events" ADD CONSTRAINT "question_audit_events_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "question_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_audit_events" ADD CONSTRAINT "question_audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_options" ADD CONSTRAINT "question_options_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_activities" ADD CONSTRAINT "user_activities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offline_practice_attempts" ADD CONSTRAINT "offline_practice_attempts_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offline_practice_attempts" ADD CONSTRAINT "offline_practice_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_accesses" ADD CONSTRAINT "unit_accesses_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_accesses" ADD CONSTRAINT "unit_accesses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "course_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_topic_practice_for_id_fkey" FOREIGN KEY ("topic_practice_for_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_generated_quizzes" ADD CONSTRAINT "auto_generated_quizzes_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_generated_quizzes" ADD CONSTRAINT "auto_generated_quizzes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_generated_quizzes" ADD CONSTRAINT "auto_generated_quizzes_weakness_topic_id_fkey" FOREIGN KEY ("weakness_topic_id") REFERENCES "topics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempt_question_snapshots" ADD CONSTRAINT "quiz_attempt_question_snapshots_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "quiz_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_examination_id_fkey" FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_examination_blueprint_id_fkey" FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examination_definitions" ADD CONSTRAINT "examination_definitions_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examination_definitions" ADD CONSTRAINT "examination_definitions_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examination_blueprints" ADD CONSTRAINT "examination_blueprints_examination_id_fkey" FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "examination_blueprints" ADD CONSTRAINT "examination_blueprints_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_responses" ADD CONSTRAINT "user_responses_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "quiz_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_responses" ADD CONSTRAINT "user_responses_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_responses" ADD CONSTRAINT "user_responses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flashcard_results" ADD CONSTRAINT "flashcard_results_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flashcard_results" ADD CONSTRAINT "flashcard_results_flashcard_id_fkey" FOREIGN KEY ("flashcard_id") REFERENCES "flashcards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_flashcard_progress" ADD CONSTRAINT "user_flashcard_progress_flashcard_id_fkey" FOREIGN KEY ("flashcard_id") REFERENCES "flashcards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_flashcard_progress" ADD CONSTRAINT "user_flashcard_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "google_drive_connections" ADD CONSTRAINT "google_drive_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_skill_states" ADD CONSTRAINT "user_skill_states_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "topics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_skill_states" ADD CONSTRAINT "user_skill_states_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_security_settings" ADD CONSTRAINT "user_security_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "security_audits" ADD CONSTRAINT "security_audits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_categories" ADD CONSTRAINT "course_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "course_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_programmes" ADD CONSTRAINT "academic_programmes_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "progression_stages" ADD CONSTRAINT "progression_stages_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "progression_stages" ADD CONSTRAINT "progression_stages_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_progression_profiles" ADD CONSTRAINT "user_progression_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_progression_profiles" ADD CONSTRAINT "user_progression_profiles_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "progression_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_progression_profiles" ADD CONSTRAINT "user_progression_profiles_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_progression_profiles" ADD CONSTRAINT "user_progression_profiles_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programme_curricula" ADD CONSTRAINT "programme_curricula_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_years" ADD CONSTRAINT "academic_years_curriculum_id_fkey" FOREIGN KEY ("curriculum_id") REFERENCES "programme_curricula"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "course_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_prerequisites" ADD CONSTRAINT "course_prerequisites_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_prerequisites" ADD CONSTRAINT "course_prerequisites_prerequisite_id_fkey" FOREIGN KEY ("prerequisite_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "curriculum_courses" ADD CONSTRAINT "curriculum_courses_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "curriculum_courses" ADD CONSTRAINT "curriculum_courses_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "curriculum_course_prerequisites" ADD CONSTRAINT "curriculum_course_prerequisites_curriculum_course_id_fkey" FOREIGN KEY ("curriculum_course_id") REFERENCES "curriculum_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "curriculum_course_prerequisites" ADD CONSTRAINT "curriculum_course_prerequisites_prerequisite_curriculum_co_fkey" FOREIGN KEY ("prerequisite_curriculum_course_id") REFERENCES "curriculum_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topics" ADD CONSTRAINT "topics_parent_topic_id_fkey" FOREIGN KEY ("parent_topic_id") REFERENCES "topics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topics" ADD CONSTRAINT "topics_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_preview_file_id_fkey" FOREIGN KEY ("preview_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "materials" ADD CONSTRAINT "materials_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "material_folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_folders" ADD CONSTRAINT "material_folders_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_folders" ADD CONSTRAINT "material_folders_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "material_folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_folder_shares" ADD CONSTRAINT "material_folder_shares_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "material_folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_folder_shares" ADD CONSTRAINT "material_folder_shares_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_content_reviews" ADD CONSTRAINT "academic_content_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_content_reports" ADD CONSTRAINT "academic_content_reports_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_content_reports" ADD CONSTRAINT "academic_content_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_content_reports" ADD CONSTRAINT "academic_content_reports_moderator_id_fkey" FOREIGN KEY ("moderator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendation_scores" ADD CONSTRAINT "recommendation_scores_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_shares" ADD CONSTRAINT "material_shares_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_shares" ADD CONSTRAINT "material_shares_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_events" ADD CONSTRAINT "material_events_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_events" ADD CONSTRAINT "material_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_event_deliveries" ADD CONSTRAINT "material_event_deliveries_material_event_id_fkey" FOREIGN KEY ("material_event_id") REFERENCES "material_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xapi_statements" ADD CONSTRAINT "xapi_statements_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xapi_statements" ADD CONSTRAINT "xapi_statements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_engagements" ADD CONSTRAINT "material_engagements_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_engagements" ADD CONSTRAINT "material_engagements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_progress" ADD CONSTRAINT "topic_progress_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_progress" ADD CONSTRAINT "topic_progress_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_progress" ADD CONSTRAINT "topic_progress_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_progress" ADD CONSTRAINT "topic_progress_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "topic_progress" ADD CONSTRAINT "topic_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_enrollments" ADD CONSTRAINT "course_enrollments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_enrollments" ADD CONSTRAINT "course_enrollments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_instructors" ADD CONSTRAINT "course_instructors_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_instructors" ADD CONSTRAINT "course_instructors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_progress" ADD CONSTRAINT "assessment_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinical_cases" ADD CONSTRAINT "clinical_cases_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_attempts" ADD CONSTRAINT "case_attempts_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "clinical_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_attempts" ADD CONSTRAINT "case_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_paths" ADD CONSTRAINT "learning_paths_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "course_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_paths" ADD CONSTRAINT "learning_paths_examination_id_fkey" FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_paths" ADD CONSTRAINT "learning_paths_examination_blueprint_id_fkey" FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blueprint_mappings" ADD CONSTRAINT "blueprint_mappings_learning_path_id_fkey" FOREIGN KEY ("learning_path_id") REFERENCES "learning_paths"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blueprint_mappings" ADD CONSTRAINT "blueprint_mappings_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blueprint_mappings" ADD CONSTRAINT "blueprint_mappings_examination_blueprint_id_fkey" FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_progress" ADD CONSTRAINT "learning_path_progress_learning_path_id_fkey" FOREIGN KEY ("learning_path_id") REFERENCES "learning_paths"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_progress" ADD CONSTRAINT "learning_path_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_milestones" ADD CONSTRAINT "learning_path_milestones_learning_path_id_fkey" FOREIGN KEY ("learning_path_id") REFERENCES "learning_paths"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_phases" ADD CONSTRAINT "learning_path_phases_learning_path_id_fkey" FOREIGN KEY ("learning_path_id") REFERENCES "learning_paths"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_modules" ADD CONSTRAINT "learning_path_modules_phase_id_fkey" FOREIGN KEY ("phase_id") REFERENCES "learning_path_phases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_modules" ADD CONSTRAINT "learning_path_modules_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_modules" ADD CONSTRAINT "learning_path_modules_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_modules" ADD CONSTRAINT "learning_path_modules_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_phase_progress" ADD CONSTRAINT "learning_path_phase_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_phase_progress" ADD CONSTRAINT "learning_path_phase_progress_phase_id_fkey" FOREIGN KEY ("phase_id") REFERENCES "learning_path_phases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_module_progress" ADD CONSTRAINT "learning_path_module_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_path_module_progress" ADD CONSTRAINT "learning_path_module_progress_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "learning_path_modules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goals" ADD CONSTRAINT "learning_goals_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goals" ADD CONSTRAINT "learning_goals_depends_on_goal_id_fkey" FOREIGN KEY ("depends_on_goal_id") REFERENCES "learning_goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goals" ADD CONSTRAINT "learning_goals_learning_path_id_fkey" FOREIGN KEY ("learning_path_id") REFERENCES "learning_paths"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goals" ADD CONSTRAINT "learning_goals_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goals" ADD CONSTRAINT "learning_goals_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goals" ADD CONSTRAINT "learning_goals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goal_progress" ADD CONSTRAINT "learning_goal_progress_learning_goal_id_fkey" FOREIGN KEY ("learning_goal_id") REFERENCES "learning_goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_goal_progress" ADD CONSTRAINT "learning_goal_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_history" ADD CONSTRAINT "learning_history_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_history" ADD CONSTRAINT "learning_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_suggestions" ADD CONSTRAINT "learning_suggestions_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_suggestions" ADD CONSTRAINT "learning_suggestions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_events" ADD CONSTRAINT "study_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_events" ADD CONSTRAINT "schedule_events_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_events" ADD CONSTRAINT "schedule_events_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_events" ADD CONSTRAINT "schedule_events_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_events" ADD CONSTRAINT "schedule_events_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "learning_goals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_events" ADD CONSTRAINT "schedule_events_study_session_id_fkey" FOREIGN KEY ("study_session_id") REFERENCES "study_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_events" ADD CONSTRAINT "schedule_events_learning_path_id_fkey" FOREIGN KEY ("learning_path_id") REFERENCES "learning_paths"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_events" ADD CONSTRAINT "schedule_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_group_members" ADD CONSTRAINT "study_group_members_study_group_id_fkey" FOREIGN KEY ("study_group_id") REFERENCES "study_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_group_members" ADD CONSTRAINT "study_group_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_discussions" ADD CONSTRAINT "group_discussions_study_group_id_fkey" FOREIGN KEY ("study_group_id") REFERENCES "study_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_messages" ADD CONSTRAINT "discussion_messages_discussion_id_fkey" FOREIGN KEY ("discussion_id") REFERENCES "group_discussions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_messages" ADD CONSTRAINT "discussion_messages_reply_to_id_fkey" FOREIGN KEY ("reply_to_id") REFERENCES "discussion_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_messages" ADD CONSTRAINT "discussion_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_sessions" ADD CONSTRAINT "study_sessions_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_sessions" ADD CONSTRAINT "study_sessions_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_sessions" ADD CONSTRAINT "study_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_sessions" ADD CONSTRAINT "chat_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_conversation_participants" ADD CONSTRAINT "direct_conversation_participants_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "direct_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_conversation_participants" ADD CONSTRAINT "direct_conversation_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_messages" ADD CONSTRAINT "direct_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "direct_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "direct_messages" ADD CONSTRAINT "direct_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_digests" ADD CONSTRAINT "weekly_digests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cpd_cycles" ADD CONSTRAINT "cpd_cycles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cpd_activities" ADD CONSTRAINT "cpd_activities_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "cpd_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cpd_activities" ADD CONSTRAINT "cpd_activities_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cpd_activities" ADD CONSTRAINT "cpd_activities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_relations" ADD CONSTRAINT "unit_relations_source_unit_id_fkey" FOREIGN KEY ("source_unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_relations" ADD CONSTRAINT "unit_relations_target_unit_id_fkey" FOREIGN KEY ("target_unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_interactions" ADD CONSTRAINT "student_interactions_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_interactions" ADD CONSTRAINT "student_interactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_recommended_unit_id_fkey" FOREIGN KEY ("recommended_unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_source_unit_id_fkey" FOREIGN KEY ("source_unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubrics" ADD CONSTRAINT "rubrics_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deadlines" ADD CONSTRAINT "deadlines_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deadlines" ADD CONSTRAINT "deadlines_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deadlines" ADD CONSTRAINT "deadlines_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_plan_approvals" ADD CONSTRAINT "academic_plan_approvals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_learning_analytics" ADD CONSTRAINT "user_learning_analytics_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_badge_id_fkey" FOREIGN KEY ("badge_id") REFERENCES "badges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_completions" ADD CONSTRAINT "unit_completions_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unit_completions" ADD CONSTRAINT "unit_completions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_mappings" ADD CONSTRAINT "exam_mappings_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_flags" ADD CONSTRAINT "question_flags_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_flags" ADD CONSTRAINT "question_flags_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_moderation_cases" ADD CONSTRAINT "question_moderation_cases_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_moderation_cases" ADD CONSTRAINT "question_moderation_cases_assigned_moderator_id_fkey" FOREIGN KEY ("assigned_moderator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_moderation_events" ADD CONSTRAINT "question_moderation_events_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "question_moderation_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "question_moderation_events" ADD CONSTRAINT "question_moderation_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_audits" ADD CONSTRAINT "prediction_audits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_validations" ADD CONSTRAINT "prediction_validations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_validations" ADD CONSTRAINT "prediction_validations_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "experiment_assignments" ADD CONSTRAINT "experiment_assignments_experiment_id_fkey" FOREIGN KEY ("experiment_id") REFERENCES "intervention_experiments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "experiment_assignments" ADD CONSTRAINT "experiment_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_trajectories" ADD CONSTRAINT "skill_trajectories_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_trajectories" ADD CONSTRAINT "skill_trajectories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "instructor_overrides" ADD CONSTRAINT "instructor_overrides_instructor_id_fkey" FOREIGN KEY ("instructor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "instructor_overrides" ADD CONSTRAINT "instructor_overrides_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_overrides" ADD CONSTRAINT "analytics_overrides_instructor_id_fkey" FOREIGN KEY ("instructor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_overrides" ADD CONSTRAINT "analytics_overrides_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_overrides" ADD CONSTRAINT "analytics_overrides_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_logs" ADD CONSTRAINT "sync_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notes" ADD CONSTRAINT "notes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notes" ADD CONSTRAINT "notes_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notes" ADD CONSTRAINT "notes_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note_versions" ADD CONSTRAINT "note_versions_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
