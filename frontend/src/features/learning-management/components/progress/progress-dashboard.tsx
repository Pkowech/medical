'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { Target, Trophy, Clock } from 'lucide-react';
import { LineChart } from '@/shared/components/charts/LineChart';
import { BarChart } from '@/shared/components/charts/BarChart';
// date helpers provided by displayUtils
import { ProgressData } from '@/shared/types/progressInterface';
import { useSession } from 'next-auth/react';
// progressUtils helpers not needed in this consolidated dashboard
import CourseProgressList from '@/features/learning-management/components/progress/CourseProgressList';
import ActivitiesList from '@/features/learning-management/components/progress/ActivitiesList';
import AchievementsList from '@/features/learning-management/components/progress/AchievementsList';
import { usePageHeader } from '@/core/providers/HeaderContext';
import progressService from '@/features/learning-management/services/progressService';
import { StatCard } from '@/shared/components/ui/StatCard';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/ui/tabs';
import ProgressExport from '@/features/learning-management/components/progress/ProgressExport';
// ProgressBar is used inside CourseProgressList

export const ProgressDashboard = () => {
  const { data: session, status: sessionStatus } = useSession();
  const { setHeader } = usePageHeader();
  useEffect(() => {
    setHeader({
      title: 'Progress Dashboard',
      description: 'Comprehensive overview of your academic journey and achievements',
    });
    return () => setHeader(null);
  }, [setHeader]);

  const [rangeDays, setRangeDays] = useState<30 | 90 | 365>(365);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [activeTab, setActiveTab] = useState<'overview' | 'insights' | 'mastery' | 'activity'>('overview');
  const userId = session?.user?.id;
  const {
    data: progressData,
    isPending,
    isFetching,
    error: queryError,
    dataUpdatedAt,
    refetch,
  } = useQuery<ProgressData>({
    queryKey: ['progress-dashboard', userId, rangeDays, selectedCourseId],
    queryFn: () => {
      if (!userId) throw new Error('Authenticated learner is unavailable.');
      return progressService.getAllProgressData(userId, {
        rangeDays,
        courseId: selectedCourseId || undefined,
      });
    },
    enabled: sessionStatus !== 'loading' && Boolean(userId),
    staleTime: 60_000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(userId) },
    throwOnError: false,
  });
  const error =
    sessionStatus !== 'loading' && !userId
      ? 'Sign in to view your progress.'
      : queryError
        ? 'Failed to load progress data. Please try again.'
        : null;

  // date helpers are used by child components via displayUtils

  const allCourses = progressData?.courseProgress ?? [];
  const selectedCourse = allCourses.find(course => course.id === selectedCourseId);
  const visibleCourses = selectedCourseId
    ? allCourses.filter(course => course.id === selectedCourseId)
    : allCourses;
  const trends = progressData?.performanceTrends ?? [];
  const assessmentTrends = trends.filter((trend) => (trend.scoreCount ?? 0) > 0);
  const studyTimeTrends = progressData?.weeklyProgress ?? [];
  const visibleMasteryTopics = (progressData?.masteryTopics ?? []).filter(
    topic => !selectedCourseId || topic.courseId === selectedCourseId,
  );
  const visibleActivities = (progressData?.recentActivities ?? []).filter(
    activity => !selectedCourseId || activity.courseId === selectedCourseId,
  );
  const visibleDeadlines = (progressData?.upcomingDeadlines ?? []).filter(
    deadline => !selectedCourseId || deadline.courseId === selectedCourseId,
  );
  const assessmentSampleCount = assessmentTrends.reduce(
    (total, trend) => total + (trend.scoreCount ?? 0),
    0,
  );
  const unavailableSections = [
    ...(progressData?.dataWarnings ?? []),
  ];
  const courseState = progressData?.sectionStates?.courses;
  const courseProgressValue =
    courseState === 'unavailable'
      ? 'Unavailable'
      : courseState === 'empty'
        ? 'No enrollments'
        : selectedCourseId
          ? typeof selectedCourse?.progressPercentage === 'number'
            ? `${Math.round(selectedCourse.progressPercentage)}%`
            : 'Unavailable'
          : typeof progressData?.overallProgress === 'number'
            ? `${Math.round(progressData.overallProgress)}%`
          : 'Unavailable';
  const courseProgressSubtitle =
    courseState === 'unavailable'
      ? 'Course data unavailable'
      : courseState === 'empty'
        ? 'No active or completed course enrollments'
        : selectedCourseId
          ? selectedCourse?.progressState === 'unavailable'
            ? 'Selected course progress is unavailable'
            : 'Selected course coverage'
          : courseState === 'partial'
          ? 'Some enrolled course progress is unavailable'
          : typeof progressData?.overallProgress !== 'number'
            ? 'Course workload weights are unavailable'
            : typeof progressData.coursesCompleted === 'number' &&
                typeof progressData.totalCourses === 'number'
              ? `Weighted by estimated course hours · ${progressData.coursesCompleted}/${progressData.totalCourses} courses completed`
              : 'Course totals unavailable';
  const assessmentChartData = {
    labels: assessmentTrends.map((trend) => trend.month),
    datasets: [
      {
        label: 'Average assessment score (%)',
        data: assessmentTrends.map((trend) => trend.score),
        borderColor: 'rgb(99, 102, 241)',
        backgroundColor: 'rgba(99, 102, 241, 0.5)',
      },
    ],
  };
  const studyTimeChartData = {
    labels: (progressData?.weeklyProgress ?? []).map((day) => day.day),
    datasets: [
      {
        label: 'Study hours',
        data: (progressData?.weeklyProgress ?? []).map((day) => day.hours),
        backgroundColor: 'rgba(71, 85, 105, 0.7)',
      },
    ],
  };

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
            onClick={() => void refetch()}
            className="rounded-md border px-3 py-2 text-sm hover:bg-muted"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500" aria-busy={isFetching}>
      <header className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">Progress</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Coverage, assessment results, recorded study time, mastery estimates, and recent learning activity.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Assessment window: {rangeDays} days. Study-time chart: last 7 UTC days. Overall study time and flashcard totals remain learner-wide.
            {dataUpdatedAt > 0
              ? ` Last fetched ${new Date(dataUpdatedAt).toLocaleString()}.`
              : ''}
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Assessment window
            <select
              className="h-10 min-w-36 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={rangeDays}
              onChange={event => {
                const value = event.currentTarget.value;
                if (value === '30') setRangeDays(30);
                else if (value === '90') setRangeDays(90);
                else if (value === '365') setRangeDays(365);
              }}
            >
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
              <option value={365}>Last 12 months</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Course
            <select
              className="h-10 min-w-44 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={selectedCourseId}
              onChange={event => setSelectedCourseId(event.target.value)}
            >
              <option value="">All courses</option>
              {allCourses.map(course => (
                <option key={course.id} value={course.id}>{course.title}</option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void refetch()}
              className="h-10 rounded-md border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setRangeDays(365);
                setSelectedCourseId('');
              }}
              disabled={rangeDays === 365 && selectedCourseId === ''}
              className="h-10 rounded-md border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            >
              Reset
            </button>
          </div>
        </div>
      </header>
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
      <Tabs
        value={activeTab}
        onValueChange={(value) =>
          setActiveTab(value as 'overview' | 'insights' | 'mastery' | 'activity')
        }
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-2 md:grid-cols-4">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="insights">Insights</TabsTrigger>
          <TabsTrigger value="mastery">Mastery</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <div className="mt-4 flex justify-end">
          <ProgressExport progressData={progressData} />
        </div>

        <TabsContent value="overview" className="mt-0 space-y-6">
      {unavailableSections.length > 0 && (
        <Card className="border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-amber-900 dark:text-amber-200">
              Some progress sections are unavailable or partial ({unavailableSections.join(', ')}). The sections below may be incomplete.
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="shrink-0 rounded-md border border-amber-400 px-3 py-1.5 text-sm text-amber-950 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-100 dark:hover:bg-amber-900/40"
            >
              Retry
            </button>
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          icon={Target}
          title={selectedCourseId ? 'Course Progress' : 'Weighted Course Progress'}
          value={courseProgressValue}
          subtitle={courseProgressSubtitle}
          colorClass="bg-indigo-600"
        />
        <StatCard
          icon={Clock}
          title="Study Hours"
          value={
            progressData?.sectionStates?.studyTime === 'unavailable'
              ? 'Unavailable'
              : progressData?.stats?.studyHours ?? 'No data'
          }
          subtitle={
            progressData?.sectionStates?.studyTime === 'empty'
              ? 'No valid completed sessions recorded'
              : 'All-time total from valid completed study sessions'
          }
          colorClass="bg-indigo-500"
        />
        <StatCard
          icon={Trophy}
          title="Achievements"
          value={
            progressData?.sectionStates?.achievements === 'unavailable'
              ? 'Unavailable'
              : progressData?.achievements?.length ?? 0
          }
          subtitle="Earned Badges"
          colorClass="bg-amber-500"
        />
      </div>

      {progressData?.sectionStates?.courses === 'unavailable' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">Course progress is unavailable.</CardContent></Card>
      ) : visibleCourses.length ? (
        <>
          {progressData?.sectionStates?.courses === 'partial' && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Some active enrollments do not have calculable course progress yet.
            </p>
          )}
          <CourseProgressList courses={visibleCourses} />
        </>
      ) : progressData?.sectionStates?.courses === 'empty' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">No course enrollments.</CardContent></Card>
      ) : (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">Enrolled course progress is unavailable.</CardContent></Card>
      )}

      <Card>
        <CardHeader><CardTitle>Upcoming deadlines</CardTitle></CardHeader>
        <CardContent>
          {progressData?.sectionStates?.deadlines === 'unavailable' ? (
            <p className="text-sm text-muted-foreground">Deadline data is unavailable.</p>
          ) : visibleDeadlines.length ? (
            <ul className="space-y-2">
              {[...visibleDeadlines]
                .sort((left, right) => left.daysLeft - right.daysLeft)
                .slice(0, 3)
                .map(deadline => (
                  <li key={deadline.id} className="flex flex-col justify-between gap-1 text-sm sm:flex-row">
                    <span className="font-medium">{deadline.title}</span>
                    <span className="text-muted-foreground">
                      {deadline.course} · {deadline.daysLeft} day{deadline.daysLeft === 1 ? '' : 's'}
                    </span>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No upcoming deadlines.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Goals</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-3 text-sm text-muted-foreground">Review active goals and academic milestones in the owning workspace.</p>
            <Link className="text-sm font-medium underline" href="/study-planner/goals">Open Learning Goals</Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Practice</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-3 text-sm text-muted-foreground">Practice and flashcard scheduling remain dedicated assessment tools.</p>
            <Link className="text-sm font-medium underline" href="/flashcards">Open Flashcards</Link>
          </CardContent>
        </Card>
      </div>
        </TabsContent>

        <TabsContent value="insights" className="mt-0 space-y-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Assessment Trend</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-3 text-xs text-muted-foreground">
                  Completed quiz attempts grouped by UTC calendar month over the selected {rangeDays}-day window. Every retry counts as a separate observation; sample count: {assessmentSampleCount} attempts across the months shown.
                </p>
                {assessmentTrends.length > 0
                  ? (
                    <>
                      <LineChart data={assessmentChartData} height={260} />
                      <ul className="mt-3 space-y-1 text-xs text-muted-foreground" aria-label="Assessment samples by month">
                        {assessmentTrends.map(trend => (
                          <li key={trend.month}>
                            {trend.month}: {trend.score.toFixed(1)}% from {trend.scoreCount} completed attempt{trend.scoreCount === 1 ? '' : 's'}
                          </li>
                        ))}
                      </ul>
                    </>
                  )
                  : progressData?.sectionStates?.assessmentTrends === 'unavailable'
                    ? <p className="py-8 text-center text-sm text-muted-foreground">Assessment trend data is unavailable.</p>
                    : <p className="py-8 text-center text-sm text-muted-foreground">No assessment trend observations are available.</p>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Study time — last 7 days</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-3 text-xs text-muted-foreground">
                  Source: valid completed study sessions. Durations are grouped by their UTC end date; paused time is excluded by the session lifecycle.
                </p>
                {progressData?.sectionStates?.weeklyStudyTime === 'unavailable'
                  ? <p className="py-8 text-center text-sm text-muted-foreground">Study-time data is unavailable.</p>
                  : progressData?.sectionStates?.weeklyStudyTime === 'empty'
                    ? <p className="py-8 text-center text-sm text-muted-foreground">No valid completed study sessions in the last 7 days.</p>
                    : studyTimeTrends.length > 0
                      ? <BarChart data={studyTimeChartData} height={260} />
                      : <p className="py-8 text-center text-sm text-muted-foreground">Study-time data is unavailable.</p>}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="mastery" className="mt-0 space-y-6">
          {progressData?.sectionStates?.mastery === 'unavailable' ? (
            <Card>
              <CardHeader>
                <CardTitle>Mastery analytics unavailable</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">The knowledge estimate service could not be reached.</p>
              </CardContent>
            </Card>
          ) : progressData?.sectionStates?.mastery === 'empty' ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                No Rust-owned BKT knowledge states are recorded for this learner.
              </CardContent>
            </Card>
          ) : visibleMasteryTopics.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>Topic mastery estimates</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {progressData?.sectionStates?.mastery === 'partial' && (
                  <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
                    Some invalid BKT records were omitted; the estimates shown are partial.
                  </p>
                )}
                <p className="text-sm text-muted-foreground">
                  Estimates are read from Rust-owned BKT state. Evidence counts are observations, not a calibrated confidence score; no validated sufficiency threshold or prerequisite graph is available in this view.
                </p>
                {visibleMasteryTopics.map(topic => {
                  return (
                    <div key={topic.topicId} className="rounded-lg border p-3">
                      <p className="font-semibold">{topic.topicName}</p>
                      <p className="text-sm text-muted-foreground">
                        {[topic.courseName, topic.unitName].filter(Boolean).join(' / ') || 'Course context unavailable'}
                      </p>
                      <p className="mt-1 text-sm">
                        {topic.evidenceSufficiency === 'no_evidence'
                          ? 'No qualifying BKT observations are recorded.'
                          : `BKT estimated probability: ${(topic.pKnown * 100).toFixed(0)}%`}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {topic.evidenceSufficiency === 'not_calibrated'
                          ? `Evidence: ${topic.evidenceCount} observations; sufficiency is not calibrated.`
                          : 'Evidence: 0 observations.'}
                        {topic.lastStateUpdatedAt ? ` · Last state update: ${new Date(topic.lastStateUpdatedAt).toLocaleDateString()}` : ''}
                        {topic.freshness === 'stale'
                          ? ' · Stale: last update is older than 30 days; not current.'
                          : topic.freshness === 'current'
                            ? ' · Updated within the last 30 days.'
                            : ''}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">This is a probabilistic BKT estimate, not a direct examination score.</p>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                Mastery state is not available.
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="activity" className="mt-0 space-y-6">
          <p className="text-sm text-muted-foreground">
            Recent canonical activity only (up to 20 records). This view does not yet support pagination or claim to show complete history; synchronization status is not stored in these activity records.
          </p>
          {progressData?.sectionStates?.activities === 'unavailable' ? (
            <Card><CardContent className="p-4 text-sm text-muted-foreground">Activity history is unavailable.</CardContent></Card>
          ) : progressData?.sectionStates?.activities === 'empty' ? (
            <Card><CardContent className="p-4 text-sm text-muted-foreground">No recent activity is recorded.</CardContent></Card>
          ) : (
            <>
              {progressData?.sectionStates?.activities === 'partial' && (
                <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
                  Some activity records were missing stable IDs and were omitted.
                </p>
              )}
              {selectedCourseId && visibleActivities.length === 0 ? (
                <Card><CardContent className="p-4 text-sm text-muted-foreground">No recent activity is associated with this course.</CardContent></Card>
              ) : (
                <ActivitiesList activities={visibleActivities} />
              )}
            </>
          )}
          {progressData?.sectionStates?.achievements === 'unavailable' ? (
            <Card><CardContent className="p-4 text-sm text-muted-foreground">Achievements are unavailable.</CardContent></Card>
          ) : (
            <AchievementsList achievements={progressData?.achievements} />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
};
