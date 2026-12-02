'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useSession } from 'next-auth/react';
import scheduleService, {
  Event,
  type ScheduleResultSourceStates,
} from '../services/scheduleService';

export default function useSchedule(initialDate: Date = new Date()) {
  const { data: session, status } = useSession();
  const [events, setEvents] = useState<Event[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sourceStates, setSourceStates] = useState<ScheduleResultSourceStates>({});
  const [currentDate, setCurrentDate] = useState<Date>(initialDate);
  const [view, setView] = useState<'month' | 'week'>('month');
  const [selectedType, setSelectedType] = useState<string>('all');
  const latestRequestRef = useRef(0);

  // Bug fix #3: Use date string to prevent infinite loops
  const dateKey = useMemo(
    () => `${currentDate.getFullYear()}-${currentDate.getMonth()}-${currentDate.getDate()}-${view}`,
    [currentDate, view]
  );

  const fetchEvents = useCallback(
    async (date = currentDate) => {
      const requestId = ++latestRequestRef.current;
      try {
        setIsLoading(true);
        setError(null);
        let startDate: Date;
        let endDate: Date;
        if (view === 'week') {
          startDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
          startDate.setDate(startDate.getDate() - startDate.getDay());
          startDate.setHours(0, 0, 0, 0);
          endDate = new Date(startDate);
          endDate.setDate(endDate.getDate() + 7);
          endDate.setMilliseconds(-1);
        } else {
          startDate = new Date(date.getFullYear(), date.getMonth(), 1);
          endDate = new Date(date.getFullYear(), date.getMonth() + 1, 1);
          endDate.setMilliseconds(-1);
        }
        const result = await scheduleService.getSessions(session?.user?.id, startDate, endDate);
        if (requestId !== latestRequestRef.current) return;

        const processed = result.events
          .map(e => ({
            ...e,
            date: e.date instanceof Date ? e.date : new Date(e.date),
            endDate: e.endDate instanceof Date ? e.endDate : new Date(e.endDate),
          }))
          .filter(e => !isNaN(e.date.getTime()));

        setEvents(processed);
        setSourceStates(result.sourceStates);
        if (result.errors.length > 0) setError(result.errors.join(' '));
        else setError(null);
      } catch (err) {
        if (requestId !== latestRequestRef.current) return;
        console.error('useSchedule: fetchEvents failed', err);
        setError(err instanceof Error ? err.message : 'Schedule events could not be loaded.');
        setSourceStates({
          scheduleEvents: 'unavailable',
          studySessions: 'unavailable',
          goals: 'unavailable',
          studyGroups: 'unavailable',
          deadlines: 'unavailable',
          reviews: 'unavailable',
        });
      } finally {
        if (requestId === latestRequestRef.current) {
          setIsLoading(false);
        }
      }
    },
    [currentDate, session?.user?.id, view]
  );

  // Bug fix #3: Use dateKey instead of currentDate object
  // Guard: only fetch when session is authenticated
  useEffect(() => {
    if (status === 'loading') return;

    if (status !== 'authenticated') {
      setError('Sign in to load your schedule.');
      setIsLoading(false);
      return;
    }

    void fetchEvents();
  }, [dateKey, view, fetchEvents, status]);

  const createEvent = useCallback(
    async (payload: Omit<Event, 'id'>) => {
      const created = await scheduleService.createEvent(payload);
      // Refresh list
      await fetchEvents();
      return created;
    },
    [fetchEvents]
  );

  const updateEvent = useCallback(
    async (id: string, patch: Partial<Omit<Event, 'id'>>) => {
      const updated = await scheduleService.updateEvent(id, patch);
      await fetchEvents();
      return updated;
    },
    [fetchEvents]
  );

  const deleteEvent = useCallback(
    async (id: string) => {
      await scheduleService.deleteEvent(id);
      await fetchEvents();
    },
    [fetchEvents]
  );

  const toggleCompletion = useCallback(
    async (event: Event) => {
      const completed = !event.completed;
      const updatePayload: Partial<Omit<Event, 'id'>> = {
        completed,
        status: completed ? 'completed' : 'pending',
      };
      await scheduleService.updateEvent(
        event.recurrenceInstance?.eventId ?? event.id,
        updatePayload
      );
      await fetchEvents();
    },
    [fetchEvents]
  );

  const hasOverlap = useCallback(
    (start: Date, end: Date, excludeId?: string) => {
      if (!start || !end || isNaN(start.getTime()) || isNaN(end.getTime())) return false;
      return events.some(e => {
        if (excludeId && e.id === excludeId) return false;
        if (e.completed || e.status === 'completed' || e.status === 'cancelled') return false;
        if (isNaN(e.date.getTime()) || isNaN(e.endDate.getTime()) || e.endDate <= e.date) {
          return false;
        }
        return start < e.endDate && e.date < end;
      });
    },
    [events]
  );

  const filteredEvents =
    selectedType === 'all' ? events : events.filter(e => e.type === selectedType);

  return {
    events,
    filteredEvents,
    isLoading,
    error,
    currentDate,
    setCurrentDate,
    view,
    setView,
    selectedType,
    setSelectedType,
    fetchEvents,
    sourceStates,
    createEvent,
    updateEvent,
    deleteEvent,
    toggleCompletion,
    hasOverlap,
  } as const;
}
