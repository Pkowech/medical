import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type {
  Deadline,
  ProgressData,
} from '@/shared/types/progressInterface';

export default function ProgressDeadlines({
  progressData,
  deadlines,
  courseScoped,
}: {
  progressData?: ProgressData;
  deadlines: Deadline[];
  courseScoped: boolean;
}) {
  const state = progressData?.sectionStates?.deadlines;

  return (
    <Card>
      <CardHeader><CardTitle>Upcoming deadlines</CardTitle></CardHeader>
      <CardContent>
        {state === 'unavailable' ? (
          <p className="text-sm text-muted-foreground">Deadline data is unavailable.</p>
        ) : deadlines.length > 0 ? (
          <>
            {state === 'partial' && (
              <p className="mb-3 text-sm text-amber-700 dark:text-amber-300" role="status">
                Some deadline records could not be displayed; this list may be incomplete.
              </p>
            )}
            <ul className="space-y-2">
              {[...deadlines]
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
        ) : state === 'partial' ? (
          <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
            Some deadline records could not be displayed; no valid records remain to show.
          </p>
        ) : state === 'empty' ? (
          <p className="text-sm text-muted-foreground">No upcoming deadlines.</p>
        ) : courseScoped ? (
          <p className="text-sm text-muted-foreground">No upcoming deadlines are associated with this course.</p>
        ) : (
          <p className="text-sm text-muted-foreground">Deadline data is unavailable.</p>
        )}
      </CardContent>
    </Card>
  );
}
