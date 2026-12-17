import { BookOpen, Clock, Target, Trophy, TrendingUp } from 'lucide-react';
import { StatCard } from '@/shared/components/ui/StatCard';
import type { ProgressData } from '@/shared/types/progressInterface';
import type { ProgressDashboardViewModel } from '@/features/learning-management/hooks/progressDashboardViewModel';

export default function ProgressSummaryGrid({
  progressData,
  viewModel,
  rangeDays,
}: {
  progressData?: ProgressData;
  viewModel: ProgressDashboardViewModel;
  rangeDays: 30 | 90 | 365;
}) {
  return (
    <section id="course-progress" aria-labelledby="progress-summary-heading" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="progress-summary-heading" className="text-lg font-semibold tracking-tight text-foreground">Your progress at a glance</h2>
          <p className="text-sm text-muted-foreground">Course filters apply where available; study hours and achievements are all-time totals.</p>
        </div>
        <p className="text-xs text-muted-foreground">Assessment window · {rangeDays} days</p>
      </div>
      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 xl:grid-cols-5">
        <StatCard
          icon={TrendingUp}
          title="Course progress"
          value={viewModel.courseProgressValue}
          subtitle={viewModel.courseProgressSubtitle}
          colorClass="bg-blue-600"
        />
        <StatCard
          icon={BookOpen}
          title="Published topic coverage"
          value={viewModel.topicCoverageValue}
          subtitle="Completed topics in the currently published curriculum"
          colorClass="bg-teal-600"
        />
        <StatCard
          icon={Target}
          title="Assessment average"
          value={progressData?.sectionStates?.assessmentTrends === 'unavailable'
            ? 'Unavailable'
            : viewModel.assessmentAverage === null
              ? 'No attempts'
              : `${viewModel.assessmentAverage.toFixed(1)}%`}
          subtitle={progressData?.sectionStates?.assessmentTrends === 'unavailable'
            ? 'Assessment data unavailable'
            : `${viewModel.assessmentSampleCount} completed attempt${viewModel.assessmentSampleCount === 1 ? '' : 's'}`}
          colorClass="bg-violet-600"
        />
        <StatCard
          icon={Clock}
          title="Study hours"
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
    </section>
  );
}
