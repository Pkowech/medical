import type {
  Deadline,
  MasteryTopic,
  ProgressActivity,
  ProgressData,
  ProgressSectionState,
} from '@/shared/types/progressInterface';

export interface ProgressDashboardViewModel {
  allCourses: NonNullable<ProgressData['courseProgress']>;
  publishedCourses: NonNullable<ProgressData['courseProgress']>;
  coursesWithCurriculum: NonNullable<ProgressData['courseProgress']>;
  visibleCourses: NonNullable<ProgressData['courseProgress']>;
  visibleMasteryTopics: MasteryTopic[];
  visibleActivities: ProgressActivity[];
  visibleDeadlines: Deadline[];
  assessmentTrends: NonNullable<ProgressData['performanceTrends']>;
  studyTimeTrends: NonNullable<ProgressData['weeklyProgress']>;
  assessmentSampleCount: number;
  assessmentAverage: number | null;
  topicCoverageValue: string;
  courseProgressValue: string;
  courseProgressSubtitle: string;
  courseState?: ProgressSectionState;
  masteryState?: ProgressSectionState;
  noCurrentCourses: boolean;
  noPublishedUnits: boolean;
  nextCourse?: NonNullable<ProgressData['courseProgress']>[number];
  dataWarnings: string[];
}

export function createProgressDashboardViewModel(
  progressData: ProgressData | undefined,
  selectedCourseId: string,
): ProgressDashboardViewModel {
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
  const assessmentTrends = (progressData?.performanceTrends ?? []).filter(
    trend => (trend.scoreCount ?? 0) > 0,
  );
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
  const topicCoverageAvailable =
    topicCoverageCourses.length > 0 &&
    topicCoverageCourses.every(
      course =>
        course.completedTopics !== null &&
        course.completedTopics !== undefined &&
        course.totalTopics !== null &&
        course.totalTopics !== undefined,
    );
  const completedTopicCount = topicCoverageAvailable
    ? topicCoverageCourses.reduce(
        (total, course) => total + (course.completedTopics ?? 0),
        0,
      )
    : null;
  const totalTopicCount = topicCoverageAvailable
    ? topicCoverageCourses.reduce(
        (total, course) => total + (course.totalTopics ?? 0),
        0,
      )
    : null;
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
        : selectedCourseId &&
            selectedCourse?.courseAvailabilityState === 'archived'
          ? 'Archived enrollment; progress retained as historical only'
          : selectedCourseId &&
              selectedCourse?.courseAvailabilityState === 'unpublished'
            ? 'The course is not currently published; progress is not calculated.'
            : selectedCourseId && selectedCourse?.progressState === 'empty'
              ? 'No published units are available to measure.'
              : selectedCourseId &&
                  selectedCourse?.progressState === 'unavailable'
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
  const topicCoverageValue =
    courseState === 'unavailable'
      ? 'Unavailable'
      : courseState === 'empty'
        ? 'No enrollments'
        : selectedCourseId &&
            selectedCourse?.courseAvailabilityState !== 'available'
          ? 'Unavailable'
          : noCurrentCourses
            ? 'No current courses'
            : completedTopicCount === null || totalTopicCount === null
              ? 'Partial'
              : totalTopicCount === 0
                ? 'No published topics'
                : `${completedTopicCount}/${totalTopicCount}`;
  const masteryState = progressData?.sectionStates?.mastery;
  const visibleMasteryState =
    masteryState === 'unavailable'
      ? 'unavailable'
      : selectedCourseId && visibleMasteryTopics.length === 0
        ? masteryState === 'partial'
          ? 'partial'
          : 'empty'
        : masteryState;

  return {
    allCourses,
    publishedCourses,
    coursesWithCurriculum,
    visibleCourses,
    visibleMasteryTopics,
    visibleActivities,
    visibleDeadlines,
    assessmentTrends,
    studyTimeTrends,
    assessmentSampleCount,
    assessmentAverage,
    topicCoverageValue,
    courseProgressValue,
    courseProgressSubtitle,
    courseState,
    masteryState: visibleMasteryState,
    noCurrentCourses,
    noPublishedUnits,
    nextCourse,
    dataWarnings: [...(progressData?.dataWarnings ?? [])],
  };
}
