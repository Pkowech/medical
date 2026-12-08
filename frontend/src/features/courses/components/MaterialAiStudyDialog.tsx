'use client';

import { useState } from 'react';
import { apiService } from '@/features/auth/services/apiClient';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';

type StudyMode = 'search' | 'ask' | 'quiz';
type SearchResult = { page: number; excerpt: string; score: number };
type StudyQuestion = {
  question: string;
  options: string[];
  correctOption: number;
  explanation: string;
  sourcePages: number[];
};

export default function MaterialAiStudyDialog({
  open,
  onOpenChange,
  materialId,
  title,
  pdfBytes,
  localFile,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  materialId: string;
  title: string;
  pdfBytes: Uint8Array | null;
  localFile?: File | null;
}) {
  const [mode, setMode] = useState<StudyMode>('search');
  const [indexed, setIndexed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [answer, setAnswer] = useState<{ answer: string; citations: SearchResult[] } | null>(null);
  const [questions, setQuestions] = useState<StudyQuestion[]>([]);
  const [selections, setSelections] = useState<Record<number, number>>({});
  const [error, setError] = useState('');

  const ensureIndexed = async () => {
    if (indexed) return;
    const bytes = localFile
      ? new Uint8Array(await localFile.arrayBuffer())
      : pdfBytes;
    if (!bytes) throw new Error('The PDF file is not available for text extraction.');
    const { pdfjs } = await import('react-pdf');
    const document = await pdfjs.getDocument({ data: bytes }).promise;
    if (document.numPages > 500) throw new Error('This PDF is over the 500 page indexing limit.');
    const pages: string[] = [];
    let totalCharacters = 0;
    try {
      for (let number = 1; number <= document.numPages; number += 1) {
        const page = await document.getPage(number);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ');
        pages.push(text);
        totalCharacters += text.length;
        if (totalCharacters > 250_000) throw new Error('This PDF contains too much text to index at once.');
      }
    } finally {
      await document.destroy();
    }
    await apiService.post(`/materials/${materialId}/study/index`, { pages });
    setIndexed(true);
  };

  const run = async () => {
    setBusy(true);
    setError('');
    setAnswer(null);
    setSearchResults([]);
    setQuestions([]);
    setSelections({});
    try {
      await ensureIndexed();
      if (mode === 'search') {
        if (!prompt.trim()) throw new Error('Enter a phrase to search for.');
        const response = await apiService.get<{ results: SearchResult[] }>(
          `/materials/${materialId}/study/search`, { params: { q: prompt.trim() } },
        );
        setSearchResults(response.data.results);
      } else if (mode === 'ask') {
        if (!prompt.trim()) throw new Error('Enter a question about this material.');
        const response = await apiService.post<{ answer: string; citations: SearchResult[] }>(
          `/materials/${materialId}/study/ask`, { question: prompt.trim() },
        );
        setAnswer(response.data);
      } else {
        const response = await apiService.post<{ questions: StudyQuestion[] }>(
          `/materials/${materialId}/study/quiz`, { count: 5 },
        );
        setQuestions(response.data.questions);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The study request failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Study with this PDF</DialogTitle>
          <DialogDescription>Search pages, ask questions with page citations, or generate a practice quiz from “{title}”.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="PDF study tools">
          {(['search', 'ask', 'quiz'] as const).map((item) => (
            <Button key={item} type="button" variant={mode === item ? 'default' : 'outline'} onClick={() => setMode(item)}>
              {item === 'ask' ? 'Ask with citations' : item === 'quiz' ? 'Practice quiz' : 'Search notes'}
            </Button>
          ))}
        </div>
        {mode !== 'quiz' && (
          <form onSubmit={(event) => { event.preventDefault(); void run(); }} className="flex gap-2">
            <input
              className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              maxLength={1000}
              placeholder={mode === 'search' ? 'Search for a term or topic' : 'Ask a question about the PDF'}
              aria-label={mode === 'search' ? 'Search PDF notes' : 'Question about PDF'}
            />
            <Button type="submit" disabled={busy}>{busy ? 'Working…' : mode === 'search' ? 'Search' : 'Ask'}</Button>
          </form>
        )}
        {mode === 'quiz' && <Button type="button" onClick={() => void run()} disabled={busy}>{busy ? 'Creating quiz…' : 'Generate 5 questions'}</Button>}
        {busy && <p className="text-sm text-muted-foreground">The first request extracts and indexes selectable PDF text.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {searchResults.map((result, index) => (
          <article key={`${result.page}-${index}`} className="rounded-md border p-3 text-sm">
            <h3 className="mb-1 font-semibold">Page {result.page}</h3><p>{result.excerpt}</p>
          </article>
        ))}
        {answer && <section className="space-y-3 text-sm"><p className="whitespace-pre-wrap">{answer.answer}</p><div className="space-y-2">{answer.citations.map((citation) => <blockquote key={citation.page} className="border-l-2 pl-3 text-muted-foreground">Page {citation.page}: {citation.excerpt}</blockquote>)}</div></section>}
        {questions.map((item, index) => (
          <article key={`${index}-${item.sourcePages.join('-')}`} className="space-y-2 rounded-md border p-3 text-sm">
            <h3 className="font-semibold">{index + 1}. {item.question}</h3>
            <div className="space-y-1">{item.options.map((option, optionIndex) => (
              <button key={optionIndex} type="button" onClick={() => setSelections((current) => ({ ...current, [index]: optionIndex }))}
                className={`block w-full rounded border px-3 py-2 text-left ${selections[index] === optionIndex ? 'border-primary bg-primary/5' : ''}`}>
                {String.fromCharCode(65 + optionIndex)}. {option}
              </button>
            ))}</div>
            {selections[index] !== undefined && <p className="text-muted-foreground">{selections[index] === item.correctOption ? 'Correct. ' : 'Review this one. '}{item.explanation} (Page {item.sourcePages.join(', ')})</p>}
          </article>
        ))}
      </DialogContent>
    </Dialog>
  );
}
