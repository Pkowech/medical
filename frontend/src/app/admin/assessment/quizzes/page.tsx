'use client';

import { useState } from 'react';
import { BulkQuestionImport } from '@/features/assessment/components/BulkQuestionImport';
import { QuizBuilderForm } from '@/features/assessment/components/QuizBuilderForm';
import { QuestionBankBrowser } from '@/features/assessment/components/QuestionBankBrowser';

export default function QuizAuthoringPage() {
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <QuizBuilderForm onSaved={() => setRefreshKey(value => value + 1)} />
      <details className="rounded-xl border border-border bg-card p-5">
        <summary className="cursor-pointer font-semibold">
          Import a quiz from a JSON file
          <span className="mt-1 block text-sm font-normal text-muted-foreground">
            Use this option if you already have quiz content prepared in the supported format.
          </span>
        </summary>
        <div className="mt-4">
          <BulkQuestionImport onImported={() => setRefreshKey(value => value + 1)} />
        </div>
      </details>
      <QuestionBankBrowser refreshKey={refreshKey} />
    </main>
  );
}
