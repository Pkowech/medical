'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { usePageHeader } from '@/core/providers/HeaderContext';
import type { ProgressData } from '@/shared/types/progressInterface';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/ui/tabs';
import ProgressExport from '@/features/learning-management/components/progress/ProgressExport';
import ProgressActivitySection from '@/features/learning-management/components/progress/ProgressActivitySection';
import ProgressDashboardHeader from '@/features/learning-management/components/progress/ProgressDashboardHeader';
import ProgressInsights from '@/features/learning-management/components/progress/ProgressInsights';
import ProgressOverview from '@/features/learning-management/components/progress/ProgressOverview';
import PeerComparisonCard from '@/features/learning-management/components/progress/PeerComparisonCard';
import ProgressSummaryGrid from '@/features/learning-management/components/progress/ProgressSummaryGrid';
import MasteryTopicsSection from '@/features/learning-management/components/progress/MasteryTopicsSection';
import {
  createProgressDashboardViewModel,
} from '@/features/learning-management/hooks/progressDashboardViewModel';
import { useProgressDashboard } from '@/features/learning-management/hooks/useProgressDashboard';

type ProgressTab = 'overview' | 'insights' | 'mastery' | 'activity';

export const ProgressDashboard = () => {
  const { data: session, status: sessionStatus } = useSession();
  const { setHeader } = usePageHeader();
  const [rangeDays, setRangeDays] = useState<30 | 90 | 365>(365);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [activeTab, setActiveTab] = useState<ProgressTab>('overview');
  const userId = session?.user?.id;

  useEffect(() => {
    const tabByHash: Record<string, ProgressTab> = {
      '#progress-overview': 'overview',
      '#progress-insights': 'insights',
      '#progress-mastery': 'mastery',
      '#progress-activity': 'activity',
    };
    const syncTabFromHash = () => {
      const tab = tabByHash[window.location.hash];
      if (tab) setActiveTab(tab);
    };

    syncTabFromHash();
    window.addEventListener('hashchange', syncTabFromHash);
    return () => window.removeEventListener('hashchange', syncTabFromHash);
  }, []);

  useEffect(() => {
    setHeader({
      title: 'Progress Dashboard',
      description: 'Course completion, assessment results, study time, and revision activity.',
    });
    return () => setHeader(null);
  }, [setHeader]);

  const {
    progressData,
    isPending,
    isFetching,
    error,
    dataUpdatedAt,
    refreshAll,
    masteryQuery,
    flashcardQuery,
  } = useProgressDashboard({
    userId,
    sessionStatus,
    rangeDays,
    courseId: selectedCourseId,
  });
  const viewModel = useMemo(
    () => createProgressDashboardViewModel(progressData as ProgressData | undefined, selectedCourseId),
    [progressData, selectedCourseId],
  );
  const hasDataWarnings = viewModel.dataWarnings.length > 0;

  if (sessionStatus === 'loading' || (userId && isPending)) {
    return (
      <div className="flex min-h-[30vh] items-center justify-center" role="status" aria-live="polite">
        <span className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-indigo-600" />
        <span className="sr-only">Loading progress data</span>
      </div>
    );
  }

  if (error && !progressData) {
    return (
      <div className="flex min-h-[30vh] flex-col items-center justify-center gap-3 text-center">
        <p className="font-medium text-destructive" role="alert">{error}</p>
        {userId && (
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="rounded-md border px-3 py-2 text-sm hover:bg-muted"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="min-w-0 space-y-4 animate-in fade-in duration-500 sm:space-y-6"
      aria-busy={isFetching}
    >
      {error && progressData && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200" role="status">
          The latest refresh failed. Showing the most recently fetched dashboard data.
        </p>
      )}
      {isFetching && progressData && (
        <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
          Updating progress data...
        </p>
      )}
      <ProgressDashboardHeader
        courses={viewModel.allCourses}
        rangeDays={rangeDays}
        selectedCourseId={selectedCourseId}
        dataUpdatedAt={dataUpdatedAt}
        onRangeChange={setRangeDays}
        onCourseChange={setSelectedCourseId}
        onRefresh={() => void refreshAll()}
        onReset={() => {
          setRangeDays(365);
          setSelectedCourseId('');
        }}
      />
      {hasDataWarnings && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between sm:p-4" role="status">
          <p>Some progress sections are incomplete ({viewModel.dataWarnings.join(', ')}). Available data is still shown.</p>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="min-h-10 shrink-0 rounded-md border border-amber-400 px-3 font-medium hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-amber-800 dark:hover:bg-amber-900/40"
          >
            Retry update
          </button>
        </div>
      )}
      <ProgressSummaryGrid
        progressData={progressData}
        viewModel={viewModel}
        rangeDays={rangeDays}
      />
      {!selectedCourseId && <PeerComparisonCard comparison={progressData?.peerComparison} />}
      <Tabs
        value={activeTab}
        onValueChange={value => {
          const tab = value as ProgressTab;
          setActiveTab(tab);
          const hash = `#progress-${tab}`;
          if (window.location.hash !== hash) {
            window.history.replaceState(
              null,
              '',
              `${window.location.pathname}${window.location.search}${hash}`,
            );
            window.dispatchEvent(new Event('hashchange'));
          }
        }}
        className="space-y-4 sm:space-y-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <TabsList className="grid h-auto w-full grid-cols-2 sm:w-auto sm:grid-cols-4">
            <TabsTrigger id="progress-overview" value="overview" className="min-h-10">Overview</TabsTrigger>
            <TabsTrigger id="progress-insights" value="insights" className="min-h-10">Insights</TabsTrigger>
            <TabsTrigger id="progress-mastery" value="mastery" className="min-h-10">Mastery</TabsTrigger>
            <TabsTrigger id="progress-activity" value="activity" className="min-h-10">Activity</TabsTrigger>
          </TabsList>
          <ProgressExport
            progressData={progressData}
            filters={{ rangeDays, courseId: selectedCourseId || undefined }}
          />
        </div>

        <TabsContent value="overview" className="mt-0">
          <ProgressOverview
            progressData={progressData}
            viewModel={viewModel}
            selectedCourseId={selectedCourseId}
            isFlashcardsPending={flashcardQuery.isPending}
            isFlashcardsError={flashcardQuery.isError}
          />
        </TabsContent>

        <TabsContent value="insights" className="mt-0 space-y-6">
          <ProgressInsights
            assessmentTrends={viewModel.assessmentTrends}
            assessmentState={progressData?.sectionStates?.assessmentTrends}
            weeklyProgress={viewModel.studyTimeTrends}
            weeklyState={progressData?.sectionStates?.weeklyStudyTime}
            rangeDays={rangeDays}
            courseScoped={Boolean(selectedCourseId)}
          />
        </TabsContent>

        <TabsContent value="mastery" className="mt-0 space-y-6">
          <MasteryTopicsSection
            topics={viewModel.visibleMasteryTopics}
            state={viewModel.masteryState}
            isLoading={masteryQuery.isPending && !masteryQuery.hasData}
            isRefreshError={masteryQuery.isError && masteryQuery.hasData}
            courseScoped={Boolean(selectedCourseId)}
          />
        </TabsContent>

        <TabsContent value="activity" className="mt-0 space-y-6">
          <ProgressActivitySection
            activities={viewModel.visibleActivities}
            state={progressData?.sectionStates?.activities}
            isRefreshError={Boolean(error)}
            courseScoped={Boolean(selectedCourseId)}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
};
