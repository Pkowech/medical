'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import {
  Clock,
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
  Map,
  FileText,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { usePageHeader } from '@/core/providers/HeaderContext';
import { useAuthStore } from '@/features/auth/store/useAuthStore';
import type { Deadline } from '@/shared/types';
import { useStudy } from '@/features/learning-management/study/hooks/useStudy';
import { useProgress } from '@/shared/hooks/useProgress';
import { GoalsProgressWidget } from '@/features/learning-management/components/goals/goals-progress-widget';
import { useNavigationItems } from '@/core/app/components/layout/NavigationItemsContext';
import type { NavigationItem } from '@/shared/types/navigationInterface';

interface NavigationLink extends Omit<NavigationItem, 'href' | 'children'> {
  href: string;
  children: NavigationLink[];
}

interface NavigationGroup {
  id: string;
  label: string;
  items: NavigationLink[];
}

const navigationGroups: { id: string; label: string; itemIds: readonly string[] }[] = [
  {
    id: 'learning',
    label: 'Learning',
    itemIds: [
      'courses',
      'knowledge-vault',
      'study-planner',
      'practice',
      'search',
      'offline-downloads',
      'learning-paths',
    ],
  },
  {
    id: 'progress',
    label: 'Progress',
    itemIds: ['progress-tracking', 'achievements'],
  },
  
  {
    id: 'account',
    label: 'Account & tools',
    itemIds: [
      'instructor-dashboard',
      'quiz-authoring',
      'moderator-dashboard',
      'admin-dashboard',
      'profile',
      'notes',
    ],
  },
];

function getNavigationGroups(items: NavigationItem[]): NavigationGroup[] {
  const seenHrefs = new Set<string>();

  const collect = (navigationItems: NavigationItem[]): NavigationLink[] =>
    navigationItems.flatMap(item => {
      const children = collect(item.children ?? []);
      if (!item.href || seenHrefs.has(item.href)) return children;

      seenHrefs.add(item.href);
      return [{ ...item, href: item.href, children }];
    });

  const links = collect(items);
  if (!seenHrefs.has('/notes')) {
    links.push({ id: 'notes', label: 'My notes', href: '/notes', icon: FileText, children: [] });
  }

  const assignedIds = new Set<string>();
  const groups = navigationGroups.map(group => {
    const groupItems = links.filter(item => group.itemIds.includes(item.id));
    groupItems.forEach(item => assignedIds.add(item.id));
    return { id: group.id, label: group.label, items: groupItems };
  });
  const otherItems = links.filter(item => !assignedIds.has(item.id));
  if (otherItems.length) {
    groups.push({ id: 'other', label: 'Other', items: otherItems });
  }

  return groups.filter(group => group.items.length > 0);
}

