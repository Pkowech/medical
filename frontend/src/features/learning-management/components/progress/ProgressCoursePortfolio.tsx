import { Card, CardContent } from '@/shared/components/ui/card';
import type { ProgressData } from '@/shared/types/progressInterface';
import type { ProgressDashboardViewModel } from '@/features/learning-management/hooks/progressDashboardViewModel';
import CourseProgressList from '@/features/learning-management/components/progress/CourseProgressList';

export default function ProgressCoursePortfolio({
  progressData,
  viewModel,
}: {
  progressData?: ProgressData;
  viewModel: ProgressDashboardViewModel;
}) {
  const { courseState, visibleCourses } = viewModel;

  if (courseState === 'unavailable') {
    return (
      <Card><CardContent className="p-4 text-sm text-muted-foreground">
        {typeof progressData?.totalCourses === 'number' && progressData.totalCourses > 0
          ? 'Active enrollments exist, but course progress is unavailable.'
          : 'Course enrollment data is unavailable.'}
      </CardContent></Card>
    );
  }

  if (visibleCourses.length > 0) {
    return (
      <>
        {courseState === 'partial' && (
          <p className="text-sm text-amber-700 dark:text-amber-300">
            Some enrollment progress is unavailable. Archived enrollments remain visible as historical records and are excluded from current totals.
          </p>
        )}
        <CourseProgressList courses={visibleCourses} />
      </>
    );
  }

  if (courseState === 'empty') {
    return (
      <Card><CardContent className="p-4 text-sm text-muted-foreground">No course enrollments.</CardContent></Card>
    );
  }

  if (courseState === 'partial') {
    return (
      <Card><CardContent className="p-4 text-sm text-muted-foreground">
        Enrollment records were returned, but course progress details were malformed or unavailable.
      </CardContent></Card>
    );
  }

  return (
    <Card><CardContent className="p-4 text-sm text-muted-foreground">Enrolled course progress is unavailable.</CardContent></Card>
  );
}
