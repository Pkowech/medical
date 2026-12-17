'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  ChevronRight,
  PlayCircle,
  Plus,
  Sparkles,
  Target,
} from 'lucide-react';
import { apiService } from '@/features/auth/services/apiClient';
import { toast } from 'sonner';
import { courseService, MAX_ACTIVE_UNITS } from '@/features/courses/services/courseService';
import {
  getTopicCompletionPercentage,
} from '@/features/courses/utils/course-progress';
import scheduleService, {
  getScheduleErrorMessage,
  type ScheduleFetchResult,
} from '@/features/learning-management/study/services/scheduleService';
import { GoalCreationWizard } from '@/features/learning-management/components/goals/goal-creation-wizard';
import type { Course } from '@/shared/types/courseInterface';
import type { TopicProgress } from '@/shared/types/progressInterface';
import type { LearningGoal } from '@/shared/types/learningGoalsInterface';
import { UnitSelectionModal } from './UnitSelectionModal';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { usePageHeader } from '@/core/providers/HeaderContext';
import { Button } from '@/shared/components/ui/button';
import { getInstructorDisplayName } from '@/lib/utils/instructor';
import { CourseUnitCards } from './CourseUnitCards';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';

const localDateTimeValue = (date: Date) => {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
};

const getNextStudyStart = () => {
  const nextHour = new Date();
  nextHour.setMinutes(0, 0, 0);
  nextHour.setHours(nextHour.getHours() + 1);
  if (nextHour.getHours() >= 22) {
    nextHour.setDate(nextHour.getDate() + 1);
    nextHour.setHours(9);
  }
  return localDateTimeValue(nextHour);
};

type CourseProgress = {
  topicProgress?: Array<TopicProgress & { topicId?: string }>;
};

type CourseGoalSummary = Pick<LearningGoal, 'id' | 'title' | 'status'> & {
  description?: string;
  progress?: number;
  targetDate?: string;
  courseId?: string;
  topicId?: string;
  metadata?: Record<string, unknown>;
};

