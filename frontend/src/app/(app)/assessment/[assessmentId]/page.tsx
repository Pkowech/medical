'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { QuizPanel } from '@/features/courses/components/QuizPanel';
import { DynamicPageProps, resolveRouteParams } from '@/shared/types/nextPageProps';

type AssessmentPageProps = DynamicPageProps<{ assessmentId: string }>;

export default function AssessmentDetailPage({ params }: AssessmentPageProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const title = searchParams.get('title')?.trim() || 'Assessment';
  const examPaperId = searchParams.get('paperId') || undefined;
  const requestedReturnTo = searchParams.get('returnTo');
  const returnTo =
    requestedReturnTo?.startsWith('/') && !requestedReturnTo.startsWith('//')
      ? requestedReturnTo
      : '/assessment';
  const [assessmentId, setAssessmentId] = useState('');

  useEffect(() => {
    let mounted = true;
    void resolveRouteParams(params).then(({ assessmentId: id }) => {
      if (mounted) setAssessmentId(id);
    });
    return () => {
      mounted = false;
    };
  }, [params]);

  if (!assessmentId) {
    return <div className="p-8 text-center text-muted-foreground">Loading assessment…</div>;
  }

  return (
    <main className="min-h-full bg-background p-4 dark:bg-background md:p-8">
      <div className="mx-auto max-w-5xl">
        <QuizPanel
          lessonId={assessmentId}
          lessonTitle={title}
          scope="assessment"
          examPaperId={examPaperId}
          onReturn={() => router.push(returnTo)}
        />
      </div>
    </main>
  );
}
