import { BarChart } from '@/shared/components/charts/BarChart';
import { LineChart } from '@/shared/components/charts/LineChart';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type {
  PerformanceTrend,
  ProgressSectionState,
  WeeklyProgress,
} from '@/shared/types/progressInterface';

export default function ProgressInsights({
  assessmentTrends,
  assessmentState,
  weeklyProgress,
  weeklyState,
  rangeDays,
  courseScoped,
}: {
  assessmentTrends: PerformanceTrend[];
  assessmentState?: ProgressSectionState;
  weeklyProgress: WeeklyProgress[];
  weeklyState?: ProgressSectionState;
  rangeDays: 30 | 90 | 365;
  courseScoped: boolean;
}) {
  const completedAttempts = assessmentTrends.filter(
    trend => (trend.scoreCount ?? 0) > 0,
  );
  const assessmentSampleCount = completedAttempts.reduce(
    (total, trend) => total + (trend.scoreCount ?? 0),
    0,
  );
  const assessmentChartData = {
    labels: completedAttempts.map(trend => trend.month),
    datasets: [{
      label: 'Average assessment score (%)',
      data: completedAttempts.map(trend => trend.score),
      borderColor: 'rgb(99, 102, 241)',
      backgroundColor: 'rgba(99, 102, 241, 0.5)',
    }],
  };
  const studyTimeChartData = {
    labels: weeklyProgress.map(day => day.day),
    datasets: [{
      label: 'Study hours',
      data: weeklyProgress.map(day => day.hours),
      backgroundColor: 'rgba(71, 85, 105, 0.7)',
    }],
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>Assessment trend</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Completed quiz attempts from persisted assessment records, grouped by UTC calendar month over the last {rangeDays} days
            {courseScoped ? ' for the selected course' : ''}. Each retry counts as one attempt; {assessmentSampleCount} completed attempts across the months shown.
          </p>
          {assessmentState === 'partial' && (
            <p className="mb-3 text-sm text-amber-700 dark:text-amber-300" role="status">
              Some assessment trend rows were malformed and omitted.
            </p>
          )}
          {completedAttempts.length > 0 ? (
            <>
              <LineChart
                data={assessmentChartData}
                title="Completed assessment attempt average by month"
                yAxisLabel="Score (%)"
                height={260}
              />
              <ul className="mt-3 space-y-1 text-xs text-muted-foreground" aria-label="Assessment samples by month">
                {completedAttempts.map(trend => (
                  <li key={trend.month}>
                    {trend.month}: {trend.score.toFixed(1)}% from {trend.scoreCount} completed attempt{trend.scoreCount === 1 ? '' : 's'}
                  </li>
                ))}
              </ul>
            </>
          ) : assessmentState === 'unavailable' ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Assessment trend data is unavailable.</p>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">No completed assessment attempts are available in this window.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Study time — last 7 days</CardTitle></CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">
            Valid completed study sessions grouped by UTC end date. Paused time is excluded; sessions crossing midnight are assigned to their end date, not split.
          </p>
          {weeklyState === 'partial' && (
            <p className="mb-3 text-sm text-amber-700 dark:text-amber-300" role="status">
              The study-time summary is partial.
            </p>
          )}
          {weeklyState === 'unavailable' ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Study-time data is unavailable.</p>
          ) : weeklyState === 'empty' ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No valid completed study sessions in the last 7 days.</p>
          ) : weeklyProgress.length > 0 ? (
            <>
              <BarChart
                data={studyTimeChartData}
                title="Recorded study hours by UTC day"
                yAxisLabel="Study time (hours)"
                height={260}
              />
              <ul className="mt-3 space-y-1 text-xs text-muted-foreground" aria-label="Study hours by UTC day">
                {weeklyProgress.map(day => (
                  <li key={day.date ?? day.day}>{day.day}: {day.hours.toFixed(1)} hours</li>
                ))}
              </ul>
            </>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">Study-time data is unavailable.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
