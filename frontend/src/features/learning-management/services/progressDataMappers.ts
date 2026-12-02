import type { CardStats } from '@/features/assessment/services/flashcardApi';
import type {
  CourseProgress,
  Deadline,
  FlashcardStats,
  MasteryTopic,
  PerformanceTrend,
  ProgressActivity,
  ProgressSectionState,
  RawActivity,
  RawCourseProgress,
  WeeklyProgress,
} from '@/shared/types/progressInterface';

type AssessmentTrendRow = {
  month: string;
  averagePercentage: number;
  attemptCount: number;
};

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const mapCanonicalActivity = (
  item: RawActivity,
): ProgressActivity | null => {
  const details =
    typeof item.details === 'object' && item.details !== null ? item.details : undefined;
  const id =
    (typeof item.id === 'string' ? item.id : undefined) ??
    (typeof item._id === 'string' ? item._id : undefined);
  if (!id) return null;

  const association = (
    key: 'courseId' | 'unitId' | 'topicId' | 'materialId',
  ): string | undefined =>
    (typeof item[key] === 'string' ? item[key] : undefined) ??
    (typeof details?.[key] === 'string' ? details[key] : undefined);

  return {
    id,
    type:
      (typeof item.type === 'string' ? item.type : undefined) ??
      (typeof item.kind === 'string' ? item.kind : undefined) ??
      'activity',
    title:
      (typeof item.title === 'string' ? item.title : undefined) ??
      (typeof item.description === 'string' ? item.description : undefined) ??
      'Activity',
    date:
      (typeof item.date === 'string' ? item.date : undefined) ??
      (typeof item.createdAt === 'string' ? item.createdAt : undefined) ??
      (typeof item.timestamp === 'string' ? item.timestamp : undefined) ??
      '',
    score: isFiniteNumber(item.score)
      ? item.score
      : isFiniteNumber(details?.score)
        ? details.score
        : undefined,
    courseId: association('courseId'),
    unitId: association('unitId'),
    topicId: association('topicId'),
    ...(association('materialId')
      ? { materialId: association('materialId') }
      : {}),
  };
};

export const mapMasteryData = (
  value: unknown,
): { topics: MasteryTopic[]; state: ProgressSectionState } => {
  if (!Array.isArray(value)) return { topics: [], state: 'unavailable' };
  if (value.length === 0) return { topics: [], state: 'empty' };

  const topics: MasteryTopic[] = [];
  const seenTopicIds = new Set<string>();
  let malformedRows = 0;
  for (const candidate of value) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      malformedRows += 1;
      continue;
    }

    const row = candidate as Record<string, unknown>;
    const valid =
      typeof row.topicId === 'string' &&
      row.topicId.length > 0 &&
      typeof row.topicName === 'string' &&
      (row.courseId === null || typeof row.courseId === 'string') &&
      (row.courseName === null || typeof row.courseName === 'string') &&
      (row.unitId === null || typeof row.unitId === 'string') &&
      (row.unitName === null || typeof row.unitName === 'string') &&
      isFiniteNumber(row.pKnown) &&
      row.pKnown >= 0 &&
      row.pKnown <= 1 &&
      isNonNegativeInteger(row.evidenceCount) &&
      ((row.evidenceSufficiency === 'no_evidence' && row.evidenceCount === 0) ||
        (row.evidenceSufficiency === 'not_calibrated' && row.evidenceCount > 0)) &&
      typeof row.lastStateUpdatedAt === 'string' &&
      Number.isFinite(Date.parse(row.lastStateUpdatedAt)) &&
      (row.freshness === 'current' ||
        row.freshness === 'stale' ||
        row.freshness === 'unknown');

    if (!valid || seenTopicIds.has(row.topicId as string)) {
      malformedRows += 1;
      continue;
    }

    seenTopicIds.add(row.topicId as string);
    topics.push({
      topicId: row.topicId as string,
      topicName: row.topicName as string,
      courseId: row.courseId as string | null,
      courseName: row.courseName as string | null,
      unitId: row.unitId as string | null,
      unitName: row.unitName as string | null,
      pKnown: row.pKnown as number,
      evidenceCount: row.evidenceCount as number,
      evidenceSufficiency: row.evidenceSufficiency as MasteryTopic['evidenceSufficiency'],
      lastStateUpdatedAt: row.lastStateUpdatedAt as string,
      freshness: row.freshness as MasteryTopic['freshness'],
      ...(row.dataQuality === 'partial' ? { dataQuality: 'partial' as const } : {}),
    });
  }

  const mappedTopics =
    malformedRows > 0
      ? topics.map(topic => ({ ...topic, dataQuality: 'partial' as const }))
      : topics;

  return {
    topics: mappedTopics,
    state:
      malformedRows === 0
        ? 'available'
        : topics.length > 0
          ? 'partial'
          : 'unavailable',
  };
};

