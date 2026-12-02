'use client';

import React, { useMemo, useState, useEffect } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { Target, Trophy, Clock, BookOpen, ClipboardCheck } from 'lucide-react';
// date helpers provided by displayUtils
import type {
  FlashcardStats,
  MasteryTopic,
  ProgressData,
} from '@/shared/types/progressInterface';
import { useSession } from 'next-auth/react';
// progressUtils helpers not needed in this consolidated dashboard
import CourseProgressList from '@/features/learning-management/components/progress/CourseProgressList';
import { usePageHeader } from '@/core/providers/HeaderContext';
import progressService from '@/features/learning-management/services/progressService';
import { StatCard } from '@/shared/components/ui/StatCard';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/ui/tabs';
import ProgressExport from '@/features/learning-management/components/progress/ProgressExport';
import FlashcardStatsCard from '@/features/learning-management/components/progress/FlashcardStatsCard';
import ProgressInsights from '@/features/learning-management/components/progress/ProgressInsights';
import MasteryTopicsSection from '@/features/learning-management/components/progress/MasteryTopicsSection';
import ProgressActivitySection from '@/features/learning-management/components/progress/ProgressActivitySection';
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
    data: dashboardData,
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
    queryKey: ['progress-dashboard-flashcards', userId, selectedCourseId],
    queryFn: () => {
      if (!userId) throw new Error('Authenticated learner is unavailable.');
      return progressService.getMyFlashcardStats(userId, {
        ...(selectedCourseId ? { courseId: selectedCourseId } : {}),
      });
    },
    enabled: sessionStatus !== 'loading' && Boolean(userId),
    staleTime: 60_000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(userId) },
    throwOnError: false,
  });
  const progressData = useMemo(() => {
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
    dashboardData,
    masteryQuery.data,
    masteryQuery.isError,
    flashcardQuery.data,
    flashcardQuery.isError,
  ]);
  const refreshAll = () =>
    Promise.all([
      refetch(),
      masteryQuery.refetch(),
      flashcardQuery.refetch(),
    ]);
  const error =
    sessionStatus !== 'loading' && !userId
      ? 'Sign in to view your progress.'
      : queryError
        ? 'Failed to load progress data. Please try again.'
        : null;

  // date helpers are used by child components via displayUtils

  const allCourses = progressData?.courseProgress ?? [];
  const publishedCourses = allCourses.filter(
    course => course.courseAvailabilityState === 'available',
  );
  const coursesWithCurriculum = publishedCourses.filter(
    course => course.progressState !== 'empty',
  );
  const noCurrentCourses =
    allCourses.length > 0 &&
    allCourses.every(
      course =>
        course.courseAvailabilityState === 'archived' ||
        course.courseAvailabilityState === 'unpublished',
    );
  const noPublishedUnits =
    publishedCourses.length > 0 &&
    publishedCourses.every(course => course.progressState === 'empty');
  const selectedCourse = allCourses.find(course => course.id === selectedCourseId);
  const visibleCourses = selectedCourseId
    ? allCourses.filter(course => course.id === selectedCourseId)
    : allCourses;
  const nextCourse = visibleCourses.find(
    course =>
      course.progressState === 'available' &&
      course.progressPercentage !== null &&
      course.progressPercentage < 100,
  );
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
  const assessmentAverage =
    assessmentSampleCount > 0
      ? assessmentTrends.reduce(
          (total, trend) => total + trend.score * (trend.scoreCount ?? 0),
          0,
        ) / assessmentSampleCount
      : null;
  const topicCoverageCourses = selectedCourseId
    ? selectedCourse && selectedCourse.courseAvailabilityState === 'available'
      ? [selectedCourse]
      : []
    : publishedCourses;
  const topicCoverageAvailable = topicCoverageCourses.length > 0 &&
    topicCoverageCourses.every(course =>
      course.completedTopics !== null &&
      course.completedTopics !== undefined &&
      course.totalTopics !== null &&
      course.totalTopics !== undefined,
    );
  const completedTopicCount = topicCoverageAvailable
    ? topicCoverageCourses.reduce((total, course) => total + (course.completedTopics ?? 0), 0)
    : null;
  const totalTopicCount = topicCoverageAvailable
    ? topicCoverageCourses.reduce((total, course) => total + (course.totalTopics ?? 0), 0)
    : null;
  const dataWarnings = [
    ...(progressData?.dataWarnings ?? []),
  ];
  const courseState = progressData?.sectionStates?.courses;
  const courseProgressValue =
    courseState === 'unavailable'
      ? 'Unavailable'
      : courseState === 'empty'
        ? 'No enrollments'
        : selectedCourseId
          ? selectedCourse?.courseAvailabilityState === 'archived'
            ? 'Unavailable'
            : selectedCourse?.progressState === 'empty'
              ? 'No published units'
              : typeof selectedCourse?.progressPercentage === 'number'
                ? `${Math.round(selectedCourse.progressPercentage)}%`
                : 'Unavailable'
          : noCurrentCourses
            ? 'No current courses'
            : noPublishedUnits
              ? 'No published units'
              : typeof progressData?.overallProgress === 'number'
                ? `${Math.round(progressData.overallProgress)}%`
                : 'Unavailable';
  const courseProgressSubtitle =
    courseState === 'unavailable'
      ? 'Course data unavailable'
      : courseState === 'empty'
        ? 'No active or completed course enrollments'
        : selectedCourseId && selectedCourse?.courseAvailabilityState === 'archived'
          ? 'Archived enrollment; progress retained as historical only'
          : selectedCourseId && selectedCourse?.courseAvailabilityState === 'unpublished'
            ? 'The course is not currently published; progress is not calculated.'
          : selectedCourseId && selectedCourse?.progressState === 'empty'
            ? 'No published units are available to measure.'
            : selectedCourseId && selectedCourse?.progressState === 'unavailable'
              ? 'Selected course progress is unavailable'
              : noCurrentCourses
                ? 'Only historical or inaccessible course enrollments are available.'
                : noPublishedUnits
                  ? 'The currently published courses have no published units.'
                  : courseState === 'partial'
                    ? 'Some current course progress is unavailable; archived enrollments are historical only'
                    : typeof progressData?.overallProgress !== 'number'
                      ? 'Course workload weights are unavailable'
                      : `${coursesWithCurriculum.filter(course => course.completed === true).length}/${coursesWithCurriculum.length} published courses with curriculum completed · weighted by estimated hours`;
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
    <div className="space-y-6 animate-in fade-in duration-500" aria-busy={isFetching || masteryQuery.isFetching || flashcardQuery.isFetching}>
      <header className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight">Progress</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Coverage, assessment results, recorded study time, mastery estimates, and recent learning activity.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Assessment window: {rangeDays} days. Study-time chart: last 7 UTC days. Study time remains learner-wide; flashcard counts follow the course filter.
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
              onClick={() => void refreshAll()}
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
          <ProgressExport
            progressData={progressData}
            filters={{ rangeDays, courseId: selectedCourseId || undefined }}
          />
        </div>

        <TabsContent value="overview" className="mt-0 space-y-6">
      {dataWarnings.length > 0 && (
        <Card className="border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-amber-900 dark:text-amber-200">
              Some sections are incomplete or a refresh failed ({dataWarnings.join(', ')}). Available data is shown where possible.
            </p>
            <button
              type="button"
              onClick={() => void refreshAll()}
              className="shrink-0 rounded-md border border-amber-400 px-3 py-1.5 text-sm text-amber-950 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-100 dark:hover:bg-amber-900/40"
            >
              Retry
            </button>
          </CardContent>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <StatCard
          icon={Target}
          title={selectedCourseId ? 'Course Progress' : 'Weighted Course Progress'}
          value={courseProgressValue}
          subtitle={courseProgressSubtitle}
          colorClass="bg-indigo-600"
        />
        <StatCard
          icon={BookOpen}
          title="Published topic coverage"
          value={
            courseState === 'unavailable'
              ? 'Unavailable'
              : courseState === 'empty'
                ? 'No enrollments'
                : selectedCourse?.courseAvailabilityState === 'archived'
                  ? 'Unavailable'
                  : noCurrentCourses
                    ? 'No current courses'
                  : noCurrentCourses
                    ? 'No current courses'
                    : completedTopicCount === null || totalTopicCount === null
                      ? 'Partial'
                      : totalTopicCount === 0
                        ? 'No published topics'
                        : `${completedTopicCount}/${totalTopicCount}`
          }
          subtitle="Completed topics in the currently published curriculum"
          colorClass="bg-teal-600"
        />
        <StatCard
          icon={ClipboardCheck}
          title="Assessment average"
          value={
            progressData?.sectionStates?.assessmentTrends === 'unavailable'
              ? 'Unavailable'
              : assessmentAverage === null
                ? 'No attempts'
                : `${assessmentAverage.toFixed(1)}%`
          }
          subtitle={
            assessmentAverage === null
              ? `Completed attempts · last ${rangeDays} days`
              : `${assessmentSampleCount} completed attempt${assessmentSampleCount === 1 ? '' : 's'} · last ${rangeDays} days`
          }
          colorClass="bg-violet-600"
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
        <Card><CardContent className="p-4 text-sm text-muted-foreground">
          {typeof progressData.totalCourses === 'number' && progressData.totalCourses > 0
            ? 'Active enrollments exist, but course progress is unavailable.'
            : 'Course enrollment data is unavailable.'}
        </CardContent></Card>
      ) : visibleCourses.length ? (
        <>
          {progressData?.sectionStates?.courses === 'partial' && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Some enrollment progress is unavailable. Archived enrollments remain visible as historical records and are excluded from current totals.
            </p>
          )}
          <CourseProgressList courses={visibleCourses} />
        </>
      ) : progressData?.sectionStates?.courses === 'empty' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">No course enrollments.</CardContent></Card>
      ) : progressData?.sectionStates?.courses === 'partial' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">
          Enrollment records were returned, but course progress details were malformed or unavailable.
        </CardContent></Card>
      ) : (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">Enrolled course progress is unavailable.</CardContent></Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <FlashcardStatsCard
          stats={progressData?.flashcards}
          isLoading={flashcardQuery.isPending && !flashcardQuery.data}
          isRefreshingWithError={flashcardQuery.isError}
          courseScoped={Boolean(selectedCourseId)}
        />
        <Card>
          <CardHeader><CardTitle>Next action</CardTitle></CardHeader>
          <CardContent>
            {nextCourse && typeof nextCourse.progressPercentage === 'number' ? (
              <>
                <p className="mb-1 font-medium">Continue {nextCourse.title}</p>
                <p className="mb-3 text-sm text-muted-foreground">
                  Current recorded course progress: {nextCourse.progressPercentage}%.
                </p>
                <Link
                  href={`/courses/${encodeURIComponent(nextCourse.id)}`}
                  className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Open course
                </Link>
              </>
            ) : progressData?.sectionStates?.courses === 'unavailable' ||
              progressData?.sectionStates?.courses === 'partial' ? (
              <p className="text-sm text-muted-foreground">
                Course progress is insufficient to suggest a next course.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                No incomplete enrolled courses are available.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Upcoming deadlines</CardTitle></CardHeader>
        <CardContent>
          {progressData?.sectionStates?.deadlines === 'unavailable' ? (
            <p className="text-sm text-muted-foreground">Deadline data is unavailable.</p>
          ) : visibleDeadlines.length ? (
            <>
              {progressData?.sectionStates?.deadlines === 'partial' && (
                <p className="mb-3 text-sm text-amber-700 dark:text-amber-300" role="status">
                  Some deadline records could not be displayed; this list may be incomplete.
                </p>
              )}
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
            </>
          ) : progressData?.sectionStates?.deadlines === 'partial' ? (
            <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
              Some deadline records could not be displayed; no valid records remain to show.
            </p>
          ) : progressData?.sectionStates?.deadlines === 'empty' ? (
            <p className="text-sm text-muted-foreground">No upcoming deadlines.</p>
          ) : selectedCourseId ? (
            <p className="text-sm text-muted-foreground">No upcoming deadlines are associated with this course.</p>
          ) : (
            <p className="text-sm text-muted-foreground">Deadline data is unavailable.</p>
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
          <CardHeader><CardTitle>Important milestones</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-3 text-sm text-muted-foreground">
              {progressData?.sectionStates?.achievements === 'unavailable'
                ? 'Milestone data is unavailable.'
                : progressData?.achievements?.length
                  ? `${progressData.achievements.length} earned milestone${progressData.achievements.length === 1 ? '' : 's'} recorded.`
                  : 'No earned milestones are recorded.'}
            </p>
            <Link className="text-sm font-medium underline" href="/profile/achievements">
              View milestones
            </Link>
          </CardContent>
        </Card>
      </div>
        </TabsContent>

        <TabsContent value="insights" className="mt-0 space-y-6">
          <ProgressInsights
            assessmentTrends={assessmentTrends}
            assessmentState={progressData?.sectionStates?.assessmentTrends}
            weeklyProgress={studyTimeTrends}
            weeklyState={progressData?.sectionStates?.weeklyStudyTime}
            rangeDays={rangeDays}
            courseScoped={Boolean(selectedCourseId)}
          />
        </TabsContent>

        <TabsContent value="mastery" className="mt-0 space-y-6">
          <MasteryTopicsSection
            topics={visibleMasteryTopics}
            state={progressData?.sectionStates?.mastery}
            isLoading={masteryQuery.isPending && !masteryQuery.data}
            isRefreshError={masteryQuery.isError && Boolean(masteryQuery.data)}
            courseScoped={Boolean(selectedCourseId)}
          />
        </TabsContent>

        <TabsContent value="activity" className="mt-0 space-y-6">
          <ProgressActivitySection
            activities={visibleActivities}
            state={progressData?.sectionStates?.activities}
            isRefreshError={Boolean(queryError)}
            courseScoped={Boolean(selectedCourseId)}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
};
