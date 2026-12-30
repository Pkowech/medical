'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { 
  Calendar,
  ChevronLeft, 
  ChevronRight, 
  Plus, 
  Clock, 
  Filter, 
  BookOpen, 
  Beaker, 
  Users, 
  GraduationCap,
  Target 
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { Button } from '@/shared/components/ui/button';
import { 
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/shared/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/components/ui/select';

import {
  getScheduleErrorMessage,
  type Event,
} from '../../study/services/scheduleService';
import { createNotification } from '@/features/community/notificationService';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { usePageHeader } from '@/core/providers/HeaderContext';

import useSchedule from '../../study/hooks/useSchedule';
import CalendarGrid from './CalendarGrid';
import { EventEditor } from './EventEditor';
import { EventCard } from './EventCard';
import { toast } from 'sonner';
import { learningGoalsService } from '../../services/learningGoalsService';

const EVENT_TYPES = {
  lecture: { label: 'Lecture', color: 'bg-blue-100 text-blue-700', icon: GraduationCap },
  lab: { label: 'Lab', color: 'bg-purple-100 text-purple-700', icon: Beaker },
  study: { label: 'Study', color: 'bg-green-100 text-green-700', icon: BookOpen },
  group: { label: 'Group', color: 'bg-orange-100 text-orange-700', icon: Users },
  exam: { label: 'Exam', color: 'bg-red-100 text-red-700 font-bold', icon: Calendar },
  goal: { label: 'Goal', color: 'bg-amber-100 text-amber-700', icon: Target },
  review: { label: 'Course review', color: 'bg-orange-100 text-orange-700', icon: BookOpen },
};

type AcademicPlanScopeType = 'unit' | 'course' | 'topic' | 'learningPath';
const ACADEMIC_PLAN_SCOPE_TYPES: AcademicPlanScopeType[] = [
  'unit',
  'course',
  'topic',
  'learningPath',
];

const isAcademicPlanScopeType = (value: string): value is AcademicPlanScopeType =>
  ACADEMIC_PLAN_SCOPE_TYPES.some(scopeType => scopeType === value);

const getAcademicPlanScope = (scopeType: AcademicPlanScopeType, id: string) => {
  switch (scopeType) {
    case 'unit':
      return { unitId: id };
    case 'course':
      return { courseId: id };
    case 'topic':
      return { topicId: id };
    case 'learningPath':
      return { learningPathId: id };
  }
};

export default function ScheduleComponent() {
  const router = useRouter();
  const { user } = useAuth();
  const { setHeader } = usePageHeader();

  useEffect(() => {
    setHeader({
      title: 'Academic Schedule',
      description: 'Manage your classes, study sessions, and exams',
    });
    return () => setHeader(null);
  }, [setHeader]);

  const {
    events,
    filteredEvents,
    isLoading,
    error: scheduleError,
    currentDate,
    setCurrentDate,
    view,
    selectedType,
    setSelectedType,
    createEvent,
    updateEvent,
    deleteEvent,
    toggleCompletion,
    hasOverlap,
    fetchEvents,
    sourceStates,
  } = useSchedule();

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null);
  const [overlapError, setOverlapError] = useState<string | null>(null);
  const [isPlanOpen, setIsPlanOpen] = useState(false);
  const [planScopeType, setPlanScopeType] = useState<AcademicPlanScopeType>('unit');
  const [planScopeId, setPlanScopeId] = useState('');
  const [planPreview, setPlanPreview] = useState<Record<string, any> | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newEvent, setNewEvent] = useState<Partial<Event>>({
    title: '',
    type: 'study',
    date: new Date(),
    endDate: new Date(new Date().getTime() + 60 * 60 * 1000),
    description: '',
    location: '',
    priority: 1,
    status: 'pending',
    category: 'academic',
    allDay: false,
  });

  const validateEventTimes = (event: Partial<Event>): boolean => {
    if (!event.date || !event.endDate) return false;
    if (isNaN(event.date.getTime()) || isNaN(event.endDate.getTime())) return false;
    return event.endDate > event.date;
  };

  const checkEventOverlap = (event: Partial<Event>, excludeId?: string): boolean => {
    if (!event.date || !event.endDate) return false;
    return hasOverlap(event.date, event.endDate, excludeId);
  };

  const handleCreateEvent = async (eventData: Partial<Event>) => {
    if (isSubmitting || !eventData.title?.trim() || !eventData.date) {
      setOverlapError('Please fill in all required fields.');
      return;
    }

    const startDate = typeof eventData.date === 'string' ? new Date(eventData.date) : eventData.date;
    const endDate = typeof eventData.endDate === 'string' ? new Date(eventData.endDate) : eventData.endDate;
    
    if (isNaN(startDate.getTime()) || isNaN(endDate?.getTime() || NaN)) {
      setOverlapError('Invalid date format.');
      return;
    }

    if (!validateEventTimes({ ...eventData, date: startDate, endDate })) {
      setOverlapError('End time must be after the start time.');
      return;
    }

    if (checkEventOverlap({ ...eventData, date: startDate, endDate })) {
      setOverlapError('This event overlaps with an existing one.');
      return;
    }

    setOverlapError(null);
    try {
      setIsSubmitting(true);
      await createEvent({ ...eventData, date: startDate, endDate } as Omit<Event, 'id'>);

      if (user?.id) {
        const dateFormatted = startDate.toLocaleString(undefined, {
          month: 'short', 
          day: '2-digit', 
          hour: '2-digit', 
          minute: '2-digit' 
        });
        try {
          await createNotification(
            user.id,
            `You've scheduled "${eventData.title}" for ${dateFormatted}.`,
            'New Event Scheduled',
            'success',
            '/study-planner/schedule',
          );
        } catch (notificationError) {
          console.error('Event created, but its notification failed:', notificationError);
          toast.warning('Event created, but its notification could not be sent.');
        }
      }

      setIsAddOpen(false);
      setNewEvent({
        title: '',
        type: 'study',
        date: new Date(),
        endDate: new Date(new Date().getTime() + 60 * 60 * 1000),
        description: '',
        location: '',
        priority: 1,
        status: 'pending',
        category: 'academic',
        allDay: false,
      });
    } catch (error) {
      console.error('Failed to create event:', error);
      setOverlapError(getScheduleErrorMessage(error, 'Failed to create event. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateEvent = async (eventData: Partial<Event>) => {
    if (!selectedEvent || isSubmitting) return;

    const merged = { ...selectedEvent, ...eventData };
    const startDate = typeof merged.date === 'string' ? new Date(merged.date) : merged.date;
    const endDate = typeof merged.endDate === 'string' ? new Date(merged.endDate) : merged.endDate;

    if (!merged.title?.trim()) {
      setOverlapError('Please enter an event title.');
      return;
    }

    if (!validateEventTimes({ ...merged, date: startDate, endDate })) {
      setOverlapError('End time must be after the start time.');
      return;
    }

    if (checkEventOverlap({ ...merged, date: startDate, endDate }, selectedEvent.id)) {
      setOverlapError('This time slot overlaps with another event.');
      return;
    }

    try {
      setOverlapError(null);
      setIsSubmitting(true);
      const updatePayload: Partial<Event> = { ...eventData };
      const recurrenceInstance = selectedEvent.recurrenceInstance;
      delete updatePayload.id;
      delete updatePayload.recurrenceInstance;

      if (recurrenceInstance) {
        Object.assign(updatePayload, {
          updateScope: 'single',
          occurrenceDate: selectedEvent.date.toISOString(),
        });
      }

      await updateEvent(recurrenceInstance?.eventId ?? selectedEvent.id, updatePayload);
      setIsDetailsOpen(false);
      setIsEditMode(false);
    } catch (error) {
      console.error('Failed to update event:', error);
      setOverlapError(getScheduleErrorMessage(error, 'Failed to update event. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteEvent = async (event: Event) => {
    try {
      if (event.recurrenceInstance) {
        await updateEvent(event.recurrenceInstance.eventId, {
          updateScope: 'single',
          occurrenceDate: event.date.toISOString(),
          status: 'cancelled',
          completed: false,
        } as Partial<Event>);
      } else {
        await deleteEvent(event.id);
      }
      setIsDetailsOpen(false);
    } catch (error) {
      console.error('Failed to delete event:', error);
      toast.error(getScheduleErrorMessage(error, 'Event could not be deleted. Please try again.'));
      return;
    }

    if (user?.id) {
      try {
        await createNotification(user.id, 'Event deleted successfully', 'Schedule Update', 'info');
      } catch (notificationError) {
        console.error('Event deleted, but its notification failed:', notificationError);
        toast.warning('Event deleted, but its notification could not be sent.');
      }
    }
  };

  const previewAcademicPlan = async () => {
    if (!planScopeId.trim()) {
      setPlanError(`Enter a ${planScopeType === 'learningPath' ? 'learning-path' : planScopeType} ID.`);
      return;
    }
    setPlanLoading(true);
    setPlanError(null);
    setPlanPreview(null);
    try {
      const preview = await learningGoalsService.previewAcademicPlan({
        ...getAcademicPlanScope(planScopeType, planScopeId.trim()),
        startDate: new Date().toISOString(),
      });
      setPlanPreview(preview);
    } catch (error) {
      setPlanError(getScheduleErrorMessage(error, 'The academic plan could not be previewed.'));
    } finally {
      setPlanLoading(false);
    }
  };

  const approveAcademicPlan = async () => {
    if (!planPreview) return;
    setPlanLoading(true);
    setPlanError(null);
    try {
      await learningGoalsService.approveAcademicPlan({
        proposalId: planPreview.proposalId,
        expiresAt: planPreview.expiresAt,
        proposalSignature: planPreview.proposalSignature,
        ...getAcademicPlanScope(planScopeType, planScopeId.trim()),
        items: planPreview.items,
      });
      await fetchEvents();
      toast.success('Academic plan approved.');
      setIsPlanOpen(false);
      setPlanPreview(null);
    } catch (error) {
      setPlanError(getScheduleErrorMessage(error, 'The academic plan could not be approved.'));
    } finally {
      setPlanLoading(false);
    }
  };

  const navigateDate = (direction: 'prev' | 'next') => {
    const newDate = new Date(currentDate);
    if (view === 'month') {
      newDate.setMonth(newDate.getMonth() + (direction === 'next' ? 1 : -1));
    } else {
      newDate.setDate(newDate.getDate() + (direction === 'next' ? 7 : -7));
    }
    setCurrentDate(newDate);
  };

  const renderUpcomingSidebar = () => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sevenDaysFromNow = new Date(startOfToday.getTime() + 7 * 24 * 60 * 60 * 1000);

    const upcoming = events
      .filter(event =>
        !event.completed &&
        event.status !== 'cancelled' &&
        event.date >= startOfToday &&
        event.date <= sevenDaysFromNow &&
        (event.allDay || event.endDate > now),
      )
      .sort((a, b) => a.date.getTime() - b.date.getTime());

    return (
      <Card className="h-full border-none shadow-none bg-transparent">
        <CardHeader className="px-0 pt-0">
          <CardTitle className="text-lg font-semibold flex items-center gap-2 text-foreground dark:text-foreground">
            <Clock className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            Upcoming
          </CardTitle>
        </CardHeader>
        <CardContent className="px-0 space-y-3">
          {upcoming.length === 0 ? (
            <div className="text-sm text-muted-foreground dark:text-muted-foreground italic p-4 text-center bg-background dark:bg-card/50 rounded-lg">
              No upcoming events this week.
            </div>
          ) : (
            upcoming.map((ev, index) => {
              const eventDate = typeof ev.date === 'string' ? new Date(ev.date) : (ev.date instanceof Date ? ev.date : new Date());
              const TypeIcon = EVENT_TYPES[ev.type as keyof typeof EVENT_TYPES]?.icon || Clock;
              const typeColor = EVENT_TYPES[ev.type as keyof typeof EVENT_TYPES]?.color;

              return (
                <div
                  key={`${ev.id}-${ev.type}-${index}`}
                  onClick={() => {
                    setSelectedEvent(ev);
                    setIsDetailsOpen(true);
                  }}
                  className={`flex gap-3 items-start p-3 bg-card dark:bg-card rounded-xl border border-border dark:border-border shadow-sm hover:shadow-md transition-all cursor-pointer ${
                    ev.completed ? 'opacity-60' : ''
                  }`}
                >
                  <div className={`p-2 rounded-lg ${typeColor?.split(' ')[0] || 'bg-muted'}`}>
                    <TypeIcon className={`w-4 h-4 ${typeColor?.split(' ')[1] || 'text-muted-foreground'}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start">
                      <h4
                        className={`text-sm font-semibold text-foreground dark:text-foreground truncate ${
                          ev.completed ? 'line-through' : ''
                        }`}
                      >
                        {ev.title || 'Untitled Event'}
                      </h4>
                      <span className="text-[10px] text-muted-foreground dark:text-muted-foreground whitespace-nowrap">
                        {eventDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground dark:text-muted-foreground mt-0.5 line-clamp-1">
                      {ev.location || 'Online'}
                    </p>
                    <div className="text-[10px] text-muted-foreground dark:text-muted-foreground mt-1">
                      {eventDate.toLocaleDateString(undefined, {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="bg-background dark:bg-background/50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
        {/* Action Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
          <Dialog open={isPlanOpen} onOpenChange={setIsPlanOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" disabled={planLoading}>
                <Target className="w-4 h-4 mr-2" />
                Preview Academic Plan
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[640px] max-h-[80vh] overflow-auto">
              <DialogHeader>
                <DialogTitle>Academic Plan</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <Select
                  value={planScopeType}
                  onValueChange={(value) => {
                    if (isAcademicPlanScopeType(value)) {
                      setPlanScopeType(value);
                      setPlanPreview(null);
                      setPlanError(null);
                    }
                  }}
                >
                  <SelectTrigger aria-label="Academic plan scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unit">Unit</SelectItem>
                    <SelectItem value="course">Course</SelectItem>
                    <SelectItem value="topic">Topic</SelectItem>
                    <SelectItem value="learningPath">Learning path</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Assessment-based review time appears in the preview; sessions are saved only after approval.
                </p>
                <input
                  className="w-full rounded-md border px-3 py-2 text-sm"
                  value={planScopeId}
                  onChange={(event) => {
                    setPlanScopeId(event.target.value);
                    setPlanPreview(null);
                    setPlanError(null);
                  }}
                  aria-label={`${planScopeType === 'learningPath' ? 'Learning path' : planScopeType} ID`}
                  placeholder={`${planScopeType === 'learningPath' ? 'Learning path' : planScopeType} ID`}
                />
                {planError && <p className="text-sm text-red-600">{planError}</p>}
                <Button onClick={previewAcademicPlan} disabled={planLoading}>
                  {planLoading ? 'Working...' : 'Preview'}
                </Button>
                {planPreview && (
                  <div className="space-y-3">
                    {Array.isArray(planPreview.phases) && (
                      <div className="space-y-2">
                        {(planPreview.phases as Array<Record<string, unknown>>).map((phase) => (
                          <div key={String(phase.type)} className="rounded-md border p-3">
                            <p className="font-medium">{String(phase.title)}</p>
                            <p className="text-xs text-muted-foreground">{String(phase.status)}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    {planPreview.workload && (
                      <p className="text-sm">
                        Scheduled {(planPreview.workload as Record<string, number>).scheduledMinutes} minutes
                        {(planPreview.workload as Record<string, boolean>).overload
                          ? ' — workload exceeds available capacity.'
                          : '.'}
                      </p>
                    )}
                    <Button onClick={approveAcademicPlan} disabled={planLoading}>
                      Approve Plan
                    </Button>
                  </div>
                )}
              </div>
            </DialogContent>
          </Dialog>
          <Dialog open={isAddOpen} onOpenChange={(open) => {
            if (!open) {
              setNewEvent({
                title: '',
                type: 'study',
                date: new Date(),
                endDate: new Date(new Date().getTime() + 60 * 60 * 1000),
                description: '',
                location: '',
                priority: 1,
                status: 'pending',
                category: 'academic',
                allDay: false,
              });
              setOverlapError(null);
            }
            setIsAddOpen(open);
          }}>
            <DialogTrigger asChild>
              <Button className="bg-blue-600 hover:bg-blue-700 shadow-lg shadow-blue-600/20 dark:shadow-blue-900/20">
                <Plus className="w-4 h-4 mr-2" />
                Add Event
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[600px] max-h-[80vh] overflow-auto">
              <DialogHeader>
                <DialogTitle>Create New Event</DialogTitle>
              </DialogHeader>
              {overlapError && (
                <div className="bg-red-50 border-l-4 border-red-500 p-3 mb-2 animate-in fade-in slide-in-from-top-1">
                  <div className="flex items-center gap-2 text-red-700 text-xs font-medium">
                    <Clock className="w-3.5 h-3.5" />
                    {overlapError}
                  </div>
                </div>
              )}
              <EventEditor
                event={newEvent}
                onUpdate={handleCreateEvent}
                onCancel={() => {
                  setIsAddOpen(false);
                  setOverlapError(null);
                }}
                isSubmitting={isSubmitting}
                showAdvanced={true}
              />
            </DialogContent>
          </Dialog>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
          {/* Main Calendar Area */}
          <div className="lg:col-span-3 space-y-4">
            {/* Controls */}
            <div className="flex items-center justify-between gap-1 rounded-lg border border-border bg-card p-2 shadow-sm dark:bg-card">
              <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-2">
                <Button className="h-8 w-8 shrink-0 p-1 sm:h-10 sm:w-10 sm:p-2" variant="ghost" size="icon" onClick={() => navigateDate('prev')}>
                  <ChevronLeft className="w-5 h-5 text-muted-foreground dark:text-muted-foreground" />
                </Button>
                <h2 className="min-w-0 flex-1 text-center text-sm font-semibold text-foreground dark:text-foreground sm:w-40 sm:flex-none sm:text-lg">
                  {currentDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                </h2>
                <Button className="h-8 w-8 shrink-0 p-1 sm:h-10 sm:w-10 sm:p-2" variant="ghost" size="icon" onClick={() => navigateDate('next')}>
                  <ChevronRight className="w-5 h-5 text-muted-foreground dark:text-muted-foreground" />
                </Button>
              </div>

              <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                <Filter className="hidden h-4 w-4 text-muted-foreground sm:block" />
                {/* Fix: removed invalid `value` prop from SelectValue — use only `placeholder` */}
                <Select value={selectedType} onValueChange={setSelectedType}>
                  <SelectTrigger className="h-8 w-[104px] text-xs sm:w-[140px] sm:text-sm">
                    <SelectValue placeholder="All Events" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Events</SelectItem>
                    {Object.entries(EVENT_TYPES).map(([key, val]) => (
                      <SelectItem key={key} value={key}>
                        {val.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {scheduleError && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
              >
                <span>
                  {sourceStates.calendar === 'partial'
                    ? 'Calendar is partially available. '
                    : scheduleError.includes('403') || scheduleError.includes('Forbidden')
                    ? 'Your schedule access is restricted. '
                    : 'Some schedule items may be missing. '}
                  {scheduleError}
                  {Object.entries(sourceStates).filter(
                    ([source, state]) => source !== 'calendar' && state === 'unavailable'
                  ).length > 0
                    ? ` Unavailable: ${Object.entries(sourceStates)
                        .filter(([source, state]) => source !== 'calendar' && state === 'unavailable')
                        .map(([source]) => source)
                        .join(', ')}.`
                    : ''}
                </span>
                <Button type="button" variant="outline" size="sm" onClick={() => void fetchEvents()}>
                  Retry
                </Button>
              </div>
            )}

            {/* Calendar Grid */}
            {isLoading ? (
              <div className="h-[500px] flex items-center justify-center bg-card dark:bg-card rounded-lg border dark:border-border">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
              </div>
            ) : (
              <CalendarGrid
                currentDate={currentDate}
                events={filteredEvents}
                onOpenAddForDay={(day) => {
                  const year = currentDate.getFullYear();
                  const month = currentDate.getMonth();
                  const selectedDate = new Date(year, month, day, 9, 0, 0);
                  setNewEvent({
                    ...newEvent,
                    date: selectedDate,
                    endDate: new Date(selectedDate.getTime() + 3600000),
                  });
                  setIsAddOpen(true);
                }}
                onSelectEvent={(ev) => {
                  setSelectedEvent(ev);
                  setIsDetailsOpen(true);
                }}
              />
            )}
          </div>

          {/* Sidebar */}
          <div className="lg:col-span-1 space-y-6">
            {/* Quick Stats */}
            <div className="grid grid-cols-2 gap-3">
              <Card className="bg-linear-to-br from-blue-500 to-blue-600 border-none text-white shadow-lg shadow-blue-500/20">
                <CardContent className="p-4 flex flex-col items-center text-center">
                  <div className="text-3xl font-bold">
                    {events.filter(e => e.type === 'study').length}
                  </div>
                  <div className="text-xs opacity-90 font-medium uppercase tracking-wider mt-1">
                    Study Sessions
                  </div>
                </CardContent>
              </Card>
              <Card className="bg-card dark:bg-card border-blue-100 dark:border-border shadow-sm">
                <CardContent className="p-4 flex flex-col items-center text-center">
                  <div className="text-3xl font-bold text-foreground dark:text-foreground">
                    {events.filter(e => e.type === 'lecture').length}
                  </div>
                  <div className="text-xs text-muted-foreground dark:text-muted-foreground font-medium uppercase tracking-wider mt-1">
                    Lectures
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Upcoming List */}
            {renderUpcomingSidebar()}
          </div>
        </div>

        {/* Event Details Dialog */}
        <Dialog
          open={isDetailsOpen}
          onOpenChange={(open) => {
            setIsDetailsOpen(open);
            if (!open) setIsEditMode(false);
          }}
        >
          <DialogContent className="sm:max-w-[600px] max-h-[80vh] overflow-auto">
            <DialogHeader>
              <DialogTitle className="text-xl font-bold">
                {isEditMode ? 'Edit Event' : selectedEvent?.title}
              </DialogTitle>
            </DialogHeader>

            {overlapError && (
              <div className="bg-red-50 border-l-4 border-red-500 p-3 animate-in fade-in slide-in-from-top-1">
                <div className="flex items-center gap-2 text-red-700 text-xs font-medium">
                  <Clock className="w-3.5 h-3.5" />
                  {overlapError}
                </div>
              </div>
            )}

            {selectedEvent?.type === 'review' ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  These are course flashcards due for spaced-repetition review.
                </p>
                {selectedEvent.description && (
                  <p className="rounded-lg bg-muted p-3 text-sm">{selectedEvent.description}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => {
                      const params = new URLSearchParams();
                      if (selectedEvent.courseId) params.set('courseId', selectedEvent.courseId);
                      if (selectedEvent.unitId) params.set('unitId', selectedEvent.unitId);
                      if (selectedEvent.topicId) params.set('topicId', selectedEvent.topicId);
                      params.set('returnTo', '/study-planner/schedule');
                      const query = params.toString();
                      router.push(`/flashcards/all${query ? `?${query}` : ''}`);
                    }}
                  >
                    Start review
                  </Button>
                  {selectedEvent.courseId && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => router.push(`/courses/${selectedEvent.courseId}`)}
                    >
                      Open course
                    </Button>
                  )}
                </div>
              </div>
            ) : isEditMode && selectedEvent ? (
              <EventEditor
                event={selectedEvent}
                onUpdate={handleUpdateEvent}
                onCancel={() => {
                  setIsEditMode(false);
                  setOverlapError(null);
                }}
                isSubmitting={isSubmitting}
                showAdvanced={true}
              />
            ) : selectedEvent ? (
              <>
                <EventCard
                  event={selectedEvent}
                  onEdit={() => setIsEditMode(true)}
                  onDelete={handleDeleteEvent}
                  onToggleCompletion={toggleCompletion}
                  showDetails={true}
                />
              </>
            ) : null}
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}