export const mapDeadlineData = (
  value: unknown,
  now = new Date(),
): { deadlines: Deadline[]; state: ProgressSectionState } => {
  if (!Array.isArray(value)) return { deadlines: [], state: 'unavailable' };
  if (value.length === 0) return { deadlines: [], state: 'empty' };

  const deadlines: Deadline[] = [];
  let malformedRows = 0;
  for (const candidate of value) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      malformedRows += 1;
      continue;
    }

    const row = candidate as Record<string, unknown>;
    const dueDate =
      typeof row.dueDate === 'string'
        ? row.dueDate
        : typeof row.date === 'string'
          ? row.date
          : null;
    const sourceType = typeof row.type === 'string' ? row.type : undefined;
    const normalizedType =
      row.type === 'deadline'
        ? 'assignment'
        : row.type === 'study'
          ? 'schedule'
          : row.type;
    const type =
      normalizedType === 'exam' ||
      normalizedType === 'assignment' ||
      normalizedType === 'quiz' ||
      normalizedType === 'goal' ||
      normalizedType === 'schedule'
        ? normalizedType
        : null;
    const priority =
      row.priority === 'high' || row.priority === 'medium' || row.priority === 'low'
        ? row.priority
        : null;

    if (
      typeof row.id !== 'string' ||
      row.id.length === 0 ||
      typeof row.title !== 'string' ||
      row.title.length === 0 ||
      typeof row.course !== 'string' ||
      dueDate === null ||
      !Number.isFinite(Date.parse(dueDate)) ||
      type === null ||
      priority === null ||
      (row.courseId !== null && row.courseId !== undefined && typeof row.courseId !== 'string')
    ) {
      malformedRows += 1;
      continue;
    }

    deadlines.push({
      id: row.id,
      title: row.title,
      date: dueDate,
      type,
      sourceType,
      ...(row.metadata !== undefined ? { metadata: row.metadata } : {}),
      priority,
      course: row.course,
      courseId: typeof row.courseId === 'string' ? row.courseId : undefined,
      daysLeft: Math.ceil(
        (Date.parse(dueDate) - now.getTime()) / (1000 * 60 * 60 * 24),
      ),
    });
  }

  return {
    deadlines,
    state:
      malformedRows === 0
        ? 'available'
        : deadlines.length > 0
          ? 'partial'
          : 'unavailable',
  };
};

const formatMonth = (month: string): string => {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleString('default', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
};

export const mapAssessmentTrendData = (
  value: unknown
): { trends: PerformanceTrend[]; state: ProgressSectionState } => {
  if (!Array.isArray(value)) return { trends: [], state: 'unavailable' };
  if (value.length === 0) return { trends: [], state: 'empty' };

  const mappedTrends: Array<{ key: string; trend: PerformanceTrend }> = [];
  const seenMonths = new Set<string>();
  let malformedRows = 0;
  for (const candidate of value) {
    if (typeof candidate !== 'object' || candidate === null) {
      malformedRows += 1;
      continue;
    }
    const row = candidate as Partial<AssessmentTrendRow>;
    if (
      typeof row.month !== 'string' ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) ||
      !isFiniteNumber(row.averagePercentage) ||
      row.averagePercentage < 0 ||
      row.averagePercentage > 100 ||
      !isNonNegativeInteger(row.attemptCount) ||
      row.attemptCount === 0
    ) {
      malformedRows += 1;
      continue;
    }
    if (seenMonths.has(row.month)) {
      malformedRows += 1;
      continue;
    }
    seenMonths.add(row.month);
    mappedTrends.push({
      key: row.month,
      trend: {
        month: formatMonth(row.month),
        score: row.averagePercentage,
        scoreCount: row.attemptCount,
        attemptCount: row.attemptCount,
      },
    });
  }
  mappedTrends.sort((left, right) => left.key.localeCompare(right.key));
  const trends = mappedTrends.map(({ trend }) => trend);

  return {
    trends,
    state: malformedRows === 0 ? 'available' : trends.length > 0 ? 'partial' : 'unavailable',
  };
};

const unavailableFlashcardStats = (): FlashcardStats => ({
  totalCards: null,
  due: null,
  mastered: null,
  notMastered: null,
  avgEaseFactor: null,
  averageInterval: null,
  status: 'unavailable',
});

