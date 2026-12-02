import type { ProgressData } from '@/shared/types/progressInterface';

export const buildProgressExportPayload = (
  progressData: ProgressData | null | undefined,
  exportedAt = new Date(),
) => ({
  schema: 'medtrack-progress-export',
  schemaVersion: 1,
  exportedAt: exportedAt.toISOString(),
  status:
    progressData?.status ??
    (progressData
      ? progressData.dataWarnings?.length
        ? 'partial'
        : 'available'
      : 'unavailable'),
  progress: progressData
    ? {
        overallProgress: progressData.overallProgress,
        coursesCompleted: progressData.coursesCompleted,
        totalCourses: progressData.totalCourses,
        streak: progressData.streak,
        stats: {
          studyHours: progressData.stats?.studyHours,
          averageScore: progressData.stats?.averageScore,
        },
        courseProgress: progressData.courseProgress,
        weeklyProgress: progressData.weeklyProgress,
        performanceTrends: progressData.performanceTrends,
        recentActivities: progressData.recentActivities,
        achievements: progressData.achievements,
        upcomingDeadlines: progressData.upcomingDeadlines,
        masteryTopics: progressData.masteryTopics,
        flashcards: progressData.flashcards
          ? {
              due: progressData.flashcards.due,
              mastered: progressData.flashcards.mastered,
              learning: progressData.flashcards.learning,
              status: progressData.flashcards.status,
            }
          : undefined,
        sectionStates: progressData.sectionStates,
        dataWarnings: progressData.dataWarnings,
      }
    : null,
});
