'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Clock3, FileText, Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { LoadingSpinner } from '@/shared/components/ui/loading-spinner';
import { quizService, type ExaminationPaper } from '@/features/assessment/services/quiz';

const paperTypeLabels: Record<ExaminationPaper['paperType'], string> = {
  cat: 'CAT',
  end_of_semester: 'End of semester',
  end_of_year: 'End of year',
  board: 'Professional board',
  mock: 'Mock examination',
};

export default function PastPapersPage() {
  const [papers, setPapers] = useState<ExaminationPaper[]>([]);
  const [paperType, setPaperType] = useState('');
  const [examYear, setExamYear] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    quizService.listExamPapers({
      paperType: paperType || undefined,
      examYear: examYear ? Number(examYear) : undefined,
    }).then((items) => {
      if (active) setPapers(items);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Past papers could not be loaded.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [paperType, examYear, retryCount]);

  const years = useMemo(() => [...new Set(papers.map(paper => paper.examYear))].sort((a, b) => b - a), [papers]);
  const visiblePapers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return papers;
    return papers.filter(paper => `${paper.title} ${paper.sequence ?? ''} ${paperTypeLabels[paper.paperType]} ${paper.examYear}`.toLowerCase().includes(query));
  }, [papers, search]);

  return (
    <main className="mx-auto w-full max-w-screen-2xl min-w-0 space-y-5 px-3 py-4 sm:space-y-6 sm:px-5 sm:py-6 lg:px-8">
      <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-primary/15 bg-gradient-to-br from-primary/10 via-card to-card p-4 sm:flex-row sm:items-end sm:justify-between sm:p-6">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Practice under exam conditions</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Past papers</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground sm:text-base">Choose a published paper to attempt it with its time limit, then review answers, explanations, and any available source references.</p>
        </div>
        {!loading && !error && (
          <div className="flex shrink-0 gap-2">
            <div className="rounded-xl border border-border bg-background/80 px-4 py-2 text-center">
              <p className="text-xl font-bold tabular-nums text-foreground">{papers.length}</p>
              <p className="text-xs text-muted-foreground">Papers</p>
            </div>
            <div className="rounded-xl border border-border bg-background/80 px-4 py-2 text-center">
              <p className="text-xl font-bold tabular-nums text-foreground">{years.length}</p>
              <p className="text-xs text-muted-foreground">Years</p>
            </div>
          </div>
        )}
      </section>

      <section aria-label="Filter past papers" className="grid min-w-0 gap-3 rounded-2xl border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[minmax(14rem,1fr)_minmax(12rem,auto)_minmax(10rem,auto)] sm:p-4">
        <label className="relative min-w-0">
          <span className="sr-only">Search papers</span>
          <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search title, type, year…" className="min-h-11 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
        </label>
        <select
          value={paperType}
          onChange={event => setPaperType(event.target.value)}
          className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
          aria-label="Filter by paper type"
        >
          <option value="">All paper types</option>
          <option value="cat">CAT</option>
          <option value="end_of_semester">End of semester</option>
          <option value="end_of_year">End of year</option>
          <option value="board">Professional board</option>
          <option value="mock">Mock</option>
        </select>
        <select
          value={examYear}
          onChange={event => setExamYear(event.target.value)}
          className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
          aria-label="Filter by examination year"
        >
          <option value="">All years</option>
          {years.map(year => <option key={year} value={year}>{year}</option>)}
        </select>
      </section>

      {loading && <div className="flex min-h-48 items-center justify-center rounded-2xl border border-border bg-card"><LoadingSpinner /></div>}
      {error && <Card role="alert" className="border-destructive/30"><CardContent className="flex flex-col items-center gap-3 py-8 text-center"><p className="text-sm text-destructive">{error}</p><button type="button" onClick={() => setRetryCount(value => value + 1)} className="min-h-11 rounded-lg border border-border px-4 text-sm font-medium text-foreground hover:bg-muted">Try again</button></CardContent></Card>}
      {!loading && !error && visiblePapers.length === 0 && (
        <Card className="rounded-2xl border-dashed">
          <CardContent className="flex flex-col items-center gap-3 px-5 py-10 text-center sm:py-14">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-muted text-muted-foreground"><FileText aria-hidden="true" className="h-6 w-6" /></span>
            <div>
              <h2 className="font-semibold text-foreground">{papers.length ? 'No papers match these filters' : 'No published past papers yet'}</h2>
              <p className="mt-1 max-w-xl text-sm text-muted-foreground">{papers.length ? 'Try another search or clear the selected filters.' : 'Published papers will appear here when they are added to the question bank. You can revise with course assessments in the meantime.'}</p>
            </div>
            {papers.length ? (
              <button type="button" onClick={() => { setSearch(''); setPaperType(''); setExamYear(''); }} className="min-h-11 rounded-lg border border-border px-4 text-sm font-medium text-foreground hover:bg-muted">Clear filters</button>
            ) : (
              <Link href="/assessment" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"><BookOpen aria-hidden="true" className="h-4 w-4" />Browse course assessments</Link>
            )}
          </CardContent>
        </Card>
      )}

      {!loading && !error && visiblePapers.length > 0 && (
        <section aria-label={`${visiblePapers.length} past papers`} className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4">
          {visiblePapers.map(paper => {
            const duration = paper.durationMinutes ?? paper.quiz.timeLimit;
            const canStart = paper.quiz.isPublished && paper.quiz.questionCount > 0;
            return (
              <Card key={paper.id} className="flex min-w-0 flex-col rounded-2xl border-border shadow-sm transition-shadow hover:shadow-md">
                <CardHeader className="space-y-3 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><FileText aria-hidden="true" className="h-5 w-5" /></span>
                    <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">{paperTypeLabels[paper.paperType]}</span>
                  </div>
                  <CardTitle className="break-words text-lg leading-snug">{paper.title}</CardTitle>
                  <p className="text-sm text-muted-foreground">{paper.examYear}{paper.semester ? ` · Semester ${paper.semester}` : ''}{paper.sequence ? ` · ${paper.sequence}` : ''}</p>
                </CardHeader>
                <CardContent className="mt-auto space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-muted/60 p-3"><p className="text-lg font-semibold tabular-nums text-foreground">{paper.quiz.questionCount}</p><p className="text-xs text-muted-foreground">Questions</p></div>
                    <div className="rounded-lg bg-muted/60 p-3"><p className="flex items-center gap-1 text-lg font-semibold tabular-nums text-foreground"><Clock3 aria-hidden="true" className="h-4 w-4 text-muted-foreground" />{duration ? `${duration}m` : '—'}</p><p className="text-xs text-muted-foreground">Time limit</p></div>
                  </div>
                  {paper.totalMarks && <p className="text-xs text-muted-foreground">Total marks: {paper.totalMarks}</p>}
                  {canStart ? (
                    <Link href={`/assessment/${encodeURIComponent(paper.quiz.id)}?title=${encodeURIComponent(paper.title)}&paperId=${encodeURIComponent(paper.id)}&returnTo=${encodeURIComponent('/past-papers')}`} className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90">Start timed simulation</Link>
                  ) : (
                    <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">This paper has no published questions yet.</p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </section>
      )}
    </main>
  );
}
