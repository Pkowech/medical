import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type {
  MasteryTopic,
  ProgressSectionState,
} from '@/shared/types/progressInterface';

export default function MasteryTopicsSection({
  topics,
  state,
  isLoading,
  isRefreshError,
  courseScoped,
}: {
  topics: MasteryTopic[];
  state?: ProgressSectionState;
  isLoading: boolean;
  isRefreshError: boolean;
  courseScoped: boolean;
}) {
  if (isLoading) {
    return <Card><CardContent className="p-4 text-sm text-muted-foreground" role="status">Loading mastery estimates…</CardContent></Card>;
  }
  if (state === 'unavailable') {
    return (
      <Card>
        <CardHeader><CardTitle>Mastery analytics unavailable</CardTitle></CardHeader>
        <CardContent><p className="text-sm text-muted-foreground">The knowledge estimate service could not be reached or returned invalid data.</p></CardContent>
      </Card>
    );
  }
  if (state === 'empty') {
    return (
      <Card>
        <CardContent className="space-y-3 py-8 text-center text-sm text-muted-foreground">
          {isRefreshError && (
            <p className="text-amber-700 dark:text-amber-300" role="status">
              The latest mastery refresh failed. Showing the most recently fetched state.
            </p>
          )}
          <p>
            {courseScoped
              ? 'No topic mastery states are associated with the selected course.'
              : 'No Rust-owned BKT knowledge states are recorded for this learner.'}
          </p>
        </CardContent>
      </Card>
    );
  }
  if (state === 'partial' && topics.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Some mastery records are invalid or incomplete; no reliable estimates are available for this view.
        </CardContent>
      </Card>
    );
  }
  if (topics.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          {courseScoped
            ? 'No topic mastery states are associated with the selected course.'
            : 'Mastery state is not available.'}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader><CardTitle>Topic mastery estimates</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {isRefreshError && (
          <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
            The latest mastery refresh failed. Showing previously fetched estimates.
          </p>
        )}
        {state === 'partial' && (
          <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
            Some invalid BKT records were omitted; the estimates shown are partial.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Estimates come from Rust-owned BKT state. Evidence counts are observations, not a calibrated confidence score; no validated sufficiency threshold or prerequisite graph is available in this view.
        </p>
        {topics.map(topic => (
          <div key={topic.topicId} className="rounded-lg border p-3">
            <p className="font-semibold">{topic.topicName}</p>
            <p className="text-sm text-muted-foreground">
              {[topic.courseName, topic.unitName].filter(Boolean).join(' / ') || 'Course context unavailable'}
            </p>
            <p className="mt-1 text-sm">
              {topic.evidenceSufficiency === 'no_evidence'
                ? 'No qualifying BKT observations are recorded.'
                : `BKT estimated probability: ${(topic.pKnown * 100).toFixed(0)}%`}
            </p>
            <p className="text-xs text-muted-foreground">
              {topic.evidenceSufficiency === 'not_calibrated'
                ? `Evidence: ${topic.evidenceCount} observations; sufficiency is not calibrated.`
                : 'Evidence: 0 observations.'}
              {topic.lastStateUpdatedAt
                ? ` · Last state update: ${new Date(topic.lastStateUpdatedAt).toLocaleDateString()}`
                : ''}
              {topic.freshness === 'stale'
                ? ' · Stale: last update is older than 30 days; not current.'
                : topic.freshness === 'current'
                  ? ' · Updated within the last 30 days.'
                  : ''}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              This is a probabilistic BKT estimate, not a direct examination score.
            </p>
            {topic.courseId && topic.unitId && (
              <Link
                href={`/courses/${encodeURIComponent(topic.courseId)}/units/${encodeURIComponent(topic.unitId)}/topics/${encodeURIComponent(topic.topicId)}`}
                className="mt-2 inline-flex min-h-8 items-center text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open topic
              </Link>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
