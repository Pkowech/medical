import { Card, CardContent } from '@/shared/components/ui/card';
import type {
  ProgressActivity,
  ProgressSectionState,
} from '@/shared/types/progressInterface';
import ActivitiesList from './ActivitiesList';

export default function ProgressActivitySection({
  activities,
  state,
  isRefreshError,
  courseScoped,
}: {
  activities: ProgressActivity[];
  state?: ProgressSectionState;
  isRefreshError: boolean;
  courseScoped: boolean;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Recent canonical activity only (up to 20 records). Pagination is not supported, and synchronization status is not stored in these activity records.
      </p>
      {isRefreshError && (
        <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
          The latest dashboard refresh failed. Showing previously fetched activity.
        </p>
      )}
      {state === 'unavailable' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">Activity history is unavailable.</CardContent></Card>
      ) : state === 'empty' ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">No recent activity is recorded.</CardContent></Card>
      ) : state === 'partial' && activities.length === 0 ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">The recent activity response was incomplete or malformed; no reliable records remain to show.</CardContent></Card>
      ) : courseScoped && activities.length === 0 ? (
        <Card><CardContent className="p-4 text-sm text-muted-foreground">No recent activity is associated with this course.</CardContent></Card>
      ) : (
        <>
          {state === 'partial' && (
            <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
              Some recent activity may be missing or unattributed; results are limited to a recent window.
            </p>
          )}
          <ActivitiesList activities={activities} />
        </>
      )}
    </div>
  );
}
