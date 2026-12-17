import type { CourseProgress } from '@/shared/types/progressInterface';

export default function ProgressDashboardHeader({
  courses,
  rangeDays,
  selectedCourseId,
  dataUpdatedAt,
  onRangeChange,
  onCourseChange,
  onRefresh,
  onReset,
}: {
  courses: CourseProgress[];
  rangeDays: 30 | 90 | 365;
  selectedCourseId: string;
  dataUpdatedAt: number;
  onRangeChange: (range: 30 | 90 | 365) => void;
  onCourseChange: (courseId: string) => void;
  onRefresh: () => void;
  onReset: () => void;
}) {
  return (
    <section aria-labelledby="progress-filters-heading" className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-3 shadow-sm sm:p-5 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0 max-w-2xl">
        <h2 id="progress-filters-heading" className="text-base font-semibold tracking-tight sm:text-lg">Refine your progress</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose a course and assessment window to focus the dashboard.
        </p>
        <p className="mt-2 hidden text-xs text-muted-foreground lg:block">
          Study time is learner-wide; course selection filters course, assessment, mastery, activity, and flashcard data.
          {dataUpdatedAt > 0
            ? ` Updated ${new Date(dataUpdatedAt).toLocaleString()}.`
            : ''}
        </p>
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:flex lg:items-end">
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
          Assessment window
          <select
            className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-w-36 lg:w-auto"
            value={rangeDays}
            onChange={event => {
              const value = event.currentTarget.value;
              if (value === '30') onRangeChange(30);
              else if (value === '90') onRangeChange(90);
              else if (value === '365') onRangeChange(365);
            }}
          >
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 12 months</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
          Course
          <select
            className="h-10 w-full min-w-0 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-w-44 lg:w-auto"
            value={selectedCourseId}
            onChange={event => onCourseChange(event.currentTarget.value)}
          >
            <option value="">All courses</option>
            {courses.map(course => (
              <option key={course.id} value={course.id}>{course.title}</option>
            ))}
          </select>
        </label>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-1">
          <button
            type="button"
            onClick={onRefresh}
            className="h-10 flex-1 rounded-md border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:flex-none"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={rangeDays === 365 && selectedCourseId === ''}
            className="h-10 flex-1 rounded-md border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 lg:flex-none"
          >
            Reset
          </button>
        </div>
      </div>
    </section>
  );
}
