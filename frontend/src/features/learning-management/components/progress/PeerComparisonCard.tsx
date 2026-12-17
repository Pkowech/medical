import { Award, Users } from 'lucide-react';
import type { PeerComparison } from '@/shared/types/progressInterface';

function score(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)}%` : '—';
}

export default function PeerComparisonCard({ comparison }: { comparison?: PeerComparison }) {
  const metrics = comparison
    ? [
        { label: 'Your average', value: comparison.yourAverage, color: 'bg-emerald-500' },
        { label: 'Cohort average', value: comparison.cohortAverage, color: 'bg-sky-500' },
        { label: 'Top performer', value: comparison.topPerformer, color: 'bg-violet-500' },
      ]
    : [];
  const maxScore = Math.max(
    100,
    ...metrics.filter(metric => Number.isFinite(metric.value)).map(metric => metric.value),
  );
  const hasPeerGroup =
    comparison !== undefined &&
    Number.isFinite(comparison.totalStudents) &&
    comparison.totalStudents > 0;

  return (
    <section id="peer-comparison" aria-labelledby="peer-comparison-title" className="overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
        <div>
          <div className="flex items-center gap-2">
            <Users aria-hidden="true" className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <h2 id="peer-comparison-title" className="font-semibold text-foreground">Peer comparison</h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {comparison?.cohortLabel || comparison?.cohortTier || 'Your learning cohort'} · assessment average
          </p>
        </div>
        {hasPeerGroup && (
          <div className="inline-flex items-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            <Award aria-hidden="true" className="h-4 w-4" />
            Rank {comparison.rank} of {comparison.totalStudents}
          </div>
        )}
      </div>

      {hasPeerGroup ? (
        <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center sm:p-5">
          <div className="space-y-4">
            {metrics.map(metric => {
              const available = Number.isFinite(metric.value);
              const width = available ? Math.min(100, Math.max(0, (metric.value / maxScore) * 100)) : 0;
              return (
                <div key={metric.label}>
                  <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                    <span className="text-muted-foreground">{metric.label}</span>
                    <span className="font-semibold tabular-nums text-foreground">{score(metric.value)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${metric.label}: ${score(metric.value)}`}>
                    <div className={`h-full rounded-full ${metric.color}`} style={{ width: `${width}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="rounded-xl bg-muted/60 p-4 text-center">
            <p className="text-xs font-medium text-muted-foreground">Percentile</p>
            <p className="mt-1 text-3xl font-bold tracking-tight text-foreground">
              {typeof comparison.percentile === 'number' && Number.isFinite(comparison.percentile)
                ? `${Math.round(comparison.percentile)}th`
                : '—'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">among {comparison.totalStudents} learners</p>
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Cohort results are aggregated. Individual learner scores aren’t shown.
          </p>
        </div>
      ) : (
        <p className="px-4 py-5 text-sm text-muted-foreground sm:px-5">
          Peer comparison will appear when cohort assessment data is available.
        </p>
      )}
    </section>
  );
}
