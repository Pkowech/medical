import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import type { FlashcardStats } from '@/shared/types/progressInterface';

const metric = (value: number | null, suffix = '') =>
  value === null ? 'Unavailable' : `${value}${suffix}`;

export default function FlashcardStatsCard({
  stats,
  isLoading,
  isRefreshingWithError,
  courseScoped,
  courseId,
}: {
  stats?: FlashcardStats;
  isLoading: boolean;
  isRefreshingWithError: boolean;
  courseScoped: boolean;
  courseId?: string;
}) {
  const flashcardsParams = new URLSearchParams();
  if (courseId) flashcardsParams.set('courseId', courseId);
  flashcardsParams.set('returnTo', '/progress');

  return (
    <Card>
      <CardHeader>
        <CardTitle>Flashcard review</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {courseScoped
            ? 'Counts for the selected course.'
            : 'Counts across all courses.'}
        </p>
        {isRefreshingWithError && stats && (
          <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
            Refresh failed. Showing the most recently fetched flashcard statistics.
          </p>
        )}
        {isLoading ? (
          <p className="text-sm text-muted-foreground" role="status">Loading flashcard statistics…</p>
        ) : !stats || stats.status === 'unavailable' ? (
          <p className="text-sm text-muted-foreground" role="status">
            Flashcard statistics are unavailable.
          </p>
        ) : stats.status === 'empty' ? (
          <p className="text-sm text-muted-foreground">No flashcards are recorded in this scope.</p>
        ) : (
          <>
            {stats.status === 'partial' && (
              <p className="text-sm text-amber-700 dark:text-amber-300" role="status">
                Some flashcard statistics are unavailable or inconsistent.
              </p>
            )}
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Total cards</dt><dd className="font-semibold">{metric(stats.totalCards)}</dd></div>
              <div><dt className="text-muted-foreground">Due today</dt><dd className="font-semibold">{metric(stats.due)}</dd></div>
              <div><dt className="text-muted-foreground">Mastered by review rule</dt><dd className="font-semibold">{metric(stats.mastered)}</dd></div>
              <div><dt className="text-muted-foreground">Outside mastery rule</dt><dd className="font-semibold">{metric(stats.notMastered)}</dd></div>
              <div><dt className="text-muted-foreground">Average ease factor</dt><dd className="font-semibold">{metric(stats.avgEaseFactor)}</dd></div>
              <div><dt className="text-muted-foreground">Average interval</dt><dd className="font-semibold">{metric(stats.averageInterval, ' days')}</dd></div>
            </dl>
            {typeof stats.due === 'number' && stats.due > 0 && (
              <Link
                href={`/flashcards?${flashcardsParams.toString()}`}
                className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Review {stats.due} due card{stats.due === 1 ? '' : 's'}
              </Link>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
