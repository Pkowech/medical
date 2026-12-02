'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { FileText } from 'lucide-react';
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
  }, [paperType, examYear]);

  const years = useMemo(
    () => [...new Set(papers.map(paper => paper.examYear))].sort((a, b) => b - a),
    [papers],
  );

  return (
    <div className="container mx-auto space-y-6 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold">Past papers</h1>
        <p className="text-muted-foreground">Verified examinations available for timed practice and revision.</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <select
          value={paperType}
          onChange={event => setPaperType(event.target.value)}
          className="min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-sm sm:w-auto"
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
          className="min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-sm sm:w-auto"
          aria-label="Filter by examination year"
        >
          <option value="">All years</option>
          {years.map(year => <option key={year} value={year}>{year}</option>)}
        </select>
      </div>

      {loading && <LoadingSpinner />}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!loading && !error && papers.length === 0 && (
        <Card><CardContent className="py-8 text-center text-muted-foreground">No published past papers match these filters.</CardContent></Card>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {papers.map(paper => (
          <Card key={paper.id}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <FileText className="h-5 w-5" />
                {paper.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="text-sm text-muted-foreground">
                {paperTypeLabels[paper.paperType]} · {paper.examYear}
                {paper.sequence ? ` · ${paper.sequence}` : ''}
              </div>
              <div className="text-sm">
                {paper.quiz.questionCount} questions
                {(paper.durationMinutes ?? paper.quiz.timeLimit) ? ` · ${paper.durationMinutes ?? paper.quiz.timeLimit} minutes` : ''}
                {paper.totalMarks ? ` · ${paper.totalMarks} marks` : ''}
              </div>
              <Link
                href={`/assessment/${encodeURIComponent(paper.quiz.id)}?title=${encodeURIComponent(paper.title)}&returnTo=${encodeURIComponent('/past-papers')}`}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
              >
                Start timed simulation
              </Link>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
