import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type { ProgressSectionState } from '@/shared/types/progressInterface';
import type { ProgressDashboardViewModel } from '@/features/learning-management/hooks/progressDashboardViewModel';

export default function ProgressNextAction({
  nextCourse,
  courseState,
}: {
  nextCourse: ProgressDashboardViewModel['nextCourse'];
  courseState?: ProgressSectionState;
}) {
  return (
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
        ) : courseState === 'unavailable' || courseState === 'partial' ? (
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
  );
}