export const mapWeeklyStudyTimeData = (
  value: unknown,
): { progress: WeeklyProgress[]; state: ProgressSectionState } => {
  if (!Array.isArray(value) || value.length === 0) {
    return { progress: [], state: 'unavailable' };
  }

  const rows = new Map<string, number>();
  const duplicateDates = new Set<string>();
  let malformedRows = 0;
  for (const candidate of value) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      malformedRows += 1;
      continue;
    }

    const row = candidate as Record<string, unknown>;
    const date = row.date;
    const minutes = row.minutes;
    if (
      typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isSafeInteger(Date.parse(`${date}T00:00:00.000Z`)) ||
      new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date ||
      !isNonNegativeInteger(minutes)
    ) {
      malformedRows += 1;
      continue;
    }
    if (rows.has(date)) {
      rows.delete(date);
      duplicateDates.add(date);
      malformedRows += 1;
      continue;
    }
    if (!duplicateDates.has(date)) rows.set(date, minutes);
  }

  const sortedRows = [...rows.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  );
  const consecutive =
    sortedRows.length === 7 &&
    sortedRows.every(([date], index) => {
      if (index === 0) return true;
      const previous = Date.parse(`${sortedRows[index - 1][0]}T00:00:00.000Z`);
      return Date.parse(`${date}T00:00:00.000Z`) - previous === 86_400_000;
    });
  const progress = sortedRows.map(([date, minutes]) => ({
    date,
    day: new Date(`${date}T00:00:00.000Z`).toLocaleString('default', {
      weekday: 'short',
      timeZone: 'UTC',
    }),
    hours: Math.round((minutes / 60) * 10) / 10,
  }));
  const hasRecordedTime = sortedRows.some(([, minutes]) => minutes > 0);

  return {
    progress,
    state:
      malformedRows > 0 || !consecutive
        ? progress.length > 0
          ? 'partial'
          : 'unavailable'
        : hasRecordedTime
          ? 'available'
          : 'empty',
  };
};

export const mapFlashcardStats = (result: PromiseSettledResult<CardStats>): FlashcardStats => {
  if (result.status === 'rejected') return unavailableFlashcardStats();
  const source = result.value;
  if (!source || !isNonNegativeInteger(source.totalCards)) {
    return unavailableFlashcardStats();
  }

  const due = isNonNegativeInteger(source.dueToday) ? source.dueToday : null;
  const mastered = isNonNegativeInteger(source.mastered) ? source.mastered : null;
  const notMastered = isNonNegativeInteger(source.notMastered) ? source.notMastered : null;
  const avgEaseFactor = isFiniteNumber(source.avgEaseFactor) ? source.avgEaseFactor : null;
  const averageInterval = isFiniteNumber(source.averageInterval) ? source.averageInterval : null;
  const hasMissingMetrics =
    due === null ||
    mastered === null ||
    notMastered === null ||
    (source.totalCards > 0 && (avgEaseFactor === null || averageInterval === null));
  const countsExceedDeck =
    (due !== null && due > source.totalCards) ||
    (mastered !== null && mastered > source.totalCards) ||
    (notMastered !== null && notMastered > source.totalCards);
  const cardCountsDoNotReconcile =
    mastered !== null && notMastered !== null && mastered + notMastered !== source.totalCards;
  const invalidAverages =
    (avgEaseFactor !== null && avgEaseFactor < 0) ||
    (averageInterval !== null && averageInterval < 0);

  return {
    totalCards: source.totalCards,
    due,
    mastered,
    notMastered,
    avgEaseFactor,
    averageInterval,
    status:
      countsExceedDeck || cardCountsDoNotReconcile || invalidAverages
        ? 'partial'
        : hasMissingMetrics
          ? 'partial'
          : source.totalCards === 0
            ? avgEaseFactor === null && averageInterval === null
              ? 'empty'
              : 'partial'
            : 'available',
  };
};

