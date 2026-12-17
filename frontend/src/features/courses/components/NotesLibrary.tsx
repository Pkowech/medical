'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, FileText, Pencil, RotateCw, Search, Trash2, X } from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import { Card, CardContent } from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { notesService, type NoteRecord } from '@/features/courses/services/notesService';

export function NotesLibrary() {
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setNotes(await notesService.list());
    } catch (cause) {
      console.error('Could not load notes library:', cause);
      setError('Your notes could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadNotes(); }, [loadNotes]);

  const visibleNotes = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return notes;
    return notes.filter(note => [note.content, note.topic?.name, note.topic?.unit?.name, note.topic?.unit?.course?.name, note.material?.title]
      .some(value => value?.toLowerCase().includes(query)));
  }, [notes, search]);

  const saveEdit = async (note: NoteRecord) => {
    if (!editContent.trim()) return;
    setBusyId(note.id);
    try {
      const updated = await notesService.update(note.id, editContent.trim());
      setNotes(current => current.map(item => item.id === note.id ? { ...item, ...updated } : item));
      setEditingId(null);
      setEditContent('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this note.');
    } finally {
      setBusyId(null);
    }
  };

  const deleteNote = async (note: NoteRecord) => {
    setBusyId(note.id);
    try {
      await notesService.remove(note.id);
      setNotes(current => current.filter(item => item.id !== note.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete this note.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="mx-auto w-full max-w-screen-2xl space-y-5 px-3 py-4 sm:px-5 sm:py-6 lg:px-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Your revision library</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">My notes</h1>
          <p className="mt-1 text-sm text-muted-foreground">Notes stay linked to their topic and source material.</p>
        </div>
        <div className="flex gap-2">
          <div className="rounded-lg border border-border bg-card px-4 py-2 text-center">
            <p className="text-lg font-semibold tabular-nums text-foreground">{loading ? '—' : notes.length}</p>
            <p className="text-xs text-muted-foreground">Saved notes</p>
          </div>
        </div>
      </header>

      <label className="relative block max-w-2xl">
        <span className="sr-only">Search your notes</span>
        <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search notes, topics, courses, or materials" className="min-h-11 pl-9" />
      </label>

      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><span>{error}</span><Button type="button" variant="outline" onClick={() => void loadNotes()}><RotateCw className="mr-2 h-4 w-4" />Retry</Button></div>}
      {loading && <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading your notes…</p>}
      {!loading && !error && visibleNotes.length === 0 && (
        <Card className="border-dashed"><CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <FileText aria-hidden="true" className="h-9 w-9 text-muted-foreground" />
          <div><h2 className="font-semibold text-foreground">{notes.length ? 'No notes match your search' : 'Your notes will appear here'}</h2><p className="mt-1 text-sm text-muted-foreground">Open a topic, write a note, and save it to build your revision library.</p></div>
          {notes.length ? <Button type="button" variant="outline" onClick={() => setSearch('')}>Clear search</Button> : <Button asChild><Link href="/courses"><BookOpen aria-hidden="true" className="mr-2 h-4 w-4" />Browse courses</Link></Button>}
        </CardContent></Card>
      )}
      {!loading && visibleNotes.length > 0 && <section aria-label="Saved notes" className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-3">
        {visibleNotes.map(note => {
          const course = note.topic?.unit?.course;
          const topicUrl = course && note.topic?.unit
            ? `/courses/${encodeURIComponent(course.id)}/units/${encodeURIComponent(note.topic.unit.id)}/topics/${encodeURIComponent(note.topic.id)}`
            : undefined;
          return <Card key={note.id} className="min-w-0">
            <CardContent className="space-y-3 p-4 sm:p-5">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-primary">{note.topic?.unit?.course?.name ?? 'Learning topic'}{note.topic?.unit?.name ? ` · ${note.topic.unit.name}` : ''}</p>
                  <h2 className="mt-1 break-words font-semibold text-foreground">{note.topic?.name ?? 'Topic note'}</h2>
                  {note.material?.title && <p className="mt-1 text-xs text-muted-foreground">Source: {note.material.title}</p>}
                </div>
                {note.isStale && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Review source</span>}
              </div>
              {editingId === note.id ? <div className="space-y-2">
                <textarea aria-label="Edit note" value={editContent} onChange={event => setEditContent(event.target.value)} className="min-h-32 w-full resize-y rounded-lg border border-border bg-background p-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/20" />
                <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setEditingId(null)}><X className="mr-1.5 h-4 w-4" />Cancel</Button><Button type="button" disabled={!editContent.trim() || busyId === note.id} onClick={() => void saveEdit(note)}><Pencil className="mr-1.5 h-4 w-4" />Save</Button></div>
              </div> : <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">{note.content}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <span className="text-xs text-muted-foreground">Updated {new Date(note.lastUpdatedAt).toLocaleDateString()}</span>
                <div className="flex flex-wrap gap-2">
                  {topicUrl && <Button asChild type="button" size="sm" variant="outline"><Link href={topicUrl}><BookOpen className="mr-1.5 h-4 w-4" />Open topic</Link></Button>}
                  {editingId !== note.id && <><Button type="button" size="sm" variant="outline" disabled={busyId === note.id} onClick={() => { setEditingId(note.id); setEditContent(note.content); }}><Pencil className="mr-1.5 h-4 w-4" />Edit</Button><Button type="button" size="sm" variant="ghost" disabled={busyId === note.id} onClick={() => void deleteNote(note)}><Trash2 className="mr-1.5 h-4 w-4" />Delete</Button></>}
                </div>
              </div>
            </CardContent>
          </Card>;
        })}
      </section>}
    </main>
  );
}