function AllAreas({ items }: { items: NavigationItem[] }) {
  const groups = getNavigationGroups(items);
  const countRoutes = (links: NavigationLink[]): number =>
    links.reduce((count, item) => count + 1 + countRoutes(item.children), 0);

  return (
    <section
      id="home-workspace"
      aria-labelledby="all-areas-heading"
      className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5 lg:hidden"
    >
      <div className="mb-4">
        <h2 id="all-areas-heading" className="text-base font-semibold text-foreground sm:text-lg">
          Browse your workspace
        </h2>
        <p className="text-xs text-muted-foreground sm:text-sm">
          Choose a section to find its pages and tools.
        </p>
      </div>
      <div className="space-y-2">
        {groups.map(group => {
          const Icon = group.items[0].icon;
          const routeCount = countRoutes(group.items);

          return (
            <details
              key={group.id}
              open={false}
              className="group rounded-xl border border-border/70 bg-background/40 open:bg-background/70"
            >
              <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-xl px-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-details-marker]:hidden">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                  <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{group.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    {routeCount} {routeCount === 1 ? 'page' : 'pages'}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                />
              </summary>
              <div className="border-t border-border/70 px-3 pb-2">
                {group.items.map(item => {
                  const ItemIcon = item.icon;
                  return (
                    <div key={item.href} className="border-b border-border/60 last:border-b-0">
                      <Link
                        href={item.href}
                        className="flex min-h-12 items-center gap-3 py-2 text-sm font-medium text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <ItemIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
                        <span className="min-w-0 flex-1">{item.label}</span>
                        <ChevronRight aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                      </Link>
                      {item.children.length > 0 && (
                        <div className="mb-2 ml-7 border-l border-border pl-3">
                          {item.children.map(child => (
                            <Link
                              key={child.href}
                              href={child.href}
                              className="flex min-h-10 items-center text-sm text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            >
                              {child.label}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}

const MedicalEducationDashboard = () => {
  const navigationItems = useNavigationItems();
  const { user } = useAuthStore();
  const { setHeader } = usePageHeader();
  const router = useRouter();
  const firstName = user?.firstName?.trim();
  const displayName = firstName
    ? `${firstName.charAt(0).toUpperCase()}${firstName.slice(1).toLowerCase()}`
    : 'User';
  const { getResumePoint } = useStudy();
  // Set page header for dashboard
  useEffect(() => {
    setHeader({
      title: `Welcome back, ${displayName}!`,
      mobileTitle: 'MedTrack Hub',
      description: 'Your next step and what needs attention',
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
  // Use real data from backend
  const data = rawData || null;

  // Manual refetch handler for user-initiated refresh
  const handleRefetch = () => {
    refetch();
  };

  // Error state with retry capability
  if (error) {
    return (
      <div className="min-h-screen bg-background p-4 sm:p-6">
        <div className="mx-auto flex max-w-screen-2xl flex-col gap-6">
          <div className="flex min-h-[35vh] items-center justify-center">
            <div className="max-w-md text-center">
              <XCircle className="mx-auto mb-4 h-16 w-16 text-red-500" />
              <h2 className="mb-2 text-xl font-bold text-foreground">Failed to load dashboard</h2>
              <p className="mb-4 text-muted-foreground">
                {error instanceof Error ? error.message : 'An unexpected error occurred'}
              </p>
              <button
                onClick={handleRefetch}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-white transition-colors hover:bg-indigo-700"
              >
                Retry Loading
              </button>
            </div>
          </div>
          <AllAreas items={navigationItems} />
        </div>
      </div>
    );
  }

  // Loading state with better UX
  if (isLoading || !data) {
    return (
      <div className="min-h-screen bg-background py-2 sm:py-3 md:py-4" aria-label="Loading student dashboard">
        <div className="mx-auto max-w-screen-2xl space-y-4">
          <div className="grid gap-3 lg:grid-cols-12">
            <div className="h-72 animate-pulse rounded-2xl bg-secondary dark:bg-card lg:col-span-8" />
            <div className="h-32 animate-pulse rounded-2xl bg-secondary dark:bg-card lg:col-span-4" />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="h-16 animate-pulse rounded-xl bg-secondary dark:bg-card sm:h-20" />
            ))}
          </div>
          <AllAreas items={navigationItems} />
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

  const hasFlashcardActivity = Boolean(
    data.flashcards?.status === 'unavailable' ||
      data.flashcards?.status === 'partial' ||
      data.flashcards?.due ||
      data.flashcards?.mastered ||
      data.flashcards?.notMastered,
  );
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
        `/courses/${encodeURIComponent(course.id)}/units/${encodeURIComponent(course.unitId)}/topics/${encodeURIComponent(course.nextTopicId)}`,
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
          `/courses/${encodeURIComponent(displayCourse.id)}/units/${encodeURIComponent(resumePoint.unitId)}/topics/${encodeURIComponent(String(resumePoint.id))}`,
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

  return (
    <div className="min-h-[calc(100dvh-4rem)] w-full min-w-0 bg-background py-0 sm:py-3 md:py-4">
      <div className="mx-auto w-full max-w-screen-2xl min-w-0 space-y-4 sm:space-y-5">
        <div className="px-1 pt-1 lg:hidden">
          <p className="text-sm font-medium text-muted-foreground">Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'},</p>
          <p className="text-xl font-semibold tracking-tight text-foreground">{displayName} <span aria-hidden="true">👋</span></p>
        </div>
        <section id="home-learning" className="grid grid-cols-1 gap-3 rounded-[1.75rem] border border-border bg-card/70 p-2.5 shadow-sm lg:grid-cols-12 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none" aria-label="Your next learning step">
          <div className="relative isolate overflow-hidden rounded-[1.75rem] border border-blue-800/10 bg-blue-700 p-5 text-white shadow-sm lg:rounded-2xl lg:border-border lg:bg-linear-to-br lg:from-white lg:via-blue-50 lg:to-slate-50 lg:p-5 lg:text-foreground dark:lg:from-slate-950 dark:lg:via-slate-950 dark:lg:to-slate-900 lg:col-span-8 lg:p-6">
            <div className="pointer-events-none absolute -right-16 -top-24 -z-10 h-72 w-72 rounded-full bg-white/10 blur-3xl lg:bg-blue-500/15" />
            <div className="pointer-events-none absolute -bottom-32 right-1/4 -z-10 h-64 w-64 rounded-full bg-sky-300/20 blur-3xl lg:bg-sky-400/10" />
            <div className="flex h-full flex-col justify-between gap-4 lg:gap-6">
              <div>
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-blue-50 lg:mb-4 lg:border-border lg:bg-card/70 lg:text-muted-foreground dark:lg:border-white/10 dark:lg:bg-card/5 dark:lg:text-muted-foreground">
                  <GraduationCap className="h-4 w-4 text-blue-100 lg:text-blue-600 dark:lg:text-blue-300" />
                  My learning
                </div>
                <h2 className="max-w-xl text-2xl font-semibold tracking-tight sm:text-2xl lg:text-3xl">
                  {activeCourse
                    ? 'Continue where you left off'
                    : firstCourse
                      ? 'Your courses are ready to review'
                      : 'Build your next study habit'}
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-5 text-blue-100 lg:mt-1.5 lg:text-base lg:leading-6 lg:text-muted-foreground dark:lg:text-muted-foreground">
                  {activeCourse
                    ? 'Pick up your course progress and keep moving through the next lesson.'
                    : firstCourse
                      ? 'Revisit a completed course or choose a new path to keep learning.'
                      : 'Explore your courses and choose a lesson to get started.'}
                </p>
              </div>

              <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-5">
                <div className="min-w-0">
                  <p className="text-xs font-medium uppercase tracking-wide text-blue-100 lg:text-muted-foreground dark:lg:text-muted-foreground">
                    {activeCourse ? 'Up next in your learning' : firstCourse ? 'Ready to review' : 'Your course library'}
                  </p>
                  <p className="mt-1 truncate text-lg font-semibold text-white lg:text-foreground dark:lg:text-foreground">
                    {displayCourse?.name || 'Browse available courses'}
                  </p>
                  {displayCourse && (
                    <div className="mt-3 flex items-center gap-3">
                      {displayCourse.progressPercentage === null ? (
                        <span className="text-xs font-medium text-blue-100 lg:text-muted-foreground dark:lg:text-muted-foreground">
                          Course progress unavailable
                        </span>
                      ) : (
                        <>
                          <div
                            className="h-2 w-48 max-w-[55vw] overflow-hidden rounded-full bg-white/25 lg:bg-secondary dark:lg:bg-card/15"
                            role="progressbar"
                            aria-label={`${displayCourse.name} progress`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={Math.min(100, Math.max(0, displayCourse.progressPercentage))}
                          >
                            <div
                              className="h-full rounded-full bg-white transition-[width] lg:bg-blue-600 dark:lg:bg-blue-400"
                              style={{ width: `${Math.min(100, Math.max(0, displayCourse.progressPercentage))}%` }}
                            />
                          </div>
                          <span className="text-xs font-medium text-blue-100 lg:text-muted-foreground dark:lg:text-muted-foreground">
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
                    className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-blue-800 transition-colors hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-blue-700 lg:w-auto lg:rounded-lg lg:bg-blue-600 lg:text-white lg:hover:bg-blue-700 lg:focus-visible:ring-blue-500 lg:focus-visible:ring-offset-white dark:lg:bg-blue-500 dark:lg:hover:bg-blue-400 dark:lg:focus-visible:ring-offset-slate-950"
                  >
                    {activeCourse ? 'Continue learning' : firstCourse ? 'Review a course' : 'Explore courses'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="self-start rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5 lg:col-span-4">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground dark:text-muted-foreground">
                <Target className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Your study rhythm
              </div>
              <div className="mt-3 grid grid-cols-2 divide-x divide-border dark:divide-border">
                <div className="pr-4">
                  <p className="text-2xl font-semibold tracking-tight text-foreground dark:text-foreground sm:text-3xl">
                    {streakValue ?? 'Unavailable'}
                    <span className="ml-1 text-sm font-medium text-muted-foreground dark:text-muted-foreground">
                      {streakValue === null ? '' : streakValue === 1 ? 'day' : 'days'}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground dark:text-muted-foreground">Current streak</p>
                </div>
                <div className="pl-4">
                  <p className="text-2xl font-semibold tracking-tight text-foreground dark:text-foreground sm:text-3xl">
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

        <section id="home-quick-actions" aria-labelledby="quick-actions-heading" className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 id="quick-actions-heading" className="text-base font-semibold text-foreground sm:text-lg">Quick actions</h2>
              <p className="text-xs text-muted-foreground sm:text-sm">Pick up a study task in one tap.</p>
            </div>
            <button
              type="button"
              onClick={() => document.getElementById('home-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:hidden"
            >
              View all <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            {[
              { label: 'Learning paths', icon: Map, action: () => router.push('/learning-paths'), tint: 'text-emerald-600 dark:text-emerald-400', fill: 'bg-emerald-500/10' },
              { label: 'Practice quiz', icon: ClipboardList, action: handlePracticeQuiz, tint: 'text-blue-600 dark:text-blue-400', fill: 'bg-blue-500/10' },
              { label: 'Plan a session', icon: Calendar, action: () => router.push('/study-planner'), tint: 'text-violet-600 dark:text-violet-400', fill: 'bg-violet-500/10' },
              { label: 'Browse courses', icon: GraduationCap, action: () => router.push('/courses'), tint: 'text-amber-600 dark:text-amber-400', fill: 'bg-amber-500/10' },
            ].map(({ label, icon: Icon, action, tint, fill }) => (
              <button
                key={label}
                type="button"
                onClick={action}
                className="group flex min-h-16 min-w-0 items-center gap-2.5 rounded-xl border border-border/70 bg-background/60 px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:min-h-20 sm:gap-3 sm:px-4"
              >
                <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${fill} ${tint}`}>
                  <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
                </span>
                <span className="text-sm font-medium leading-snug text-foreground">{label}</span>
              </button>
            ))}
          </div>
        </section>

        <AllAreas items={navigationItems} />

        {/* Upcoming Deadlines */}
        {Boolean(data.upcomingDeadlines?.length) && (
          <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-orange-500" />
                <h3 className="text-lg font-semibold text-foreground dark:text-foreground">Coming up</h3>
              </div>
              <button
                type="button"
                onClick={() => router.push('/study-planner/schedule')}
                className="flex min-h-10 shrink-0 items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
              >
                <Calendar className="w-4 h-4" />
                Calendar
              </button>
            </div>
            <div className="space-y-2">
              {data.upcomingDeadlines?.slice(0, 2).map((deadline: Deadline) => (
                <button
                  key={deadline.id}
                  type="button"
                  onClick={() => {
                    if (deadline.type === 'quiz') {
                      router.push(`/quiz/unit/${encodeURIComponent(deadline.id)}`);
                    } else if (deadline.courseId) {
                      router.push(`/courses/${deadline.courseId}`);
                    } else if (deadline.type === 'goal') {
                      router.push('/study-planner/goals');
                    } else {
                      router.push('/study-planner/schedule');
                    }
                  }}
                  className={`w-full rounded-xl border p-3 text-left transition-all hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${getPriorityColor(deadline.priority)}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground dark:text-foreground">{deadline.title}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-bold ${getPriorityBadge(deadline.priority)}`}
                        >
                          {deadline.priority}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground dark:text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Calendar className="w-4 h-4" />
                          {deadline.daysLeft === 0
                            ? 'Due today'
                            : `${deadline.daysLeft} ${deadline.daysLeft === 1 ? 'day' : 'days'} left`}
                        </span>
                        <span className="capitalize">{deadline.type}</span>
                        <span className="text-muted-foreground">•</span>
                        <span className="truncate">{deadline.course}</span>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-muted-foreground" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Action oriented reminders */}
        <div className={`grid grid-cols-1 items-start gap-4 ${hasFlashcardActivity ? 'lg:grid-cols-3' : ''}`}>
          {hasFlashcardActivity && (
            <div className="lg:col-span-2">
              <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
                <div className="mb-4 flex items-center gap-2">
                  <BookMarked className="h-5 w-5 text-indigo-500" />
                  <h3 className="font-semibold text-foreground dark:text-foreground">Daily flashcards</h3>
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
                <div className="flex flex-col gap-3 rounded-xl bg-muted/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-baseline gap-2">
                    <p className="text-2xl font-bold tabular-nums text-foreground dark:text-foreground">{data.flashcards?.due ?? '—'}</p>
                    <p className="text-sm text-muted-foreground dark:text-muted-foreground">cards due to review</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      router.push(
                        `${(data.flashcards?.due || 0) > 0 ? '/flashcards/all' : '/flashcards'}?returnTo=${encodeURIComponent('/dashboard')}`,
                      )
                    }
                    className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 sm:w-auto"
                  >
                    {(data.flashcards?.due || 0) > 0 ? 'Review due cards' : 'Open flashcards'}
                    <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )}
          <div className="min-w-0">
            <GoalsProgressWidget />
          </div>
        </div>

        {Boolean(data.recommendedStudy?.length) && (
          <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Target className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-lg font-bold text-foreground dark:text-foreground">Recommended next</h3>
              </div>
              <button type="button" onClick={() => router.push('/learning-paths')} className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-300">
                Explore paths <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
              {data.recommendedStudy?.slice(0, 2).map((item: { id?: string; priority?: 'high' | 'medium' | 'low'; title?: string; reason?: string; estimatedTime?: string; specializationMatch?: boolean }) => (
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
      </div>
    </div>
  );
};

export default MedicalEducationDashboard;
