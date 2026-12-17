'use client';

import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  Clock,
  TrendingUp,
  BarChart3,
  Target,
  ChevronRight,
  ArrowRight,
  XCircle,
  Calendar,
  BookMarked,
  ClipboardList,
  AlertCircle,
  PlayCircle,
  GraduationCap,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { usePageHeader } from '@/core/providers/HeaderContext';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import type { Deadline } from '@/shared/types';
import { StatCard } from '@/shared/components/ui/StatCard';
import { useStudy } from '@/features/learning-management/study/hooks/useStudy';
import { useProgress } from '@/shared/hooks/useProgress';
import { GoalsProgressWidget } from '@/features/learning-management/components/goals/goals-progress-widget';
import apiService from '@/features/auth/services/apiClient';
import type { PerformanceData } from '@/shared/types/analyticsInterface';

const MedicalEducationDashboard = () => {
  const { user } = useAuthStore();
  const { setHeader } = usePageHeader();
  const router = useRouter();
  const firstName = user?.firstName?.trim();
  const displayName = firstName
    ? `${firstName.charAt(0).toUpperCase()}${firstName.slice(1).toLowerCase()}`
    : 'User';
  const { getResumePoint } = useStudy();
  const [selectedTrendMetric, setSelectedTrendMetric] = useState<'score' | 'hours'>('score');

  // Set page header for dashboard
  useEffect(() => {
    setHeader({
      title: `Welcome back, ${displayName}!`,
      description: 'Your Daily Briefing',
    });

    return () => {
      // Clear header when component unmounts
      setHeader(null);
    };
  }, [displayName, setHeader]);

  // TanStack Query integration for fetching progress data
  const { 
    progressData: rawData, 
    isLoading, 
    error, 
    refetch,
  } = useProgress();
  const {
    data: performanceSummary,
    isLoading: isPerformanceSummaryLoading,
    error: performanceSummaryError,
  } = useQuery<PerformanceData>({
    queryKey: ['dashboardAssessmentSummary', user?.id],
    queryFn: async () => {
      const response = await apiService.get<PerformanceData>('/assessment-progress/summary');
      return response.data;
    },
    enabled: !!user?.id,
    staleTime: 60_000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
    throwOnError: false,
  });

  // Use real data from backend
  const data = rawData || null;

  // Manual refetch handler for user-initiated refresh
  const handleRefetch = () => {
    refetch();
  };

  // Error state with retry capability
  if (error) {
    return (
      <div className="min-h-screen bg-background p-6 flex items-center justify-center">
        <div className="text-center max-w-md">
          <XCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-foreground dark:text-foreground mb-2">Failed to load dashboard</h2>
          <p className="text-muted-foreground dark:text-muted-foreground mb-4">
            {error instanceof Error ? error.message : 'An unexpected error occurred'}
          </p>
          <button
            onClick={handleRefetch}
            className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors"
          >
            Retry Loading
          </button>
        </div>
      </div>
    );
  }

  // Loading state with better UX
  if (isLoading || !data) {
    return (
      <div className="min-h-screen bg-background py-2 sm:py-3 md:py-4" aria-label="Loading student dashboard">
        <div className="mx-auto max-w-screen-2xl space-y-4">
          <div className="grid gap-4 md:grid-cols-12">
            <div className="h-64 animate-pulse rounded-3xl bg-secondary dark:bg-card md:col-span-8" />
            <div className="h-64 animate-pulse rounded-3xl bg-secondary dark:bg-card md:col-span-4" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="h-28 animate-pulse rounded-2xl bg-secondary dark:bg-card" />
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="h-20 animate-pulse rounded-2xl bg-secondary dark:bg-card" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Narrow `data.stats` (which may be `unknown`) into a known shape for safe access
  type StatsShape = {
    overallProgress?: number;
    coursesCompleted?: number;
    totalCourses?: number;
    averageScore?: number;
    streak?: number;
    quizzesCompleted?: number;
    studyHours?: number;
    totalStudyTime?: number;
    studyHoursChange?: number;
    lastActivity?: string | null;
  };

  const stats: StatsShape =
    data.stats &&
    typeof data.stats === 'object' &&
    !Array.isArray(data.stats)
      ? (data.stats as StatsShape)
      : {};
  const streakValue =
    data.sectionStates?.streaks === 'empty'
      ? 0
      : data.sectionStates?.streaks === 'unavailable' ||
          typeof stats.streak !== 'number' ||
          !Number.isFinite(stats.streak)
        ? null
        : stats.streak;
  const studyHoursValue =
    data.sectionStates?.studyTime === 'empty'
      ? 0
      : data.sectionStates?.studyTime === 'unavailable' ||
          typeof stats.studyHours !== 'number' ||
          !Number.isFinite(stats.studyHours)
        ? null
        : stats.studyHours;

  const assessmentScoresByMonth = (performanceSummary?.learningTrends || []).reduce<
    Record<string, { year: number; month: number; total: number; count: number }>
  >((monthlyScores, trend) => {
    const date = new Date(trend.date);
    if (!Number.isFinite(date.getTime()) || !Number.isFinite(trend.score)) return monthlyScores;
    const key = `${date.getFullYear()}-${date.getMonth()}`;
    const current = monthlyScores[key] || {
      year: date.getFullYear(),
      month: date.getMonth(),
      total: 0,
      count: 0,
    };
    monthlyScores[key] = { ...current, total: current.total + trend.score, count: current.count + 1 };
    return monthlyScores;
  }, {});
  const assessmentTrends = Object.values(assessmentScoresByMonth)
    .sort((left, right) => left.year - right.year || left.month - right.month)
    .slice(-6)
    .map(month => ({
      label: new Date(month.year, month.month, 1).toLocaleString('default', { month: 'short' }),
      value: Math.round(month.total / month.count),
    }));
  const trendPoints = selectedTrendMetric === 'score'
    ? assessmentTrends
    : (data.weeklyProgress || []).map(point => ({ label: point.day, value: point.hours }));
  const hasTrendHistory = assessmentTrends.length > 0
    || (data.weeklyProgress || []).some(point => point.hours > 0);
  const hasTrendData = selectedTrendMetric === 'score'
    ? trendPoints.length > 0
    : trendPoints.some(point => point.value > 0);
  const hasFlashcardActivity = Boolean(
    data.flashcards?.status === 'unavailable' ||
      data.flashcards?.status === 'partial' ||
      data.flashcards?.due ||
      data.flashcards?.mastered ||
      data.flashcards?.notMastered,
  );
  const enrolledCourses = data.courseData?.filter(
    course => course.progressPercentage === null || course.progressPercentage < 100,
  ) ?? [];
  const completedCourseCount = data.courseData?.filter(
    course => course.progressPercentage !== null && course.progressPercentage >= 100,
  ).length ?? 0;
  const inProgressCourseCount = enrolledCourses.filter(
    course => course.progressPercentage !== null,
  ).length;
  const courseProgressUnavailable =
    data.sectionStates?.courses === 'unavailable' ||
    data.sectionStates?.courses === 'partial' ||
    data.courseData?.some(course => course.progressPercentage === null) === true;
  const totalCourseCount =
    data.sectionStates?.courses === 'unavailable'
      ? 'Unavailable'
      : data.totalCourses ?? data.courseData?.length ?? 'Unavailable';
  const activeCourse =
    data.courseData?.find(
      course => course.progressPercentage !== null && course.progressPercentage < 100,
    ) ??
    data.courseData?.find(course => course.progressPercentage === null);
  const firstCourse = data.courseData?.[0];
  const displayCourse = activeCourse ?? firstCourse;
  const openCourse = (course: {
    id?: string;
    unitId?: string;
    nextTopicId?: string;
  }) => {
    if (course.id && course.unitId && course.nextTopicId) {
      router.push(
        `/courses/${course.id}/units/${course.unitId}?topicId=${encodeURIComponent(course.nextTopicId)}`,
      );
      return;
    }
    if (course.id && course.unitId) {
      router.push(`/courses/${course.id}/units/${course.unitId}`);
      return;
    }
    if (course.id) {
      router.push(`/courses/${course.id}`);
      return;
    }
    router.push('/courses');
  };

  const handlePracticeQuiz = () => {
    const hasRealUnit = (course: { unitId?: string }) =>
      Boolean(course.unitId && !course.unitId.startsWith('placeholder-'));
    const enrolledUnit =
      data.courseData?.find(
        course =>
          (course.progressPercentage === null || course.progressPercentage < 100) &&
          hasRealUnit(course),
      ) ??
      data.courseData?.find(hasRealUnit);
    if (enrolledUnit?.unitId) {
      router.push(`/quiz/unit/${enrolledUnit.unitId}`);
      return;
    }
    router.push('/courses');
  };

  const handleContinueLearning = async () => {
    if (!displayCourse?.id) {
      router.push('/courses');
      return;
    }

    try {
      const resumePoint = await getResumePoint(displayCourse.id);
      if (resumePoint && 'id' in resumePoint && resumePoint.unitId) {
        router.push(
          `/courses/${displayCourse.id}/units/${resumePoint.unitId}?topicId=${encodeURIComponent(String(resumePoint.id))}`,
        );
        return;
      }
      if (resumePoint && 'unitId' in resumePoint && resumePoint.unitId) {
        router.push(`/courses/${displayCourse.id}/units/${resumePoint.unitId}`);
        return;
      }
    } catch (resumeError) {
      console.error('Failed to resume course from dashboard:', resumeError);
    }

    openCourse(displayCourse);
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'high':
        return 'border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-500/10';
      case 'medium':
        return 'border-yellow-200 dark:border-yellow-900/50 bg-yellow-50 dark:bg-yellow-500/10';
      default:
        return 'border-blue-200 dark:border-indigo-900/50 bg-blue-50 dark:bg-indigo-500/10';
    }
  };

  const getPriorityBadge = (priority: string) => {
    switch (priority) {
      case 'high':
        return 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400';
      case 'medium':
        return 'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400';
      default:
        return 'bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-blue-400';
    }
  };

  // Format lastUpdated timestamp for display
  const formatLastUpdated = (timestamp?: number): string => {
    if (!timestamp) return 'Not synced';
    const now = Date.now();
    const diffMs = now - timestamp;
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d ago`;
  };

  return (
    <div className="min-h-[calc(100dvh-4rem)] w-full min-w-0 bg-background py-2 sm:py-3 md:py-4">
      <div className="mx-auto w-full max-w-screen-2xl min-w-0 space-y-4">
        <section className="grid grid-cols-1 gap-4 md:grid-cols-12" aria-label="Study overview">
          <div className="relative isolate overflow-hidden rounded-2xl border border-border bg-linear-to-br from-white via-blue-50 to-slate-50 p-5 text-foreground shadow-sm dark:from-slate-950 dark:via-slate-950 dark:to-slate-900 sm:p-6 lg:p-7 md:col-span-8">
            <div className="pointer-events-none absolute -right-16 -top-24 -z-10 h-72 w-72 rounded-full bg-blue-500/15 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-32 right-1/4 -z-10 h-64 w-64 rounded-full bg-sky-400/10 blur-3xl" />
            <div className="flex h-full flex-col justify-between gap-6 lg:gap-8">
              <div>
                <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground dark:border-white/10 dark:bg-card/5 dark:text-muted-foreground sm:mb-5">
                  <GraduationCap className="h-4 w-4 text-blue-600 dark:text-blue-300" />
                  My learning
                </div>
                <h2 className="max-w-xl text-xl font-semibold tracking-tight sm:text-2xl lg:text-3xl">
                  {activeCourse
                    ? 'Continue where you left off'
                    : firstCourse
                      ? 'Your courses are ready to review'
                      : 'Build your next study habit'}
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground dark:text-muted-foreground sm:text-base">
                  {activeCourse
                    ? 'Pick up your course progress and keep moving through the next lesson.'
                    : firstCourse
                      ? 'Revisit a completed course or choose a new path to keep learning.'
                      : 'Explore your courses and choose a lesson to get started.'}
                </p>
              </div>

              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-5">
                <div className="min-w-0">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground dark:text-muted-foreground">
                    {activeCourse ? 'Up next in your learning' : firstCourse ? 'Ready to review' : 'Your course library'}
                  </p>
                  <p className="mt-1 truncate text-lg font-semibold text-foreground dark:text-foreground">
                    {displayCourse?.name || 'Browse available courses'}
                  </p>
                  {displayCourse && (
                    <div className="mt-4 flex items-center gap-3">
                      {displayCourse.progressPercentage === null ? (
                        <span className="text-xs font-medium text-muted-foreground dark:text-muted-foreground">
                          Course progress unavailable
                        </span>
                      ) : (
                        <>
                          <div
                            className="h-2 w-48 max-w-[55vw] overflow-hidden rounded-full bg-secondary dark:bg-card/15"
                            role="progressbar"
                            aria-label={`${displayCourse.name} progress`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={Math.min(100, Math.max(0, displayCourse.progressPercentage))}
                          >
                            <div
                              className="h-full rounded-full bg-blue-600 transition-[width] dark:bg-blue-400"
                              style={{ width: `${Math.min(100, Math.max(0, displayCourse.progressPercentage))}%` }}
                            />
                          </div>
                          <span className="text-xs font-medium text-muted-foreground dark:text-muted-foreground">
                            {Math.round(displayCourse.progressPercentage)}% complete
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto">
                  <button
                    type="button"
                    onClick={handleContinueLearning}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:bg-blue-500 dark:hover:bg-blue-400 dark:focus-visible:ring-offset-slate-950 sm:w-auto"
                  >
                    {activeCourse ? 'Continue learning' : firstCourse ? 'Review a course' : 'Explore courses'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-5 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-sm sm:p-6 md:col-span-4">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground dark:text-muted-foreground">
                <Target className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Your study rhythm
              </div>
              <div className="mt-4 grid grid-cols-2 divide-x divide-border dark:divide-border sm:mt-5">
                <div className="pr-4">
                  <p className="text-3xl font-semibold tracking-tight text-foreground dark:text-foreground">
                    {streakValue ?? 'Unavailable'}
                    <span className="ml-1 text-sm font-medium text-muted-foreground dark:text-muted-foreground">
                      {streakValue === null ? '' : streakValue === 1 ? 'day' : 'days'}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground dark:text-muted-foreground">Current streak</p>
                </div>
                <div className="pl-4">
                  <p className="text-3xl font-semibold tracking-tight text-foreground dark:text-foreground">
                    {studyHoursValue ?? 'Unavailable'}
                    <span className="ml-1 text-sm font-medium text-muted-foreground dark:text-muted-foreground">
                      {studyHoursValue === null ? '' : studyHoursValue === 1 ? 'hr' : 'hrs'}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground dark:text-muted-foreground">Study time</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="quick-actions-heading" className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 id="quick-actions-heading" className="text-base font-semibold text-foreground sm:text-lg">Quick actions</h2>
              <p className="text-xs text-muted-foreground sm:text-sm">Pick up a study task in one tap.</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            {[
              { label: activeCourse ? 'Continue learning' : 'Explore courses', icon: PlayCircle, action: handleContinueLearning, tint: 'text-emerald-600 dark:text-emerald-400', fill: 'bg-emerald-500/10' },
              { label: 'Practice quiz', icon: ClipboardList, action: handlePracticeQuiz, tint: 'text-blue-600 dark:text-blue-400', fill: 'bg-blue-500/10' },
              { label: 'Plan a session', icon: Calendar, action: () => router.push('/study-planner'), tint: 'text-violet-600 dark:text-violet-400', fill: 'bg-violet-500/10' },
              { label: 'View progress', icon: TrendingUp, action: () => router.push('/progress'), tint: 'text-amber-600 dark:text-amber-400', fill: 'bg-amber-500/10' },
            ].map(({ label, icon: Icon, action, tint, fill }) => (
              <button
                key={label}
                type="button"
                onClick={action}
                className="group flex min-h-[5.5rem] min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-background/60 px-3 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:min-h-20 sm:flex-col sm:items-start sm:justify-center"
              >
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${fill} ${tint}`}>
                  <Icon aria-hidden="true" className="h-5 w-5" />
                </span>
                <span className="text-sm font-medium leading-snug text-foreground">{label}</span>
              </button>
            ))}
          </div>
        </section>

        {/* Recent learning outcomes */}
        <section aria-labelledby="learning-snapshot" className="space-y-3">
          <div>
            <h2 id="learning-snapshot" className="text-lg font-semibold text-foreground">
              Your learning snapshot
            </h2>
            <p className="text-sm text-muted-foreground">A quick look at your recent progress.</p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            <StatCard
              icon={GraduationCap}
              title="Courses"
              value={totalCourseCount}
              subtitle="Active and completed"
              colorClass="bg-indigo-600"
              onClick={() => router.push('/courses')}
            />
            <StatCard
              icon={PlayCircle}
              title="In progress"
              value={courseProgressUnavailable ? 'Unavailable' : inProgressCourseCount}
              subtitle={courseProgressUnavailable ? 'Some course progress is unavailable' : 'Ready to continue'}
              colorClass="bg-emerald-600"
              onClick={() => router.push('/courses')}
            />
            <StatCard
              icon={BookMarked}
              title="Completed"
              value={courseProgressUnavailable ? 'Unavailable' : completedCourseCount}
              subtitle={courseProgressUnavailable ? 'Some course progress is unavailable' : 'Courses finished'}
              colorClass="bg-violet-600"
              onClick={() => router.push('/courses')}
            />
            <StatCard
                icon={ClipboardList}
                title="Quizzes"
                value={isPerformanceSummaryLoading
                  ? '…'
                  : performanceSummaryError
                    ? '—'
                    : performanceSummary?.totalAttempts ?? 0}
                subtitle={performanceSummaryError
                  ? 'Unavailable'
                  : `${performanceSummary?.totalAttempts === 1 ? 'Attempt' : 'Attempts'} completed`}
                colorClass="bg-blue-600"
                onClick={() => router.push('/assessment?tab=history')}
              />
              <StatCard
                icon={Target}
                title="Avg Score"
                value={isPerformanceSummaryLoading
                  ? 'Loading…'
                  : performanceSummaryError
                    ? 'Unavailable'
                    : performanceSummary?.totalAttempts
                      ? `${performanceSummary.overallScore.toFixed(1)}%`
                      : '—'}
                subtitle={performanceSummaryError
                  ? 'Unavailable'
                  : performanceSummary?.totalAttempts
                    ? `${performanceSummary.totalAttempts} ${performanceSummary.totalAttempts === 1 ? 'assessment' : 'assessments'}`
                    : 'No scores yet'}
                colorClass="bg-sky-600"
                onClick={() => router.push('/progress')}
              />
          </div>
        </section>

        <div className={`grid grid-cols-1 items-start gap-4 ${hasFlashcardActivity ? 'lg:grid-cols-3' : ''}`}>
          {hasFlashcardActivity && (
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <BookMarked className="h-5 w-5 text-indigo-500" />
                    <h3 className="font-semibold text-foreground dark:text-foreground">Daily flashcards</h3>
                  </div>
                </div>
                {data.flashcards?.status === 'unavailable' && (
                  <p className="mb-3 text-sm text-amber-700 dark:text-amber-300" role="status">
                    Flashcard statistics are unavailable. Open the flashcard workspace to retry.
                  </p>
                )}
                {data.flashcards?.status === 'partial' && (
                  <p className="mb-3 text-sm text-amber-700 dark:text-amber-300" role="status">
                    Some flashcard statistics are unavailable; missing values are shown as dashes.
                  </p>
                )}
                <div className="grid grid-cols-3 divide-x divide-border rounded-xl bg-muted py-4 text-center">
                  <div>
                    <p className="text-xl font-semibold text-foreground dark:text-foreground">{data.flashcards?.due ?? '—'}</p>
                    <p className="mt-1 text-xs text-muted-foreground dark:text-muted-foreground">Due today</p>
                  </div>
                  <div>
                    <p className="text-xl font-semibold text-foreground dark:text-foreground">{data.flashcards?.mastered ?? '—'}</p>
                    <p className="mt-1 text-xs text-muted-foreground dark:text-muted-foreground">Mastered</p>
                  </div>
                  <div>
                    <p className="text-xl font-semibold text-foreground dark:text-foreground">{data.flashcards?.notMastered ?? '—'}</p>
                    <p className="mt-1 text-xs text-muted-foreground dark:text-muted-foreground">Not yet mastered</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    router.push((data.flashcards?.due || 0) > 0 ? '/flashcards/all' : '/flashcards')
                  }
                  className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
                >
                  {(data.flashcards?.due || 0) > 0 ? 'Review due cards' : 'Open flashcards'}
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
          <div className="min-w-0">
            <GoalsProgressWidget />
          </div>
        </div>

        {Boolean(data.recommendedStudy?.length) && (
          <div className="bg-card text-card-foreground backdrop-blur-sm rounded-2xl p-6 border border-border">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Target className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-lg font-bold text-foreground dark:text-foreground">Recommended For You</h3>
              </div>
              <span className="text-xs bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 px-3 py-1 rounded-full">Smart Analytics</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {data.recommendedStudy?.map((item: { id?: string; priority?: 'high' | 'medium' | 'low'; title?: string; reason?: string; estimatedTime?: string; specializationMatch?: boolean }) => (
                <div
                  key={item.id}
                  onClick={() => {
                    if (item.id) {
                      router.push(`/learning-paths/${item.id}`);
                    }
                  }}
                  className={`bg-background dark:bg-secondary/50 rounded-xl p-4 border transition-all cursor-pointer group ${
                    item.specializationMatch 
                      ? 'border-amber-400 dark:border-amber-500/50 shadow-sm shadow-amber-500/10' 
                      : 'border-border dark:border-border/50 hover:border-emerald-400 dark:hover:border-emerald-500/50'
                  }`}
                >
                  <div className="flex items-start justify-between mb-2">
                    <div className="flex gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          item.priority === 'high'
                            ? 'bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400'
                            : item.priority === 'medium'
                            ? 'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400'
                            : 'bg-green-100 dark:bg-green-500/20 text-green-600 dark:text-green-400'
                        }`}
                      >
                        {item.priority === 'high' ? '🔴 Priority' : item.priority === 'medium' ? '🟡 Moderate' : '🟢 Recommended'}
                      </span>
                      {item.specializationMatch && (
                        <span className="px-2 py-0.5 bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400 rounded text-[10px] font-bold border border-amber-200 dark:border-amber-500/30">
                          🎯 SPECIALIZATION MATCH
                        </span>
                      )}
                    </div>
                    <Clock className="w-4 h-4 text-muted-foreground dark:text-muted-foreground" />
                  </div>
                  <h4 className="font-semibold text-foreground dark:text-foreground mb-1 text-sm line-clamp-1">{item.title}</h4>
                  <p className="text-xs text-muted-foreground dark:text-muted-foreground mb-3 line-clamp-2">{item.reason}</p>
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-muted-foreground dark:text-muted-foreground">{item.estimatedTime}</span>
                    <span className={`${item.priority === 'high' ? 'text-red-600 font-bold' : 'text-emerald-600'} dark:text-emerald-400 group-hover:translate-x-1 transition-transform`}>
                      {item.priority === 'high' ? 'Review Now →' : 'Start →'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Note: Stats are now in the hero section above */}

        {/* Performance Trends Over Time */}
        {hasTrendHistory && (
          <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
          {/* Subtle Background Grid Line */}
          <div className="absolute inset-x-0 top-32 border-t border-border z-0" />
          <div className="absolute inset-x-0 top-44 border-t border-border z-0" />
          <div className="absolute inset-x-0 top-56 border-t border-border z-0" />
          
          <div className="relative z-10 mb-6 flex flex-col gap-3 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-foreground dark:text-foreground flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                Performance Trends
              </h3>
              <p className="text-xs text-muted-foreground dark:text-muted-foreground mt-0.5">Recorded assessment scores and study hours</p>
            </div>
            <div className="flex w-fit max-w-full bg-muted p-1 rounded-xl border border-border">
              <button
                onClick={() => setSelectedTrendMetric('score')}
                className={`min-h-11 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 sm:min-h-0 sm:px-4 ${selectedTrendMetric === 'score'
                  ? 'bg-card dark:bg-indigo-500 text-indigo-600 dark:text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-muted-foreground dark:hover:text-muted-foreground'
                  }`}
              >
                Avg. Score
              </button>
              <button
                onClick={() => setSelectedTrendMetric('hours')}
                className={`min-h-11 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 sm:min-h-0 sm:px-4 ${selectedTrendMetric === 'hours'
                  ? 'bg-card dark:bg-indigo-500 text-indigo-600 dark:text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-muted-foreground dark:hover:text-muted-foreground'
                  }`}
              >
                Study Hours
              </button>
            </div>
          </div>
          
          {hasTrendData ? (
            <div className="flex items-end justify-between gap-2 md:gap-4 h-64 px-2 relative z-10">
              {trendPoints.map((point, index) => {
                const maxValue = Math.max(
                  selectedTrendMetric === 'score' ? 100 : 0,
                  ...trendPoints.map(trend => trend.value),
                  1,
                );
                const height = (point.value / maxValue) * 100;

                return (
                  <div key={`${point.label}-${index}`} className="flex-1 flex flex-col items-center gap-3 group h-full justify-end">
                    <div className="relative w-full h-48 flex items-end justify-center px-1 md:px-2">
                      <motion.div
                        initial={{ height: 0 }}
                        animate={{ height: `${height}%` }}
                        transition={{ type: 'spring', damping: 15, stiffness: 100 }}
                        className={`w-full max-w-10 rounded-t-lg transition-colors cursor-pointer relative ${
                          selectedTrendMetric === 'score'
                            ? 'bg-linear-to-t from-indigo-500 to-violet-400 hover:from-indigo-400 hover:to-violet-300'
                            : 'bg-linear-to-t from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300'
                        }`}
                      >
                        <div className="absolute -top-10 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-all transform scale-90 group-hover:scale-100 bg-slate-900 dark:bg-card text-white px-2.5 py-1.5 rounded-lg text-[10px] font-bold whitespace-nowrap border border-border shadow-xl z-20">
                          {point.value}{selectedTrendMetric === 'score' ? '%' : 'h'}
                        </div>
                      </motion.div>
                    </div>
                    <span className="text-[10px] md:text-xs font-bold text-muted-foreground dark:text-muted-foreground uppercase tracking-tighter">{point.label}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-muted-foreground dark:text-muted-foreground">
              <BarChart3 className="h-8 w-8 text-slate-300 dark:text-muted-foreground" />
              <p className="text-sm font-medium">
                {selectedTrendMetric === 'score'
                  ? performanceSummaryError
                    ? 'Assessment trends are currently unavailable.'
                    : 'Assessment trends will appear after you complete a quiz.'
                  : 'Study-hour trends will appear after you log study time.'}
              </p>
            </div>
          )}
          
          <div className="mt-4 border-t border-border pt-4 flex flex-wrap items-center justify-between gap-4 text-sm relative z-10">
            <div className="flex items-center gap-6">
              <div className="flex items-center gap-2">
                <div className={`w-3 h-3 rounded-full ${selectedTrendMetric === 'score' ? 'bg-indigo-500' : 'bg-emerald-500'}`}></div>
                <span className="text-muted-foreground dark:text-muted-foreground font-medium">
                  {selectedTrendMetric === 'score' ? 'Assessment Average' : 'Study Engagement'}
                </span>
              </div>
            </div>
          </div>
          </div>
        )}

        {/* Upcoming Deadlines */}
        {Boolean(data.upcomingDeadlines?.length) && (
          <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-orange-500" />
              <h3 className="text-lg font-semibold text-foreground dark:text-foreground">Upcoming Deadlines</h3>
            </div>
            <button
              onClick={() => router.push('/study-planner/schedule')}
              className="flex shrink-0 items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
            >
              <Calendar className="w-4 h-4" />
              Calendar
            </button>
          </div>
          <div className="space-y-3">
              {data.upcomingDeadlines?.map((deadline: Deadline) => (
                <div
                  key={deadline.id}
                  onClick={() => {
                    if (deadline.type === 'quiz') {
                      router.push(`/quiz/${deadline.id}`);
                    } else if (deadline.courseId) {
                      router.push(`/courses/${deadline.courseId}`);
                    } else if (deadline.type === 'goal') {
                      router.push('/study-planner/goals');
                    } else {
                      router.push('/study-planner/schedule');
                    }
                  }}
                  className={`p-4 rounded-xl border-2 ${getPriorityColor(deadline.priority)} hover:shadow-md transition-all cursor-pointer`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <h4 className="font-semibold text-foreground dark:text-foreground">{deadline.title}</h4>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-bold ${getPriorityBadge(deadline.priority)}`}
                        >
                          {deadline.priority}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground dark:text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Calendar className="w-4 h-4" />
                          {deadline.daysLeft === 0
                            ? 'Due today'
                            : `${deadline.daysLeft} ${deadline.daysLeft === 1 ? 'day' : 'days'} left`}
                        </span>
                        <span className="capitalize">{deadline.type}</span>
                        <span className="text-muted-foreground">•</span>
                        <span>{deadline.course}</span>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-muted-foreground" />
                  </div>
                </div>
              ))}
          </div>
          </div>
        )}

        {/* Enrolled Units */}
        {enrolledCourses.length > 0 && (
          <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5">
          <div className="mb-5 flex flex-col items-start gap-2 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-lg font-semibold text-foreground dark:text-foreground">Enrolled Units</h3>
            <button 
              onClick={() => router.push('/courses')}
              className="text-sm font-medium text-indigo-600 dark:text-blue-400 hover:text-indigo-700 dark:hover:text-blue-300"
            >
              Browse Catalog
            </button>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {enrolledCourses
              .map((course: { id?: string; unitId?: string; nextTopicId?: string; name?: string; progressPercentage?: number | null; color?: string; nextTopic?: string; timeLeft?: string; lastUpdated?: number }, index) => (
              <div
                key={`${course.id ?? 'course'}-${course.unitId ?? index}`}
                onClick={() => openCourse(course)}
                className="bg-muted/50 rounded-xl p-5 border border-border hover:shadow-lg dark:hover:border-indigo-500/50 transition-all duration-300 group cursor-pointer"
              >
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <h4 className="font-bold text-foreground dark:text-foreground group-hover:text-indigo-600 dark:group-hover:text-blue-400 transition-colors">
                      {course.name}
                    </h4>
                    <p className="text-xs text-muted-foreground dark:text-muted-foreground mt-1">Next: {course.nextTopic}</p>
                  </div>
                  <button
                    type="button"
                    onClick={event => {
                      event.stopPropagation();
                      openCourse(course);
                    }}
                    className="min-h-11 min-w-11 rounded-lg bg-indigo-100 p-2 text-indigo-600 transition-colors hover:bg-blue-200 dark:bg-indigo-500/20 dark:text-blue-400 dark:hover:bg-indigo-500/30"
                    title="Play Course"
                    aria-label="Play Course"
                  >
                    <PlayCircle className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground dark:text-muted-foreground">Progress</span>
                    <span className="font-semibold text-foreground dark:text-foreground">
                      {typeof course.progressPercentage === 'number'
                        ? `${course.progressPercentage}%`
                        : 'Unavailable'}
                    </span>
                  </div>
                  {typeof course.progressPercentage === 'number' && (
                    <div className="h-2 bg-secondary dark:bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full bg-linear-to-r ${course.color || 'from-emerald-500 to-teal-400'} transition-all duration-1000 ease-out dynamic-width`}
                        style={{ '--width': `${course.progressPercentage}%` } as React.CSSProperties}
                      />
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground dark:text-muted-foreground flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {course.timeLeft} left
                    </p>
                    {typeof course.progressPercentage === 'number' &&
                      course.progressPercentage >= 75 && (
                      <span className="text-xs bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400 px-2 py-0.5 rounded-full font-medium">
                        Almost done!
                      </span>
                    )}
                  </div>
                  {/* Last Synced Timestamp */}
                  <div className="mt-2 pt-2 border-t border-border dark:border-border/50">
                    <p className="text-xs text-muted-foreground">Last synced: {formatLastUpdated(course.lastUpdated)}</p>
                  </div>
                </div>
              </div>
          ))}
          </div>
          </div>
        )}

      </div>
    </div>
  );
};

export default MedicalEducationDashboard;
