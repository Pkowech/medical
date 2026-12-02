import { BookOpen, Clock, Trophy } from 'lucide-react';
import { Card, CardContent } from '@/shared/components/ui/card';
import { StatCard } from '@/shared/components/ui/StatCard';
import type { ProgressData } from '@/shared/types/progressInterface';
import type { ProgressDashboardViewModel } from '@/features/learning-management/hooks/progressDashboardViewModel';

export default function ProgressSummaryGrid({
  progressData,
  viewModel,
  courseScoped,
  onRefresh,
}: {
  progressData?: ProgressData;
  viewModel: ProgressDashboardViewModel;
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

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          icon={BookOpen}
          title="Published topic coverage"
          value={viewModel.topicCoverageValue}
          subtitle="Completed topics in the currently published curriculum"
          colorClass="bg-teal-600"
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
