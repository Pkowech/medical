import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  FlashcardStats,
  MasteryTopic,
  ProgressData,
} from '@/shared/types/progressInterface';
import progressService from '@/features/learning-management/services/progressService';

type SessionStatus = 'loading' | 'authenticated' | 'unauthenticated';

export function useProgressDashboard({
  userId,
  sessionStatus,
  rangeDays,
  courseId,
}: {
  userId?: string;
  sessionStatus: SessionStatus;
  rangeDays: 30 | 90 | 365;
  courseId: string;
}) {
  const dashboardQuery = useQuery<ProgressData>({
    queryKey: ['progress-dashboard', userId, rangeDays, courseId],
    queryFn: () => {
      if (!userId) throw new Error('Authenticated learner is unavailable.');
      return progressService.getAllProgressData(userId, {
        rangeDays,
        courseId: courseId || undefined,
      }, {
        includeMastery: false,
        includeFlashcards: false,
      });
    },
    enabled: sessionStatus !== 'loading' && Boolean(userId),
    staleTime: 60_000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(userId) },
    throwOnError: false,
  });
  const masteryQuery = useQuery<MasteryTopic[]>({
    queryKey: ['progress-dashboard-mastery', userId],
    queryFn: () => progressService.getMyMasteryData(),
    enabled: sessionStatus !== 'loading' && Boolean(userId),
    staleTime: 60_000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(userId) },
    throwOnError: false,
  });
  const flashcardQuery = useQuery<FlashcardStats>({
    queryKey: ['progress-dashboard-flashcards', userId, courseId],
    queryFn: () => {
      if (!userId) throw new Error('Authenticated learner is unavailable.');
      return progressService.getMyFlashcardStats(userId, {
        ...(courseId ? { courseId } : {}),
      });
    },
    enabled: sessionStatus !== 'loading' && Boolean(userId),
    staleTime: 60_000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(userId) },
    throwOnError: false,
  });

  const progressData = useMemo(() => {
    const dashboardData = dashboardQuery.data;
    if (!dashboardData) return undefined;

    const masteryTopics = masteryQuery.data;
    const flashcards = flashcardQuery.data;
    const sectionStates = { ...dashboardData.sectionStates };
    const dataWarnings = new Set(dashboardData.dataWarnings ?? []);

    if (masteryTopics !== undefined || masteryQuery.isError) {
      sectionStates.mastery = masteryQuery.isError && masteryTopics === undefined
        ? 'unavailable'
        : masteryTopics?.length === 0
          ? 'empty'
          : masteryTopics?.some(topic => topic.dataQuality === 'partial')
            ? 'partial'
            : 'available';
      if (masteryQuery.isError) dataWarnings.add('mastery refresh failed');
    }

    if (flashcards !== undefined || flashcardQuery.isError) {
      sectionStates.flashcards =
        flashcardQuery.isError && flashcards === undefined
          ? 'unavailable'
          : flashcards?.status ?? 'unavailable';
      if (flashcardQuery.isError) dataWarnings.add('flashcard refresh failed');
    }

    const states = Object.values(sectionStates);
    const status =
      states.every(state => state === 'unavailable')
        ? 'unavailable'
        : states.some(state => state === 'unavailable' || state === 'partial')
          ? 'partial'
          : dashboardData.status;

    return {
      ...dashboardData,
      status,
      sectionStates,
      dataWarnings: Array.from(dataWarnings),
      ...(masteryTopics !== undefined ? { masteryTopics } : {}),
      ...(flashcards !== undefined ? { flashcards } : {}),
    };
  }, [
    dashboardQuery.data,
    masteryQuery.data,
    masteryQuery.isError,
    flashcardQuery.data,
    flashcardQuery.isError,
  ]);

  const refreshAll = () =>
    Promise.all([
      dashboardQuery.refetch(),
      masteryQuery.refetch(),
      flashcardQuery.refetch(),
    ]);
  const error =
    sessionStatus !== 'loading' && !userId
      ? 'Sign in to view your progress.'
      : dashboardQuery.error
        ? 'Failed to load progress data. Please try again.'
        : null;

  return {
    progressData,
    isPending: dashboardQuery.isPending,
    isFetching:
      dashboardQuery.isFetching ||
      masteryQuery.isFetching ||
      flashcardQuery.isFetching,
    error,
    dataUpdatedAt: dashboardQuery.dataUpdatedAt,
    refreshAll,
    masteryQuery: {
      isPending: masteryQuery.isPending,
      isFetching: masteryQuery.isFetching,
      isError: masteryQuery.isError,
      hasData: masteryQuery.data !== undefined,
    },
    flashcardQuery: {
      isPending: flashcardQuery.isPending,
      isFetching: flashcardQuery.isFetching,
      isError: flashcardQuery.isError,
      hasData: flashcardQuery.data !== undefined,
    },
  };
}
