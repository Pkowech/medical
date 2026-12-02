import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type { ProgressData } from '@/shared/types/progressInterface';
import FlashcardStatsCard from '@/features/learning-management/components/progress/FlashcardStatsCard';
import ProgressCoursePortfolio from '@/features/learning-management/components/progress/ProgressCoursePortfolio';
import ProgressDeadlines from '@/features/learning-management/components/progress/ProgressDeadlines';
import ProgressNextAction from '@/features/learning-management/components/progress/ProgressNextAction';
import ProgressSummaryGrid from '@/features/learning-management/components/progress/ProgressSummaryGrid';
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
  const courseScoped = Boolean(selectedCourseId);

  return (
    <div className="space-y-6">
      <ProgressSummaryGrid
        progressData={progressData}
        viewModel={viewModel}
        rangeDays={rangeDays}
        courseScoped={courseScoped}
        onRefresh={onRefresh}
      />

      <ProgressCoursePortfolio progressData={progressData} viewModel={viewModel} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <FlashcardStatsCard
          stats={progressData?.flashcards}
          isLoading={isFlashcardsPending && !progressData?.flashcards}
          isRefreshingWithError={isFlashcardsError}
          courseScoped={courseScoped}
          courseId={selectedCourseId || undefined}
        />
        <ProgressNextAction
          nextCourse={viewModel.nextCourse}
          courseState={viewModel.courseState}
        />
      </div>

      <ProgressDeadlines
        progressData={progressData}
        deadlines={viewModel.visibleDeadlines}
        courseScoped={courseScoped}
      />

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
