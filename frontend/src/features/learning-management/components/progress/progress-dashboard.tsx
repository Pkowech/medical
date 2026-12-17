'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { usePageHeader } from '@/core/providers/HeaderContext';
import type { ProgressData } from '@/shared/types/progressInterface';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/ui/tabs';
import { Card, CardContent } from '@/shared/components/ui/card';
import ProgressExport from '@/features/learning-management/components/progress/ProgressExport';
import ProgressActivitySection from '@/features/learning-management/components/progress/ProgressActivitySection';
import ProgressDashboardHeader from '@/features/learning-management/components/progress/ProgressDashboardHeader';
import ProgressInsights from '@/features/learning-management/components/progress/ProgressInsights';
import ProgressNextAction from '@/features/learning-management/components/progress/ProgressNextAction';
import ProgressOverview from '@/features/learning-management/components/progress/ProgressOverview';
import PeerComparisonCard from '@/features/learning-management/components/progress/PeerComparisonCard';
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
    setHeader({
      title: 'Progress Dashboard',
      description: 'Comprehensive overview of your academic journey and achievements',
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
      <section
        aria-label="Progress at a glance"
        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3"
      >
        <div className="col-span-1">
          <ProgressNextAction
            nextCourse={viewModel.nextCourse}
            courseState={viewModel.courseState}
          />
        </div>
        <Card>
          <CardContent className="p-3 sm:p-4">
            <p className="text-xs font-medium text-muted-foreground">Course progress</p>
            <p className="mt-1 text-xl font-semibold leading-tight text-foreground">
              {viewModel.courseProgressValue}
            </p>
            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
              {viewModel.courseProgressSubtitle}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 sm:p-4">
            <p className="text-xs font-medium text-muted-foreground">Assessment average</p>
            <p className="mt-1 text-xl font-semibold leading-tight text-foreground">
              {progressData?.sectionStates?.assessmentTrends === 'unavailable'
                ? 'Unavailable'
                : viewModel.assessmentAverage === null
                  ? 'No attempts'
                  : `${viewModel.assessmentAverage.toFixed(1)}%`}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {progressData?.sectionStates?.assessmentTrends === 'unavailable'
                ? 'Assessment data unavailable'
                : `${viewModel.assessmentSampleCount} completed attempt${viewModel.assessmentSampleCount === 1 ? '' : 's'} · last ${rangeDays} days`}
            </p>
          </CardContent>
        </Card>
      </section>
      {!selectedCourseId && <PeerComparisonCard comparison={progressData?.peerComparison} />}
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
      <Tabs
        value={activeTab}
        onValueChange={value => setActiveTab(value as ProgressTab)}
        className="space-y-4 sm:space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-4">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="insights">Insights</TabsTrigger>
          <TabsTrigger value="mastery">Mastery</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <div className="mt-4 flex justify-end">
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
            onRefresh={() => void refreshAll()}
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