export function CourseOverview() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { courseId } = useParams<{ courseId: string }>();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { setHeader } = usePageHeader();
  const requestedScope = searchParams.get('scope');
  const materialScope =
    requestedScope === 'owned' || requestedScope === 'shared' || requestedScope === 'enrolled'
      ? requestedScope
      : 'enrolled';
  const [showEnrollment, setShowEnrollment] = useState(false);
  const [showGoalWizard, setShowGoalWizard] = useState(false);
  const [showScheduleDialog, setShowScheduleDialog] = useState(false);
  const [activatingUnitId, setActivatingUnitId] = useState<string | null>(null);
  const [isScheduling, setIsScheduling] = useState(false);
  const [scheduleDuration, setScheduleDuration] = useState(45);
  const [scheduleTopicId, setScheduleTopicId] = useState('');
  const [scheduleGoalId, setScheduleGoalId] = useState('');
  const [scheduleError, setScheduleError] = useState('');
  const [scheduledStart, setScheduledStart] = useState(getNextStudyStart);

  const {
    data: course,
    isLoading: courseLoading,
    isFetching: courseFetching,
    error: courseError,
    refetch: refetchCourse,
  } = useQuery<Course>({
    queryKey: ['course', courseId],
    queryFn: () => courseService.getCourseById(courseId),
    enabled: Boolean(courseId),
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
  });
  const { data: progress } = useQuery<CourseProgress>({
    queryKey: ['course-overview-progress', courseId, user?.id],
    queryFn: () => courseService.getDetailedCourseProgress(courseId),
    enabled: Boolean(course && !courseError && user?.id),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
  });
  const {
    data: connectedPaths = [],
    isError: connectedPathsError,
    refetch: refetchConnectedPaths,
  } = useQuery<Array<{ id: string; title: string; specialization?: string; pathType?: string }>>({
    queryKey: ['course-connected-paths', courseId],
    queryFn: async () => {
      const response = await apiService.get<unknown>(`/learning-paths/by-course/${courseId}`);
      let payload: unknown = response.data;
      for (let depth = 0; depth < 3; depth += 1) {
        if (Array.isArray(payload))
          return payload as Array<{
            id: string;
            title: string;
            specialization?: string;
            pathType?: string;
          }>;
        if (!payload || typeof payload !== 'object' || !('data' in payload)) break;
        payload = payload.data;
      }
      if (!Array.isArray(payload)) {
        throw new Error('The course learning paths response was invalid.');
      }
      return payload as Array<{
        id: string;
        title: string;
        specialization?: string;
        pathType?: string;
      }>;
    },
    enabled: Boolean(courseId),
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
  });

  const { data: activeUnits = [] } = useQuery<Array<Record<string, unknown>>>({
    queryKey: ['course-overview-active-units', courseId, user?.id],
    queryFn: () => courseService.getEnrolledUnits(),
    enabled: Boolean(courseId && user?.id),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
  });
  const {
    data: scheduleData = { events: [], errors: [] },
    isLoading: scheduleLoading,
    isError: scheduleRequestError,
    refetch: refetchScheduledEvents,
  } = useQuery<ScheduleFetchResult>({
    queryKey: ['course-overview-schedule', user?.id],
    queryFn: () => scheduleService.getSessions(user?.id),
    enabled: Boolean(user?.id),
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
  });
  const scheduledEvents = scheduleData.events;
  const scheduleQueryError = scheduleRequestError || scheduleData.errors.length > 0;
  const {
    data: activeGoals = [],
    isLoading: goalsLoading,
    isError: goalsQueryError,
    refetch: refetchGoals,
  } = useQuery<CourseGoalSummary[]>({
    queryKey: ['course-overview-goals', user?.id, courseId],
    queryFn: async () => {
      const response = await apiService.get<unknown>('/learning-goals', {
        params: { status: 'active' },
      });
      let payload: unknown = response.data;
      for (let depth = 0; depth < 4; depth += 1) {
        if (Array.isArray(payload)) {
          return payload.map(item => {
            if (!item || typeof item !== 'object') {
              throw new Error('The active goals response contained an invalid item.');
            }
            const goal = item as Record<string, unknown>;
            if (typeof goal.id !== 'string' || typeof goal.title !== 'string') {
              throw new Error('An active goal was missing its ID or title.');
            }
            return {
              id: goal.id,
              title: goal.title,
              status: typeof goal.status === 'string'
                ? goal.status as CourseGoalSummary['status']
                : 'planned',
              description: typeof goal.description === 'string' ? goal.description : undefined,
              progress: typeof goal.progressPercentage === 'number'
                ? goal.progressPercentage
                : (typeof goal.progress === 'number' ? goal.progress : undefined),
              targetDate: typeof goal.targetDate === 'string' ? goal.targetDate : undefined,
              courseId: typeof goal.courseId === 'string' ? goal.courseId : undefined,
              topicId: typeof goal.topicId === 'string' ? goal.topicId : undefined,
              metadata:
                goal.metadata && typeof goal.metadata === 'object' && !Array.isArray(goal.metadata)
                  ? (goal.metadata as Record<string, unknown>)
                  : undefined,
            };
          });
        }
        if (!payload || typeof payload !== 'object' || !('data' in payload)) break;
        payload = (payload as { data: unknown }).data;
      }
      throw new Error('The active goals response was invalid.');
    },
    enabled: Boolean(courseId && user?.id),
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
  });
  const courseGoalInitialData = useMemo(
    () => ({
      title: `Complete ${course?.title || course?.name || 'this course'}`,
      description: `Complete the topics and assessments in ${course?.title || course?.name || 'this course'}.`,
      type: 'shortTerm',
      category: 'course_completion',
      courseId: course?.id || '',
      targetCriteria: {
        type: 'percentage',
        targetValue: 100,
        currentValue: 0,
        unit: '%',
        measurementMethod: 'Course progress',
      },
      smartCriteria: {
        specific: `Complete all topics and assessments in ${course?.title || course?.name || 'this course'}.`,
        measurable: 'Reach 100% course progress.',
        achievable: 'Study consistently and complete the course assessments.',
        relevant: 'Build and verify mastery of this course.',
        timeBound: 'Complete the course by the selected target date.',
      },
      progressTracking: {
        autoTracking: true,
        manualUpdates: true,
        dataSources: ['course_progress'],
        updateFrequency: 'real_time' as const,
      },
    }),
    [course?.id, course?.name, course?.title]
  );

  useEffect(() => {
    if (!course) return;
    setHeader({
      title: course.title || course.name,
      description: course.description,
      presentation: 'compact',
    });
    return () => setHeader(null);
  }, [course, setHeader]);

  if (courseLoading) {
    return (
      <div
        role="status"
        className="flex min-h-screen items-center justify-center text-muted-foreground"
      >
        Loading course details...
      </div>
    );
  }

  if (courseError || !course) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 text-center">
        <p role="alert" className="text-red-600">
          Unable to load this course.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => void refetchCourse()}
          disabled={!courseId || courseFetching}
        >
          {courseFetching ? 'Retrying...' : 'Try again'}
        </Button>
        <Link
          href="/courses"
          className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300"
        >
          Back to all courses
        </Link>
      </main>
    );
  }

  const topicProgress = new Map(
    (progress?.topicProgress || []).map(item => [String(item.topicId), item])
  );
  const activeUnitIds = new Set(
    activeUnits.flatMap(unit =>
      (typeof unit.unitId === 'string' || typeof unit.unitId === 'number') &&
      unit.isCompleted !== true
        ? [String(unit.unitId)]
        : []
    )
  );
  const unitProgressById = new Map(
    activeUnits.flatMap(unit =>
      (typeof unit.unitId === 'string' || typeof unit.unitId === 'number') &&
      typeof unit.progressPercentage === 'number'
        ? [[String(unit.unitId), unit.progressPercentage] as const]
        : []
    )
  );
  const completedUnitIds = activeUnits.flatMap(unit =>
    (typeof unit.unitId === 'string' || typeof unit.unitId === 'number') &&
    unit.isCompleted === true
      ? [String(unit.unitId)]
      : []
  );
  const completedUnitIdSet = new Set(completedUnitIds);
  const enrolledUnitIds = new Set([...activeUnitIds, ...completedUnitIdSet]);
  const nextTopicByUnitId = new Map(
    activeUnits.flatMap(unit =>
      (typeof unit.unitId === 'string' || typeof unit.unitId === 'number') &&
      (typeof unit.nextTopicId === 'string' || typeof unit.nextTopicId === 'number')
        ? [[String(unit.unitId), String(unit.nextTopicId)]]
        : []
    )
  );
  const units = course.units || [];
  const instructor = course.instructor ?? course.createdBy;
  const instructorName = instructor ? getInstructorDisplayName(instructor) : undefined;
  const hasUnitStarted = (unit: (typeof units)[number]) => {
    const enrolledUnit = activeUnits.find(item => String(item.unitId) === String(unit.id));
    const hasUnitProgress =
      typeof enrolledUnit?.progressPercentage === 'number' && enrolledUnit.progressPercentage > 0;
    const hasTopicProgress = (unit.topics || []).some(topic => {
      const item = topicProgress.get(String(topic.id));
      return getTopicCompletionPercentage(item) > 0;
    });
    return hasUnitProgress || hasTopicProgress;
  };
  const startedUnitIds = new Set(units.filter(hasUnitStarted).map(unit => String(unit.id)));
  const allUnitsEnrolled = Boolean(
    user && units.length > 0 && units.every(unit => enrolledUnitIds.has(String(unit.id)))
  );
  const continueUnit = units.find(unit => startedUnitIds.has(String(unit.id)));
  const startUnit = units.find(
    unit => enrolledUnitIds.has(String(unit.id)) && !completedUnitIdSet.has(String(unit.id))
  );
  const completedUnit = units.find(unit => completedUnitIdSet.has(String(unit.id)));
  const allUnitsCompleted =
    units.length > 0 && units.every(unit => completedUnitIdSet.has(String(unit.id)));
  const continueTopicId = continueUnit ? nextTopicByUnitId.get(String(continueUnit.id)) : undefined;
  const courseTopics = units.flatMap(unit =>
    (unit.topics || []).map(topic => ({
      id: String(topic.id),
      unitId: String(unit.id),
      title: topic.title || topic.name || 'Untitled topic',
      unitTitle: unit.title || unit.name || 'Course unit',
    }))
  );
  const topicIds = new Set(courseTopics.map(topic => topic.id));
  const courseGoals = activeGoals.filter(goal => {
    const metadata = goal.metadata || {};
    const associatedCourseId =
      goal.courseId ?? (typeof metadata.courseId === 'string' ? metadata.courseId : undefined);
    const associatedTopicId =
      goal.topicId ?? (typeof metadata.topicId === 'string' ? metadata.topicId : undefined);
    return (
      associatedCourseId === String(course.id) ||
      Boolean(associatedTopicId && topicIds.has(associatedTopicId))
    );
  });
  const now = new Date();
  const scheduleWindowEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const courseScheduleEvents = scheduledEvents
    .filter(event => {
      const descriptionCourseId = event.description?.match(/\[courseId:([^\]]+)\]/)?.[1];
      return (
        (event.courseId === String(course.id) || descriptionCourseId === String(course.id)) &&
        event.type === 'study' &&
        event.date >= now &&
        event.date <= scheduleWindowEnd &&
        !event.completed &&
        event.status !== 'cancelled' &&
        event.status !== 'completed'
      );
    })
    .sort((first, second) => first.date.getTime() - second.date.getTime());
  const selectedTopic = courseTopics.find(topic => topic.id === scheduleTopicId);
  const scheduleStartDate = new Date(scheduledStart);
  const scheduleEndDate = new Date(scheduleStartDate.getTime() + scheduleDuration * 60 * 1000);
  const openScheduleDialog = () => {
    setScheduledStart(getNextStudyStart());
    setScheduleTopicId(
      courseTopics.some(topic => topic.id === continueTopicId) ? continueTopicId || '' : ''
    );
    setScheduleGoalId('');
    setScheduleDuration(45);
    setScheduleError('');
    setShowScheduleDialog(true);
  };
  const scheduleConflict = scheduledEvents.find(
    event =>
      !event.completed &&
      event.status !== 'cancelled' &&
      event.status !== 'completed' &&
      event.date < scheduleEndDate &&
      event.endDate > scheduleStartDate
  );
  const openUnit = (unitId: string | number, topicId?: string) => {
    const unitPath = `/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(String(unitId))}`;
    router.push(
      topicId
        ? `${unitPath}/topics/${encodeURIComponent(topicId)}`
        : unitPath,
    );
  };
  const refreshUnitEnrollment = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['course-overview-active-units', courseId],
      }),
      queryClient.invalidateQueries({
        queryKey: ['course-overview-progress', courseId, user?.id],
      }),
      queryClient.invalidateQueries({ queryKey: ['active-units'] }),
      queryClient.invalidateQueries({ queryKey: ['course-progress-dashboard'] }),
      queryClient.invalidateQueries({ queryKey: ['courseStatistics', user?.id] }),
      queryClient.invalidateQueries({ queryKey: ['courses'] }),
    ]);
  };
  const openCourseUnit = async (unitId: string, topicId?: string) => {
    if (!user) {
      router.push(`/login?callbackUrl=${encodeURIComponent(`/courses/${courseId}`)}`);
      return;
    }

    if (!enrolledUnitIds.has(unitId)) {
      if (activeUnitIds.size >= MAX_ACTIVE_UNITS) {
        setShowEnrollment(true);
        toast.error(`You can have up to ${MAX_ACTIVE_UNITS} active units. Remove one to start another.`);
        return;
      }

      setActivatingUnitId(unitId);
      try {
        await courseService.ensureCourseEnrollment(String(course.id));
        const result = await courseService.activateUnit(unitId);
        if (!result.success) throw new Error(result.message || 'Could not activate this unit.');
        await refreshUnitEnrollment();
        toast.success('Unit added to your active units.');
      } catch (error) {
        console.error('Could not activate course unit:', error);
        toast.error(error instanceof Error ? error.message : 'Could not activate this unit.');
        return;
      } finally {
        setActivatingUnitId(null);
      }
    }

    const topicToOpen =
      topicId ?? (activeUnitIds.has(unitId) ? nextTopicByUnitId.get(unitId) : undefined);
    openUnit(unitId, topicToOpen);
  };
  const scheduleCourseStudy = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const startDate = new Date(scheduledStart);
    if (Number.isNaN(startDate.getTime()) || startDate <= new Date() || scheduleDuration < 1) {
      toast.error('Choose a future date and time for this study session.');
      return;
    }
    if (scheduleConflict) {
      setScheduleError(
        `This time overlaps with "${scheduleConflict.title}" at ${scheduleConflict.date.toLocaleString()}.`
      );
      return;
    }
    setIsScheduling(true);
    setScheduleError('');
    try {
      await scheduleService.createEvent({
        title: `Study: ${selectedTopic?.title || course.title || course.name}`,
        description: selectedTopic
          ? `Study session for ${selectedTopic.title} in ${selectedTopic.unitTitle}. [courseId:${course.id}]`
          : `Study session for ${course.title || course.name}. [courseId:${course.id}]`,
        date: startDate,
        endDate: new Date(startDate.getTime() + scheduleDuration * 60 * 1000),
        type: 'study',
        location: 'Study Planner',
        courseId: String(course.id),
        topicId: selectedTopic?.id,
        unitId: selectedTopic?.unitId,
        goalId: scheduleGoalId || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ['course-overview-schedule', user?.id] });
      await queryClient.invalidateQueries({
        queryKey: ['course-roadmap-schedule', user?.id, course.id],
      });
      toast.success('Study session added to your schedule.');
      setShowScheduleDialog(false);
    } catch (error) {
      console.error('Could not schedule course study session:', error);
      toast.error(
        getScheduleErrorMessage(error, 'Could not add this session to your schedule.')
      );
    } finally {
      setIsScheduling(false);
    }
  };

  return (
    <main className="min-h-full bg-[#f5f7fa] px-4 py-4 dark:bg-background md:px-8 md:py-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-col gap-3 border-b border-border pb-4 dark:border-border sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id="course-overview-heading" className="text-xl font-semibold text-foreground dark:text-foreground">
                Course overview
              </h2>
              <p className="text-sm text-muted-foreground dark:text-muted-foreground">
                {units.length} learning {units.length === 1 ? 'unit' : 'units'}
                {course.estimatedHours != null && ` · ${course.estimatedHours} study hours`}
                {instructorName && ` · Instructor: ${instructorName}`}
              </p>
            </div>
            {connectedPathsError ? (
              <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                Course learning paths could not be loaded.{' '}
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={() => void refetchConnectedPaths()}
                >
                  Retry
                </button>
              </p>
            ) : (
              connectedPaths.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1">
                    <Sparkles className="h-3.5 w-3.5 text-blue-500" /> Part of Curricula:
                  </span>
                  {connectedPaths.map(p => (
                    <Link
                      key={p.id}
                      href={`/learning-paths/${p.id}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
                    >
                      <BookOpen className="h-3 w-3" />
                      <span>{p.title}</span>
                      <ChevronRight className="h-3 w-3 opacity-60" />
                    </Link>
                  ))}
                </div>
              )
            )}
          </div>
          {units.length > 0 && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
              {user ? (
                <>
                  {continueUnit ? (
                    <Button
                      type="button"
                      className="min-h-11 w-full sm:w-auto"
                      onClick={() => void openCourseUnit(String(continueUnit.id), continueTopicId)}
                    >
                      <PlayCircle aria-hidden="true" className="mr-2 h-4 w-4" />
                      Continue studying
                    </Button>
                  ) : allUnitsCompleted && completedUnit ? (
                    <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={() => void openCourseUnit(String(completedUnit.id))}>
                      <BookOpen aria-hidden="true" className="mr-2 h-4 w-4" />
                      Review course
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      className="min-h-11 w-full sm:w-auto"
                      onClick={() => {
                        const nextUnit =
                          startUnit ??
                          units.find(unit => !completedUnitIdSet.has(String(unit.id)));
                        if (nextUnit) {
                          void openCourseUnit(String(nextUnit.id));
                        } else {
                          setShowEnrollment(true);
                        }
                      }}
                    >
                      <PlayCircle aria-hidden="true" className="mr-2 h-4 w-4" />
                      {startedUnitIds.size > 0 ? 'Continue course' : 'Start course'}
                    </Button>
                  )}
                  <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" onClick={() => setShowEnrollment(true)}>
                    <Plus aria-hidden="true" className="mr-2 h-4 w-4" />
                    {allUnitsEnrolled ? 'Manage units' : 'Choose units'}
                  </Button>
                </>
              ) : (
                <Link
                  href={`/login?callbackUrl=${encodeURIComponent(`/courses/${courseId}`)}`}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 sm:w-auto"
                >
                  <PlayCircle aria-hidden="true" className="h-4 w-4" />
                  Sign in to start learning
                </Link>
              )}
            </div>
          )}
        </header>

        <CourseUnitCards
          course={course}
          scope={materialScope}
          userId={user?.id}
          topicProgress={topicProgress}
          activeUnitIds={activeUnitIds}
          completedUnitIds={completedUnitIdSet}
          unitProgressById={unitProgressById}
          activatingUnitId={activatingUnitId}
          onOpenUnit={openCourseUnit}
        />
        {user && (
          <div className="grid gap-5 lg:grid-cols-2">
            <section
              className="rounded-xl border border-border bg-card p-5 shadow-sm"
              aria-labelledby="course-schedule-heading"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h2
                    id="course-schedule-heading"
                    className="text-lg font-semibold text-foreground"
                  >
                    Upcoming study sessions
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    The next 30 days for this course
                  </p>
                </div>
                <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={openScheduleDialog}>
                  <CalendarClock aria-hidden="true" className="mr-2 h-4 w-4" />
                  Schedule study
                </Button>
              </div>
              {scheduleLoading ? (
                <p role="status" className="mt-4 text-sm text-muted-foreground">
                  Loading your schedule…
                </p>
              ) : courseScheduleEvents.length > 0 ? (
                <ul className="mt-4 space-y-3">
                  {courseScheduleEvents.slice(0, 5).map(session => {
                    const topic = courseTopics.find(item => item.id === session.topicId);
                    return (
                      <li key={session.id} className="rounded-lg border border-border p-3">
                        <p className="text-sm font-medium text-foreground">{session.title}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {session.date.toLocaleString([], {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                          {' · '}
                          {Math.max(
                            1,
                            Math.round(
                              (session.endDate.getTime() - session.date.getTime()) / 60_000
                            )
                          )}{' '}
                          min
                        </p>
                        {topic && (
                          <Link
                            href={`/courses/${encodeURIComponent(String(course.id))}/units/${encodeURIComponent(topic.unitId)}/topics/${encodeURIComponent(topic.id)}?scheduledEventId=${encodeURIComponent(session.id)}`}
                            className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                          >
                            Study {topic.title}
                            <ChevronRight aria-hidden="true" className="h-4 w-4" />
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-4 rounded-lg border border-dashed border-border p-4">
                  <p className="text-sm text-muted-foreground">
                    No upcoming study sessions for this course.
                  </p>
                </div>
              )}
              {scheduleQueryError && (
                <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">
                  Schedule sessions could not be loaded.{' '}
                  <button
                    type="button"
                    className="font-medium underline"
                    onClick={() => void refetchScheduledEvents()}
                  >
                    Retry
                  </button>
                </p>
              )}
            </section>

            <section
              className="rounded-xl border border-border bg-card p-5 shadow-sm"
              aria-labelledby="course-goals-heading"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <h2 id="course-goals-heading" className="text-lg font-semibold text-foreground">
                    Course goals
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Track outcomes linked to this course
                  </p>
                </div>
                <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setShowGoalWizard(true)}>
                  <Target aria-hidden="true" className="mr-2 h-4 w-4" />
                  Set goal
                </Button>
              </div>
              {goalsLoading ? (
                <p role="status" className="mt-4 text-sm text-muted-foreground">
                  Loading course goals…
                </p>
              ) : goalsQueryError ? (
                <p role="alert" className="mt-4 text-sm text-rose-700 dark:text-rose-300">
                  Course goals could not be loaded.{' '}
                  <button
                    type="button"
                    className="font-medium underline"
                    onClick={() => void refetchGoals()}
                  >
                    Retry
                  </button>
                </p>
              ) : courseGoals.length > 0 ? (
                <ul className="mt-4 space-y-4">
                  {courseGoals.slice(0, 4).map(goal => {
                    const percentage = Math.min(100, Math.max(0, Math.round(goal.progress ?? 0)));
                    return (
                      <li key={goal.id}>
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-sm font-medium text-foreground">{goal.title}</p>
                          {goal.targetDate && (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              Due{' '}
                              {new Date(
                                `${goal.targetDate.slice(0, 10)}T00:00:00`
                              ).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        <div
                          className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
                          role="progressbar"
                          aria-label={`${goal.title} progress`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={percentage}
                        >
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${percentage}%` }}
                          />
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{percentage}% complete</p>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-4 rounded-lg border border-dashed border-border p-4">
                  <p className="text-sm text-muted-foreground">
                    No active goals are linked to this course yet.
                  </p>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
      {showEnrollment && (
        <UnitSelectionModal
          course={course}
          activeUnitIds={Array.from(activeUnitIds)}
          completedUnitIds={completedUnitIds}
          onClose={() => setShowEnrollment(false)}
          onComplete={action => {
            setShowEnrollment(false);
            void refreshUnitEnrollment();
            toast.success(
              action === 'activated'
                ? 'Unit added to your active units.'
                : 'Unit removed from your active units. Your progress was kept.'
            );
          }}
        />
      )}
      <GoalCreationWizard
        isOpen={showGoalWizard}
        onClose={() => setShowGoalWizard(false)}
        initialData={courseGoalInitialData}
        onGoalCreated={() => {
          setShowGoalWizard(false);
          void queryClient.invalidateQueries({
            queryKey: ['course-overview-goals', user?.id, courseId],
          });
          void queryClient.invalidateQueries({
            queryKey: ['course-roadmap-goals', user?.id, course.id],
          });
          toast.success('Course goal created.');
        }}
      />
      <Dialog
        open={showScheduleDialog}
        onOpenChange={open => {
          if (!open && !isScheduling) setShowScheduleDialog(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule course study</DialogTitle>
            <DialogDescription>
              Schedule a focused session for this course or one of its topics.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={scheduleCourseStudy} className="space-y-4">
            <div>
              <label
                htmlFor="course-study-topic"
                className="mb-1 block text-sm font-medium text-foreground"
              >
                Study focus
              </label>
              <select
                id="course-study-topic"
                value={scheduleTopicId}
                onChange={event => {
                  setScheduleTopicId(event.target.value);
                  setScheduleError('');
                }}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              >
                <option value="">Entire course</option>
                {courseTopics.map(topic => (
                  <option key={topic.id} value={topic.id}>
                    {topic.unitTitle} — {topic.title}
                  </option>
                ))}
              </select>
            </div>
            {courseGoals.length > 0 && (
              <div>
                <label
                  htmlFor="course-study-goal"
                  className="mb-1 block text-sm font-medium text-foreground"
                >
                  Link to goal
                </label>
                <select
                  id="course-study-goal"
                  value={scheduleGoalId}
                  onChange={event => setScheduleGoalId(event.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                >
                  <option value="">No goal</option>
                  {courseGoals.map(goal => (
                    <option key={goal.id} value={goal.id}>
                      {goal.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="course-study-start"
                  className="mb-1 block text-sm font-medium text-foreground"
                >
                  Start date and time
                </label>
                <input
                  id="course-study-start"
                  type="datetime-local"
                  required
                  min={localDateTimeValue(new Date())}
                  value={scheduledStart}
                  onChange={event => {
                    setScheduledStart(event.target.value);
                    setScheduleError('');
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </div>
              <div>
                <label
                  htmlFor="course-study-duration"
                  className="mb-1 block text-sm font-medium text-foreground"
                >
                  Duration
                </label>
                <select
                  id="course-study-duration"
                  value={scheduleDuration}
                  onChange={event => {
                    setScheduleDuration(Number(event.target.value));
                    setScheduleError('');
                  }}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                >
                  {[25, 45, 60, 90, 120].map(minutes => (
                    <option key={minutes} value={minutes}>
                      {minutes} minutes
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {scheduleQueryError && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                The full planner could not be checked. Saved calendar events will still be checked
                before saving.
              </p>
            )}
            {scheduleConflict && (
              <p
                role="alert"
                className="flex items-start gap-2 text-sm text-rose-700 dark:text-rose-300"
              >
                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                This time overlaps with “{scheduleConflict.title}” at{' '}
                {scheduleConflict.date.toLocaleString()}.
              </p>
            )}
            {scheduleError && !scheduleConflict && (
              <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                {scheduleError}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowScheduleDialog(false)}
                disabled={isScheduling}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  isScheduling ||
                  (scheduleLoading && !scheduleQueryError) ||
                  Boolean(scheduleConflict)
                }
              >
                {isScheduling ? 'Scheduling…' : 'Add to schedule'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
