import { BookOpen, ClipboardCheck, Clock, Target, Trophy } from 'lucide-react';
import { Card, CardContent } from '@/shared/components/ui/card';
import { StatCard } from '@/shared/components/ui/StatCard';
import type { ProgressData } from '@/shared/types/progressInterface';
import type { ProgressDashboardViewModel } from '@/features/learning-management/hooks/progressDashboardViewModel';

export default function ProgressSummaryGrid({
  progressData,
  viewModel,
  rangeDays,
  courseScoped,
  onRefresh,
}: {
  progressData?: ProgressData;
  viewModel: ProgressDashboardViewModel;
  rangeDays: 30 | 90 | 365;
  courseScoped: boolean;
  onRefresh: () => void;
}) {
  return (
    <>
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
    </>
  );
}
