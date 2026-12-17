import React, { useState, useEffect, useCallback } from 'react';
import { Save, AlertTriangle, Bot, User, Share2, Pencil, Trash2, X, RotateCw } from 'lucide-react';
import { notesService } from '@/features/courses/services/notesService';
import { Button } from '@/shared/components/ui/button';

export interface NoteItem {
  id: string;
  content?: string;
  text?: string;
  type?: 'student' | 'ai_generated' | 'peer_shared';
  isStale?: boolean;
  createdAt?: string;
  timestamp?: string;
  lastUpdatedAt?: string;
  isLocalDraft?: boolean;
}

interface NotesPanelProps {
  topicId?: string;
  materialId?: string;
  lessonKey?: string;
  notes?: Record<string, NoteItem[]> | NoteItem[];
  saveNote?: (lessonKey: string, noteText: string) => void;
  removeNote?: (lessonKey: string, noteId: string) => void;
  onSaveNoteApi?: (content: string, type?: 'student' | 'ai_generated') => Promise<void>;
  onUpdateNoteApi?: (id: string, content: string) => Promise<void>;
  onDeleteNoteApi?: (id: string) => Promise<void>;
  onNoteSaved?: () => void;
}

export const NotesPanel = ({
  topicId,
  materialId,
  lessonKey = 'general',
  notes: propNotes,
  saveNote,
  removeNote,
  onSaveNoteApi,
  onUpdateNoteApi,
  onDeleteNoteApi,
  onNoteSaved,
}: NotesPanelProps) => {
  const [noteInput, setNoteInput] = useState('');
  const [noteList, setNoteList] = useState<NoteItem[]>([]);
  const [saveError, setSaveError] = useState('');
  const [loadingNotes, setLoadingNotes] = useState(Boolean(topicId));
  const [loadError, setLoadError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editInput, setEditInput] = useState('');
  const [busyNoteId, setBusyNoteId] = useState<string | null>(null);

  const loadNotes = useCallback(async () => {
    if (!topicId) return;
    setLoadingNotes(true);
    setLoadError('');
    try {
      const loaded = await notesService.list({ topicId, materialId });
      const serverNotes = loaded.map(note => ({ ...note, text: note.content, timestamp: note.createdAt }));
      const localNotes = Array.isArray(propNotes)
        ? propNotes
        : propNotes && typeof propNotes === 'object' ? propNotes[lessonKey] || [] : [];
      const drafts = localNotes
        .filter(note => !serverNotes.some(serverNote => serverNote.content === (note.content || note.text)))
        .map(note => ({ ...note, content: note.content || note.text || '', isLocalDraft: true }));
      setNoteList([...serverNotes, ...drafts]);
    } catch (error) {
      console.error('Could not load saved notes:', error);
      setLoadError('Saved notes could not be loaded.');
      const localNotes = Array.isArray(propNotes)
        ? propNotes
        : propNotes && typeof propNotes === 'object' ? propNotes[lessonKey] || [] : [];
      setNoteList(localNotes.map(note => ({ ...note, content: note.content || note.text || '', isLocalDraft: true })));
    } finally {
      setLoadingNotes(false);
    }
  }, [lessonKey, materialId, propNotes, topicId]);

  useEffect(() => {
    if (topicId) void loadNotes();
  }, [loadNotes, topicId]);

  useEffect(() => {
    if (topicId) return;
    if (Array.isArray(propNotes)) {
      setNoteList(propNotes);
    } else if (propNotes && typeof propNotes === 'object') {
      setNoteList(propNotes[lessonKey] || []);
    }
  }, [propNotes, lessonKey, topicId]);

  useEffect(() => {
    setSaveError('');
  }, [lessonKey, materialId, topicId]);

  const handleSave = async () => {
    if (!noteInput.trim()) return;

    try {
      setSaveError('');
      if (onSaveNoteApi) {
        await onSaveNoteApi(noteInput, 'student');
        setNoteInput('');
        onNoteSaved?.();
        if (topicId) await loadNotes();
      } else if (topicId) {
        const created = await notesService.create({ topicId, materialId, content: noteInput.trim(), type: 'student' });
        setNoteList(current => [{ ...created, text: created.content, timestamp: created.createdAt }, ...current]);
        setNoteInput('');
        onNoteSaved?.();
      } else if (saveNote) {
        saveNote(lessonKey, noteInput);
        setNoteInput('');
        onNoteSaved?.();
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save this note.');
    }
  };

  const saveEdit = async (note: NoteItem) => {
    if (!editingId || !editInput.trim()) return;
    setBusyNoteId(note.id);
    setSaveError('');
    try {
      if (note.isLocalDraft && topicId) {
        const created = await notesService.create({ topicId, materialId, content: editInput.trim(), type: note.type || 'student' });
        removeNote?.(lessonKey, note.id);
        setNoteList(current => current.map(item => item.id === note.id ? { ...created, text: created.content, timestamp: created.createdAt } : item));
        setEditingId(null);
        setEditInput('');
        return;
      }
      if (onUpdateNoteApi) await onUpdateNoteApi(note.id, editInput.trim());
      else await notesService.update(note.id, editInput.trim());
      setNoteList(current => current.map(item => item.id === note.id
        ? { ...item, content: editInput.trim(), text: editInput.trim(), lastUpdatedAt: new Date().toISOString(), isStale: false }
        : item));
      setEditingId(null);
      setEditInput('');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not update this note.');
    } finally {
      setBusyNoteId(null);
    }
  };

  const deleteNote = async (note: NoteItem) => {
    setBusyNoteId(note.id);
    setSaveError('');
    try {
      if (note.isLocalDraft) removeNote?.(lessonKey, note.id);
      else if (onDeleteNoteApi) await onDeleteNoteApi(note.id);
      else await notesService.remove(note.id);
      setNoteList(current => current.filter(item => item.id !== note.id));
      if (editingId === note.id) setEditingId(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not delete this note.');
    } finally {
      setBusyNoteId(null);
    }
  };

  const syncLocalNote = async (note: NoteItem) => {
    if (!topicId || !note.isLocalDraft) return;
    setBusyNoteId(note.id);
    try {
      const created = await notesService.create({ topicId, materialId, content: note.content || note.text || '', type: note.type || 'student' });
      removeNote?.(lessonKey, note.id);
      setNoteList(current => current.map(item => item.id === note.id ? { ...created, text: created.content, timestamp: created.createdAt } : item));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not sync this saved note.');
    } finally {
      setBusyNoteId(null);
    }
  };

  const getNoteIcon = (type?: string) => {
    switch (type) {
      case 'ai_generated':
        return <Bot className="w-4 h-4 text-purple-600 inline mr-1" />;
      case 'peer_shared':
        return <Share2 className="w-4 h-4 text-green-600 inline mr-1" />;
      default:
        return <User className="w-4 h-4 text-blue-600 inline mr-1" />;
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-foreground">My notes</h3>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
          {materialId ? 'Linked to Material' : topicId ? 'Linked to Topic' : 'General'}
        </span>
      </div>

      <div className="mb-4">
        <textarea
          value={noteInput}
          onChange={e => setNoteInput(e.target.value)}
          placeholder="Add active recall notes, reflections, or key points..."
          aria-label="Write a note"
          className="min-h-28 w-full resize-y rounded-lg border border-border bg-background p-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20"
        />
        <div className="flex justify-end mt-2">
          <Button
            type="button"
            onClick={handleSave}
            disabled={!noteInput.trim()}
            className="min-h-11"
            title="Save Note"
          >
            <Save className="w-4 h-4" />
            <span>Save note</span>
          </Button>
        </div>
        {saveError && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {saveError}
          </p>
        )}
      </div>

      {loadError && (
        <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{loadError}</span><Button type="button" size="sm" variant="outline" onClick={() => void loadNotes()}><RotateCw className="mr-2 h-4 w-4" />Retry</Button>
        </div>
      )}
      {loadingNotes && <p role="status" className="py-3 text-sm text-muted-foreground">Loading saved notes…</p>}
      {saveError && <p role="alert" className="mb-3 text-sm text-destructive">{saveError}</p>}

      {!loadingNotes && !loadError && noteList.length === 0 && (
        <p className="rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
          Your saved notes will appear here. Start with a key idea, question, or point to revisit.
        </p>
      )}

      {noteList.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-sm font-medium text-foreground">Saved notes ({noteList.length})</h4>
          {noteList.map(note => {
            const dateStr = note.createdAt || note.timestamp;
            const textContent = note.content || note.text || '';
            return (
              <div
                key={note.id}
                className={`rounded-lg border p-3.5 ${
                  note.isStale
                    ? 'bg-amber-50 border-amber-200'
                    : 'bg-background border-border'
                }`}
              >
                {note.isStale && (
                  <div className="flex items-center space-x-1.5 text-xs text-amber-800 font-semibold mb-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Source material updated since this note was created. Please review.</span>
                  </div>
                )}
                {editingId === note.id ? (
                  <div className="mb-3 space-y-2">
                    <textarea aria-label="Edit note" value={editInput} onChange={event => setEditInput(event.target.value)} className="min-h-24 w-full resize-y rounded-lg border border-border bg-background p-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/20" />
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => { setEditingId(null); setEditInput(''); }}><X className="mr-1.5 h-4 w-4" />Cancel</Button>
                      <Button type="button" size="sm" disabled={!editInput.trim() || busyNoteId === note.id} onClick={() => void saveEdit(note)}><Save className="mr-1.5 h-4 w-4" />Save changes</Button>
                    </div>
                  </div>
                ) : <p className="mb-3 whitespace-pre-wrap text-sm text-foreground">{textContent}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="flex items-center">
                    {getNoteIcon(note.type)}
                    <span className="capitalize">{note.type ? note.type.replace('_', ' ') : 'Student Note'}</span>
                  </span>
                  <span>{dateStr && new Date(dateStr).toLocaleString()}{note.lastUpdatedAt && note.lastUpdatedAt !== dateStr ? ` · edited ${new Date(note.lastUpdatedAt).toLocaleDateString()}` : ''}</span>
                </div>
                {editingId !== note.id && (
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    {note.isLocalDraft && topicId && <Button type="button" size="sm" disabled={busyNoteId === note.id} onClick={() => void syncLocalNote(note)}><Save className="mr-1.5 h-4 w-4" />Save to account</Button>}
                    <Button type="button" size="sm" variant="outline" disabled={busyNoteId === note.id} onClick={() => { setEditingId(note.id); setEditInput(textContent); }}><Pencil className="mr-1.5 h-4 w-4" />Edit</Button>
                    <Button type="button" size="sm" variant="ghost" disabled={busyNoteId === note.id} onClick={() => void deleteNote(note)}><Trash2 className="mr-1.5 h-4 w-4" />Delete</Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