export const mapCourseProgressData = (
  value: unknown
): {
  courses: CourseProgress[];
  state: ProgressSectionState;
  weightedProgress: number | null;
  enrollmentCount: number | null;
} => {
  if (!Array.isArray(value)) {
    return {
      courses: [],
      state: 'unavailable',
      weightedProgress: null,
      enrollmentCount: null,
    };
  }
  if (value.length === 0) {
    return { courses: [], state: 'empty', weightedProgress: null, enrollmentCount: 0 };
  }

  const courses: CourseProgress[] = [];
  let malformedRows = 0;
  let unavailableProgress = 0;
  for (const rawCandidate of value) {
    if (typeof rawCandidate !== 'object' || rawCandidate === null || Array.isArray(rawCandidate)) {
      malformedRows += 1;
      continue;
    }
    const candidate = rawCandidate as RawCourseProgress;
    const id =
      typeof candidate.courseId === 'string'
        ? candidate.courseId
        : typeof candidate.id === 'string'
          ? candidate.id
          : null;
    if (!id) {
      malformedRows += 1;
      continue;
    }
    const rawProgress =
      candidate.progressPercentage !== undefined
        ? candidate.progressPercentage
        : candidate.progress;
    const mappedPercentage =
      rawProgress === null
        ? null
        : isFiniteNumber(rawProgress) && rawProgress >= 0 && rawProgress <= 100
          ? rawProgress
          : null;
    const progressPercentage =
      candidate.progressState === 'empty' ? null : mappedPercentage;
    if (
      progressPercentage === null &&
      candidate.progressState !== 'empty' &&
      candidate.courseAvailabilityState !== 'archived' &&
      candidate.courseAvailabilityState !== 'unpublished'
    ) {
      unavailableProgress += 1;
    }
    const estimatedHours =
      isFiniteNumber(candidate.estimatedHours) && candidate.estimatedHours > 0
        ? candidate.estimatedHours
        : null;
    const rawCompletedUnits = isNonNegativeInteger(candidate.completedUnits)
      ? candidate.completedUnits
      : null;
    const rawTotalUnits = isNonNegativeInteger(candidate.totalUnits)
      ? candidate.totalUnits
      : null;
    const hasInconsistentUnitCounts =
      rawCompletedUnits !== null &&
      rawTotalUnits !== null &&
      rawCompletedUnits > rawTotalUnits;
    const completedUnits = hasInconsistentUnitCounts ? null : rawCompletedUnits;
    const totalUnits = hasInconsistentUnitCounts ? null : rawTotalUnits;
    const rawCompletedTopics = isNonNegativeInteger(candidate.completedTopics)
      ? candidate.completedTopics
      : null;
    const rawTotalTopics = isNonNegativeInteger(candidate.totalTopics)
      ? candidate.totalTopics
      : null;
    const hasInconsistentTopicCounts =
      rawCompletedTopics !== null &&
      rawTotalTopics !== null &&
      rawCompletedTopics > rawTotalTopics;
    const completedTopics = hasInconsistentTopicCounts ? null : rawCompletedTopics;
    const totalTopics = hasInconsistentTopicCounts ? null : rawTotalTopics;
    if (hasInconsistentUnitCounts || hasInconsistentTopicCounts) {
      malformedRows += 1;
    }

    courses.push({
      id,
      title:
        typeof candidate.title === 'string'
          ? candidate.title
          : typeof candidate.courseName === 'string'
            ? candidate.courseName
            : 'Course title unavailable',
      progressPercentage,
      completed: progressPercentage === null ? null : progressPercentage >= 100,
      progressState:
        candidate.progressState === 'empty'
          ? 'empty'
          : candidate.progressState === 'unavailable' || progressPercentage === null
          ? 'unavailable'
          : 'available',
      courseAvailabilityState:
        candidate.courseAvailabilityState === 'archived'
          ? 'archived'
          : candidate.courseAvailabilityState === 'unpublished'
            ? 'unpublished'
          : candidate.courseAvailabilityState === 'unavailable'
            ? 'unavailable'
            : 'available',
      estimatedHours,
      completedUnits,
      totalUnits,
      completedTopics,
      totalTopics,
      lastAccessedAt:
        typeof candidate.lastAccessedAt === 'string' &&
        Number.isFinite(Date.parse(candidate.lastAccessedAt))
          ? candidate.lastAccessedAt
          : null,
      lastAccessedAtState:
        candidate.lastAccessedAtState === 'empty'
          ? 'empty'
          : candidate.lastAccessedAtState === 'unavailable'
            ? 'unavailable'
            : typeof candidate.lastAccessedAt === 'string' &&
                Number.isFinite(Date.parse(candidate.lastAccessedAt))
              ? 'available'
              : 'unavailable',
    });
  }

  const currentCourses = courses.filter(
    course =>
      course.courseAvailabilityState !== 'archived' &&
      course.courseAvailabilityState !== 'unpublished' &&
      course.progressState !== 'empty',
  );
  const validForWeightedProgress =
    courses.length === value.length &&
    currentCourses.length > 0 &&
    currentCourses.every(
      course => course.progressPercentage !== null && course.estimatedHours !== null,
    );
  const totalEstimatedHours = validForWeightedProgress
    ? currentCourses.reduce((total, course) => total + course.estimatedHours!, 0)
    : 0;
  const weightedProgress = validForWeightedProgress
    ? Math.round(
        currentCourses.reduce(
          (total, course) => total + course.progressPercentage! * course.estimatedHours!,
          0
        ) / totalEstimatedHours
      )
    : null;
  const state =
    courses.length === 0
      ? malformedRows > 0
        ? 'partial'
        : 'unavailable'
      : malformedRows > 0 || unavailableProgress > 0
        ? 'partial'
        : 'available';

  return { courses, state, weightedProgress, enrollmentCount: value.length };
};
