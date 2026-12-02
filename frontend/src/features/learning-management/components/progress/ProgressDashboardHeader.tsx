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
    <header className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5 lg:flex-row lg:items-end lg:justify-between">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight">Progress</h1>
        <p className="mt-1 hidden text-sm text-muted-foreground sm:block">
          Coverage, assessment results, recorded study time, mastery estimates, and recent learning activity.
        </p>
        <p className="mt-2 hidden text-xs text-muted-foreground sm:block">
          Assessment window: {rangeDays} days. Study-time chart: last 7 UTC days. Study time remains learner-wide; flashcard counts follow the course filter.
          {dataUpdatedAt > 0
            ? ` Last fetched ${new Date(dataUpdatedAt).toLocaleString()}.`
            : ''}
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Assessment window
          <select
            className="h-10 min-w-36 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
        <label className="flex flex-col gap-1 text-sm font-medium">
          Course
          <select
            className="h-10 min-w-44 rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={selectedCourseId}
            onChange={event => onCourseChange(event.currentTarget.value)}
          >
            <option value="">All courses</option>
            {courses.map(course => (
              <option key={course.id} value={course.id}>{course.title}</option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="h-10 rounded-md border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={rangeDays === 365 && selectedCourseId === ''}
            className="h-10 rounded-md border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            Reset
          </button>
        </div>
      </div>
    </header>
  );
}
