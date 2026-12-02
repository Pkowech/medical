'use client';

import React, { useState, useEffect } from 'react';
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

  const [progressData, setProgressData] = useState<ProgressData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeTab, setActiveTab] = useState<'overview' | 'insights' | 'mastery' | 'activity'>('overview');

  useEffect(() => {
    const userId = session?.user?.id;
    let active = true;

    const fetchProgressData = async () => {
      if (sessionStatus === 'loading') return;
      if (!userId) {
        setError('Sign in to view your progress.');
        setIsLoading(false);
        return;
      }

      try {
        setIsLoading(true);
        setError(null);

        const data = await progressService.getAllProgressData(userId);
        if (!active) return;
        setProgressData(data);
      } catch (error) {
        console.error('Error loading progress data:', error);
        if (active) setError('Failed to load progress data. Please try again.');
      } finally {
        if (active) setIsLoading(false);
      }
    };

    fetchProgressData();
    return () => {
      active = false;
    };
  }, [session?.user?.id, sessionStatus, reloadKey]);

  // date helpers are used by child components via displayUtils

  const trends = progressData?.performanceTrends ?? [];
  const assessmentTrends = trends.filter((trend) => (trend.scoreCount ?? 0) > 0);
  const studyTimeTrends = progressData?.weeklyProgress ?? [];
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
        : typeof progressData?.overallProgress === 'number'
          ? `${Math.round(progressData.overallProgress)}%`
          : 'Unavailable';
  const courseProgressSubtitle =
    courseState === 'unavailable'
      ? 'Course data unavailable'
      : courseState === 'empty'
        ? 'No active or completed course enrollments'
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

  if (isLoading) {
    return (
      <div className="flex min-h-[30vh] items-center justify-center" role="status" aria-live="polite">
        <span className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-indigo-600" />
        <span className="sr-only">Loading progress data</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-[30vh] flex-col items-center justify-center gap-3 text-center">
        <p className="font-medium text-destructive" role="alert">{error}</p>
        <button
          type="button"
          onClick={() => setReloadKey((key) => key + 1)}
          className="rounded-md border px-3 py-2 text-sm hover:bg-muted"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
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
              onClick={() => setReloadKey((key) => key + 1)}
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
          title="Weighted Course Progress"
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
      ) : progressData?.courseProgress?.length ? (
        <>
          {progressData.sectionStates?.courses === 'partial' && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Some active enrollments do not have calculable course progress yet.
            </p>
          )}
          <CourseProgressList courses={progressData.courseProgress} />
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
          ) : progressData?.upcomingDeadlines?.length ? (
            <ul className="space-y-2">
              {[...progressData.upcomingDeadlines]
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
            <a className="text-sm font-medium underline" href="/study-planner/goals">Open Learning Goals</a>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Practice</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-3 text-sm text-muted-foreground">Practice and flashcard scheduling remain dedicated assessment tools.</p>
            <a className="text-sm font-medium underline" href="/flashcards">Open Flashcards</a>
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
                  Completed quiz attempts grouped by UTC calendar month. Every retry counts as a separate observation; sample count: {assessmentSampleCount} attempts across the months shown.
                </p>
                {assessmentTrends.length > 0
                  ? <LineChart data={assessmentChartData} height={260} />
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
          ) : progressData?.masteryTopics && progressData.masteryTopics.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>Topic mastery estimates</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Estimates are read from Rust-owned BKT state. Evidence counts are observations, not a calibrated confidence score; no validated sufficiency threshold or prerequisite graph is available in this view.
                </p>
                {progressData.masteryTopics.map(topic => {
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
            <ActivitiesList activities={progressData?.recentActivities} />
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
