import Link from 'next/link';
import { BookOpen, ClipboardCheck, Clock, Target, Trophy } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { StatCard } from '@/shared/components/ui/StatCard';
import type { ProgressData } from '@/shared/types/progressInterface';
import CourseProgressList from '@/features/learning-management/components/progress/CourseProgressList';
import FlashcardStatsCard from '@/features/learning-management/components/progress/FlashcardStatsCard';
import type { ProgressDashboardViewModel } from '@/features/learning-management/hooks/progressDashboardViewModel';

export default function ProgressOverview({
  progressData,
  viewModel,
  rangeDays,
  selectedCourseId,
  isFlashcardsPending,
  isFlashcardsError,
  onRefresh,
}: {
  progressData?: ProgressData;
  viewModel: ProgressDashboardViewModel;
  rangeDays: 30 | 90 | 365;
  selectedCourseId: string;
  isFlashcardsPending: boolean;
  isFlashcardsError: boolean;
  onRefresh: () => void;
}) {
  const { courseState, nextCourse, visibleCourses, visibleDeadlines } = viewModel;
  const courseScoped = Boolean(selectedCourseId);

  return (
    <div className="space-y-6">
      {viewModel.dataWarnings.length > 0 && (
        <Card className="border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-amber-900 dark:text-amber-200">
              Some sections are incomplete or a refresh failed ({viewModel.dataWarnings.join(', ')}). Available data is shown where possible.
            </p>
            <button
              type="button"
              onClick={onRefresh}
              className="shrink-0 rounded-md border border-amber-400 px-3 py-1.5 text-sm text-amber-950 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-100 dark:hover:bg-amber-900/40"
            >
              Retry
            </button>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <StatCard
          icon={Target}
          title={courseScoped ? 'Course Progress' : 'Weighted Course Progress'}
          value={viewModel.courseProgressValue}
          subtitle={viewModel.courseProgressSubtitle}
          colorClass="bg-indigo-600"
        />
        <StatCard
          icon={BookOpen}
          title="Published topic coverage"
          value={viewModel.topicCoverageValue}
          subtitle="Completed topics in the currently published curriculum"
          colorClass="bg-teal-600"
        />
        <StatCard
          icon={ClipboardCheck}
          title="Assessment average"
          value={
            progressData?.sectionStates?.assessmentTrends === 'unavailable'
              ? 'Unavailable'
              : viewModel.assessmentAverage === null
                ? 'No attempts'
                : `${viewModel.assessmentAverage.toFixed(1)}%`
          }
          subtitle={
            viewModel.assessmentAverage === null
              ? `Completed attempts · last ${rangeDays} days`
              : `${viewModel.assessmentSampleCount} completed attempt${viewModel.assessmentSampleCount === 1 ? '' : 's'} · last ${rangeDays} days`
          }
          colorClass="bg-violet-600"
        />
        <StatCard
          icon={Clock}
          title="Study Hours"
          value={
            progressData?.sectionStates?.studyTime === 'unavailable'
              ? 'Unavailable'
              : progressData?.stats?.studyHours ?? 'No data'
          }
          subtitle={
            progressData?.sectionStates?.studyTime === 'empty'
              ? 'No valid completed sessions recorded'
              : 'All-time total from valid completed study sessions'
          }
          colorClass="bg-indigo-500"
        />
        <StatCard
          icon={Trophy}
          title="Achievements"
          value={
            progressData?.sectionStates?.achievements === 'unavailable'
              ? 'Unavailable'
              : progressData?.achievements?.length ?? 0
          }
          subtitle="Earned Badges"
          colorClass="bg-amber-500"
        />
      </div>

      {courseState === 'unavailable' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">
          {typeof progressData?.totalCourses === 'number' && progressData.totalCourses > 0
            ? 'Active enrollments exist, but course progress is unavailable.'
            : 'Course enrollment data is unavailable.'}
        </CardContent></Card>
      ) : visibleCourses.length ? (
        <>
          {courseState === 'partial' && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Some enrollment progress is unavailable. Archived enrollments remain visible as historical records and are excluded from current totals.
            </p>
          )}
          <CourseProgressList courses={visibleCourses} />
        </>
      ) : courseState === 'empty' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">No course enrollments.</CardContent></Card>
      ) : courseState === 'partial' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">
          Enrollment records were returned, but course progress details were malformed or unavailable.
        </CardContent></Card>
      ) : (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">Enrolled course progress is unavailable.</CardContent></Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <FlashcardStatsCard
          stats={progressData?.flashcards}
          isLoading={isFlashcardsPending && !progressData?.flashcards}
          isRefreshingWithError={isFlashcardsError}
          courseScoped={courseScoped}
        />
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
      </div>

      <Card>
        <CardHeader><CardTitle>Upcoming deadlines</CardTitle></CardHeader>
        <CardContent>
          {progressData?.sectionStates?.deadlines === 'unavailable' ? (
            <p className="text-sm text-muted-foreground">Deadline data is unavailable.</p>
          ) : visibleDeadlines.length ? (
            <>
              {progressData?.sectionStates?.deadlines === 'partial' && (
                <p className="mb-3 text-sm text-amber-700 dark:text-amber-300" role="status">
                  Some deadline records could not be displayed; this list may be incomplete.
                </p>
              )}
              <ul className="space-y-2">
                {[...visibleDeadlines]
                  .sort((left, right) => left.daysLeft - right.daysLeft)
                  .slice(0, 3)
                  .map(deadline => (
                    <li key={deadline.id} className="flex flex-col justify-between gap-1 text-sm sm:flex-row">
                      <span className="font-medium">{deadline.title}</span>
                      <span className="text-muted-foreground">
                        {deadline.course} · {deadline.daysLeft} day{deadline.daysLeft === 1 ? '' : 's'}
                      </span>
                    </li>
                  ))}
              </ul>
            </>
          ) : progressData?.sectionStates?.deadlines === 'partial' ? (
            <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
              Some deadline records could not be displayed; no valid records remain to show.
            </p>
          ) : progressData?.sectionStates?.deadlines === 'empty' ? (
            <p className="text-sm text-muted-foreground">No upcoming deadlines.</p>
          ) : courseScoped ? (
            <p className="text-sm text-muted-foreground">No upcoming deadlines are associated with this course.</p>
          ) : (
            <p className="text-sm text-muted-foreground">Deadline data is unavailable.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Goals</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-3 text-sm text-muted-foreground">Review active goals and academic milestones in the owning workspace.</p>
            <Link className="text-sm font-medium underline" href="/study-planner/goals">Open Learning Goals</Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Important milestones</CardTitle></CardHeader>
          <CardContent>
            <p className="mb-3 text-sm text-muted-foreground">
              {progressData?.sectionStates?.achievements === 'unavailable'
                ? 'Milestone data is unavailable.'
                : progressData?.achievements?.length
                  ? `${progressData.achievements.length} earned milestone${progressData.achievements.length === 1 ? '' : 's'} recorded.`
                  : 'No earned milestones are recorded.'}
            </p>
            <Link className="text-sm font-medium underline" href="/profile/achievements">
              View milestones
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
