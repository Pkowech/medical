import type { ProgressData } from '@/shared/types/progressInterface';

export interface ProgressExportFilters {
  rangeDays: 30 | 90 | 365;
  courseId?: string;
}

export const buildProgressExportPayload = (
  progressData: ProgressData | null | undefined,
  exportedAt = new Date(),
  filters: ProgressExportFilters = { rangeDays: 365 },
) => {
  const assessmentTrends = progressData?.performanceTrends ?? [];
  const assessmentSampleCount = assessmentTrends.reduce(
    (total, trend) => total + (trend.scoreCount ?? 0),
    0,
  );
  const assessmentAverage =
    assessmentSampleCount > 0
      ? assessmentTrends.reduce(
          (total, trend) => total + trend.score * (trend.scoreCount ?? 0),
          0,
        ) / assessmentSampleCount
      : null;

  return ({
  schema: 'medtrack-progress-export',
  schemaVersion: 1,
  exportedAt: exportedAt.toISOString(),
  filters: {
    assessmentRangeDays: filters.rangeDays,
    courseId: filters.courseId ?? null,
  },
  metricScopes: {
    courseScoped: [
      'courseProgress',
      'recentActivities',
      'upcomingDeadlines',
      'masteryTopics',
      'flashcards',
      'performanceTrends',
      'stats.averageScore',
    ],
    learnerWide: ['stats.studyHours', 'weeklyProgress', 'achievements', 'streak'],
  },
  status:
    progressData?.status ??
    (progressData
      ? progressData.dataWarnings?.length
        ? 'partial'
        : 'available'
      : 'unavailable'),
  progress: progressData
    ? {
        overallProgress: filters.courseId
          ? progressData.courseProgress?.find(course => course.id === filters.courseId)
              ?.progressPercentage ?? null
          : progressData.overallProgress,
        coursesCompleted: progressData.coursesCompleted,
        totalCourses: progressData.totalCourses,
        streak: progressData.streak,
        stats: {
          studyHours: progressData.stats?.studyHours,
          averageScore: assessmentAverage,
          averageScoreAttemptCount: assessmentSampleCount,
        },
        courseProgress: progressData.courseProgress?.filter(
          course => !filters.courseId || course.id === filters.courseId,
        ),
        weeklyProgress: progressData.weeklyProgress,
        performanceTrends: progressData.performanceTrends,
        recentActivities: progressData.recentActivities?.filter(
          activity => !filters.courseId || activity.courseId === filters.courseId,
        ),
        achievements: progressData.achievements,
        upcomingDeadlines: progressData.upcomingDeadlines?.filter(
          deadline => !filters.courseId || deadline.courseId === filters.courseId,
        ),
        masteryTopics: progressData.masteryTopics?.filter(
          topic => !filters.courseId || topic.courseId === filters.courseId,
        ),
        flashcards: progressData.flashcards
          ? {
              totalCards: progressData.flashcards.totalCards,
              due: progressData.flashcards.due,
              mastered: progressData.flashcards.mastered,
              notMastered: progressData.flashcards.notMastered,
              avgEaseFactor: progressData.flashcards.avgEaseFactor,
              averageInterval: progressData.flashcards.averageInterval,
              status: progressData.flashcards.status,
            }
          : undefined,
        sectionStates: progressData.sectionStates,
        dataWarnings: progressData.dataWarnings,
      }
    : null,
  });
};
