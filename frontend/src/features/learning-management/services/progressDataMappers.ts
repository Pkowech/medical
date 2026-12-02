import type { CardStats } from '@/features/assessment/services/flashcardApi';
import type {
  CourseProgress,
  FlashcardStats,
  PerformanceTrend,
  ProgressActivity,
  ProgressSectionState,
  RawActivity,
  RawCourseProgress,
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

  const association = (key: 'courseId' | 'unitId' | 'topicId'): string | undefined =>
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
    const progressPercentage =
      rawProgress === null
        ? null
        : isFiniteNumber(rawProgress) && rawProgress >= 0 && rawProgress <= 100
          ? rawProgress
          : null;
    if (progressPercentage === null) unavailableProgress += 1;
    const estimatedHours =
      isFiniteNumber(candidate.estimatedHours) && candidate.estimatedHours > 0
        ? candidate.estimatedHours
        : null;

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
        candidate.progressState === 'unavailable' || progressPercentage === null
          ? 'unavailable'
          : 'available',
      estimatedHours,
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

  const validForWeightedProgress =
    courses.length === value.length &&
    courses.length > 0 &&
    courses.every(course => course.progressPercentage !== null && course.estimatedHours !== null);
  const totalEstimatedHours = validForWeightedProgress
    ? courses.reduce((total, course) => total + course.estimatedHours!, 0)
    : 0;
  const weightedProgress = validForWeightedProgress
    ? Math.round(
        courses.reduce(
          (total, course) => total + course.progressPercentage! * course.estimatedHours!,
          0
        ) / totalEstimatedHours
      )
    : null;
  const state =
    courses.length === 0
      ? 'unavailable'
      : malformedRows > 0 || unavailableProgress > 0
        ? 'partial'
        : 'available';

  return { courses, state, weightedProgress, enrollmentCount: value.length };
};
