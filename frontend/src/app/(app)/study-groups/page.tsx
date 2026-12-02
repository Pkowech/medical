'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen,
  CalendarDays,
  Clock3,
  Compass,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  UserRoundPlus,
  X,
} from 'lucide-react';
import { Button } from '@/shared/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/components/ui/card';
import { Input } from '@/shared/components/ui/input';
import { Textarea } from '@/shared/components/ui/textarea';
import {
  studyGroupService,
  type StudyGroupRecord,
} from '@/features/learning-management/study-groups/services/studyGroupService';

const GROUP_TYPES: Array<{ value: StudyGroupRecord['type']; label: string }> = [
  { value: 'general', label: 'General study' },
  { value: 'course_specific', label: 'Course study' },
  { value: 'exam_prep', label: 'Exam preparation' },
  { value: 'research', label: 'Research' },
  { value: 'clinical_cases', label: 'Clinical cases' },
];

const getMemberCount = (group: StudyGroupRecord): number | null => {
  const count = group.metadata?.memberCount;
  if (typeof count === 'number' && Number.isFinite(count)) return count;
  return Array.isArray(group.members) ? group.members.length : null;
};

const getGroupTypeLabel = (type: StudyGroupRecord['type']): string =>
  GROUP_TYPES.find(groupType => groupType.value === type)?.label ?? 'Study group';

const formatNextMeeting = (value?: string | null): string | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
};

const getGroupError = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

export default function StudyGroupsPage() {
  const queryClient = useQueryClient();
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nextMeeting, setNextMeeting] = useState('');
  const [type, setType] = useState<StudyGroupRecord['type']>('general');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedType, setSelectedType] = useState<'all' | StudyGroupRecord['type']>('all');
  const [actionError, setActionError] = useState('');
  const createFormRef = useRef<HTMLDivElement>(null);

  const closeCreateForm = () => {
    setShowCreateForm(false);
    setName('');
    setDescription('');
    setNextMeeting('');
    setType('general');
  };

  useEffect(() => {
    if (!showCreateForm) return;
    createFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [showCreateForm]);

  const {
    data: publicGroups = [],
    isLoading: isLoadingPublicGroups,
    isError: publicGroupsError,
    refetch: refetchPublicGroups,
  } = useQuery({
    queryKey: ['study-groups', 'public'],
    queryFn: () => studyGroupService.listGroups(),
  });
  const {
    data: myGroups = [],
    isLoading: isLoadingMyGroups,
    isError: myGroupsError,
    refetch: refetchMyGroups,
  } = useQuery({
    queryKey: ['study-groups', 'mine'],
    queryFn: () => studyGroupService.listMyGroups(),
  });

  const refreshGroups = () => queryClient.invalidateQueries({ queryKey: ['study-groups'] });

  const createGroup = useMutation({
    mutationFn: () =>
      studyGroupService.createGroup({
        name: name.trim(),
        description: description.trim() || undefined,
        type,
        privacy: 'public',
        maxMembers: 50,
        nextMeeting: nextMeeting ? new Date(nextMeeting).toISOString() : undefined,
      }),
    onSuccess: async () => {
      closeCreateForm();
      setActionError('');
      await refreshGroups();
    },
    onError: error => setActionError(getGroupError(error, 'Could not create the study group.')),
  });
  const joinGroup = useMutation({
    mutationFn: (groupId: string) => studyGroupService.joinGroup(groupId),
    onSuccess: async () => {
      setActionError('');
      await refreshGroups();
    },
    onError: error => setActionError(getGroupError(error, 'Could not join this study group.')),
  });
  const leaveGroup = useMutation({
    mutationFn: (groupId: string) => studyGroupService.leaveGroup(groupId),
    onSuccess: async () => {
      setActionError('');
      await refreshGroups();
    },
    onError: error => setActionError(getGroupError(error, 'Could not leave this study group.')),
  });

  const myGroupIds = useMemo(() => new Set(myGroups.map(group => group.id)), [myGroups]);
  const availableGroups = publicGroups.filter(group => !myGroupIds.has(group.id));
  const filteredGroups = availableGroups.filter(group => {
    const matchesType = selectedType === 'all' || group.type === selectedType;
    const searchableText = [
      group.name,
      group.description ?? '',
      getGroupTypeLabel(group.type),
      ...(group.metadata?.studyTopics ?? []),
      ...(group.metadata?.tags ?? []),
    ]
      .join(' ')
      .toLocaleLowerCase();
    return matchesType && searchableText.includes(searchQuery.trim().toLocaleLowerCase());
  });
  const scheduledMeetingCount = myGroups.filter(group =>
    formatNextMeeting(group.nextMeeting)
  ).length;
  const isMutating = createGroup.isPending || joinGroup.isPending || leaveGroup.isPending;

  const submitCreateForm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return;
    setActionError('');
    createGroup.mutate();
  };

  const renderGroupCard = (group: StudyGroupRecord, membership: 'member' | 'available') => {
    const memberCount = getMemberCount(group);
    const nextMeetingLabel = formatNextMeeting(group.nextMeeting);

    return (
      <Card
        key={group.id}
        className="group relative overflow-hidden border-border/70 py-0 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-lg"
      >
        <div className="h-1 w-full bg-gradient-to-r from-primary via-sky-500 to-emerald-400" />
        <CardHeader className="gap-4 px-5 pt-5 pb-0 sm:px-6 sm:pt-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
              <Users aria-hidden="true" className="h-5 w-5" />
            </div>
            <span className="rounded-full border border-border bg-muted/40 px-3 py-1 text-xs font-medium text-muted-foreground">
              {getGroupTypeLabel(group.type)}
            </span>
          </div>
          <div className="space-y-2">
            <CardTitle className="text-lg leading-snug">{group.name}</CardTitle>
            <CardDescription className="line-clamp-2 min-h-10 leading-relaxed">
              {group.description || 'A place to learn and collaborate with other students.'}
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 px-5 pt-4 pb-5 sm:px-6 sm:pb-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Users aria-hidden="true" className="h-4 w-4 text-primary/80" />
            <span>
              {memberCount === null
                ? 'Members'
                : `${memberCount} member${memberCount === 1 ? '' : 's'}`}
            </span>
            {group.maxMembers > 0 && memberCount !== null && (
              <span className="text-muted-foreground/70">· {group.maxMembers} max</span>
            )}
          </div>
          <div className="flex min-h-[68px] items-center gap-3 rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-background text-primary shadow-sm">
              {nextMeetingLabel ? (
                <CalendarDays aria-hidden="true" className="h-4 w-4" />
              ) : (
                <Clock3 aria-hidden="true" className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                {nextMeetingLabel ? 'Next meeting' : 'Meeting'}
              </p>
              <p className="truncate text-sm font-medium text-foreground">
                {nextMeetingLabel ?? 'Not scheduled yet'}
              </p>
            </div>
          </div>
          {membership === 'member' ? (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={isMutating}
              onClick={() => leaveGroup.mutate(group.id)}
            >
              <LogOut className="mr-2 h-4 w-4" />
              Leave group
            </Button>
          ) : (
            <Button
              type="button"
              className="w-full"
              disabled={isMutating}
              onClick={() => joinGroup.mutate(group.id)}
            >
              <UserRoundPlus className="mr-2 h-4 w-4" />
              Join group
            </Button>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6 sm:py-8">
      <header className="relative isolate overflow-hidden rounded-3xl border border-primary/15 bg-gradient-to-br from-primary/10 via-background to-sky-500/10 p-6 shadow-sm sm:p-8 lg:p-10">
        <div
          aria-hidden="true"
          className="absolute -top-20 -right-14 h-64 w-64 rounded-full bg-primary/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-28 left-1/3 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl"
        />
        <div className="relative flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-background/70 px-3 py-1 text-xs font-semibold tracking-wide text-primary uppercase">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
              Study together
            </span>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
              Find your study crew.
            </h2>
            <p className="mt-3 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Meet people who share your goals, swap perspectives, and make progress together.
            </p>
            <Button
              type="button"
              size="lg"
              className="mt-6"
              onClick={() => {
                if (showCreateForm) closeCreateForm();
                else setShowCreateForm(true);
              }}
            >
              {showCreateForm ? <X className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}
              {showCreateForm ? 'Close form' : 'Create a group'}
            </Button>
          </div>
          <div className="grid w-full grid-cols-3 gap-2 sm:gap-3 lg:max-w-md">
            {[
              { label: 'My groups', value: myGroups.length, icon: Users },
              { label: 'To explore', value: availableGroups.length, icon: Compass },
              { label: 'Meetings set', value: scheduledMeetingCount, icon: CalendarDays },
            ].map(stat => {
              const Icon = stat.icon;
              return (
                <div
                  key={stat.label}
                  className="rounded-2xl border border-border/70 bg-background/75 p-3 shadow-sm backdrop-blur sm:p-4"
                >
                  <Icon aria-hidden="true" className="h-4 w-4 text-primary sm:h-5 sm:w-5" />
                  <p className="mt-3 text-2xl font-bold tabular-nums text-foreground sm:text-3xl">
                    {stat.value}
                  </p>
                  <p className="mt-1 text-[11px] leading-tight text-muted-foreground sm:text-xs">
                    {stat.label}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </header>

      {actionError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {actionError}
        </p>
      )}

      {showCreateForm && (
        <div ref={createFormRef} className="scroll-mt-6 sm:scroll-mt-8">
          <Card className="overflow-hidden border-primary/20 shadow-md">
            <CardHeader className="flex flex-row items-start justify-between gap-4 border-b border-border/70 bg-muted/20 px-5 py-5 sm:px-6">
              <div className="flex gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Users aria-hidden="true" className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-lg">Create a public study group</CardTitle>
                  <CardDescription className="mt-1">
                    Set a focus and invite others to learn with you.
                  </CardDescription>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close create group form"
                disabled={createGroup.isPending}
                onClick={closeCreateForm}
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="p-5 sm:p-6">
              <form className="grid gap-5 sm:grid-cols-2" onSubmit={submitCreateForm}>
                <label className="grid gap-1 text-sm font-medium">
                  <span>Group name</span>
                  <Input
                    value={name}
                    onChange={event => setName(event.target.value)}
                    placeholder="e.g. Cardiology exam prep"
                    maxLength={100}
                    required
                  />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  <span>Group focus</span>
                  <select
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
                    value={type}
                    onChange={event => setType(event.target.value as StudyGroupRecord['type'])}
                  >
                    {GROUP_TYPES.map(groupType => (
                      <option key={groupType.value} value={groupType.value}>
                        {groupType.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-sm font-medium sm:col-span-2">
                  <span>Description</span>
                  <Textarea
                    className="min-h-24 resize-y"
                    value={description}
                    onChange={event => setDescription(event.target.value)}
                    placeholder="What are you studying, and what would you like the group to do together?"
                    maxLength={500}
                  />
                </label>
                <label className="grid gap-1 text-sm font-medium sm:col-span-2">
                  <span>
                    Next meeting{' '}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </span>
                  <Input
                    type="datetime-local"
                    value={nextMeeting}
                    onChange={event => setNextMeeting(event.target.value)}
                  />
                  <span className="text-xs font-normal text-muted-foreground">
                    Add the first meetup now so members can see it on the calendar.
                  </span>
                </label>
                <div className="flex flex-col-reverse gap-2 border-t border-border/70 pt-4 sm:col-span-2 sm:flex-row sm:justify-end">
                  <Button type="button" variant="outline" onClick={closeCreateForm}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={!name.trim() || isMutating}>
                    {createGroup.isPending ? 'Creating…' : 'Create group'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      <section aria-labelledby="my-study-groups" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold tracking-widest text-primary uppercase">
              Your circle
            </p>
            <h2 id="my-study-groups" className="mt-1 text-2xl font-bold tracking-tight">
              My groups <span className="text-muted-foreground">({myGroups.length})</span>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">Pick up where your group left off.</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoadingMyGroups}
            onClick={() => void refetchMyGroups()}
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${isLoadingMyGroups ? 'animate-spin' : ''}`} />
            Refresh groups
          </Button>
        </div>
        {isLoadingMyGroups ? (
          <div
            role="status"
            aria-label="Loading your groups"
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          >
            {[0, 1, 2].map(item => (
              <div key={item} className="h-64 animate-pulse rounded-2xl border bg-muted/40" />
            ))}
          </div>
        ) : myGroupsError ? (
          <Card role="alert" className="border-destructive/30 bg-destructive/5 py-0 shadow-none">
            <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
              <p className="text-sm text-destructive">Your groups could not be loaded. </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refetchMyGroups()}
              >
                Try again
              </Button>
            </CardContent>
          </Card>
        ) : myGroups.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {myGroups.map(group => renderGroupCard(group, 'member'))}
          </div>
        ) : (
          <Card className="overflow-hidden border-dashed bg-muted/20 py-0 shadow-none">
            <CardContent className="flex flex-col items-center gap-3 px-6 py-10 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <BookOpen aria-hidden="true" className="h-7 w-7" />
              </div>
              <div>
                <h3 className="font-semibold">Your study circle starts here</h3>
                <p className="mt-1 max-w-md text-sm text-muted-foreground">
                  Create a group for your next course or join peers who are studying the same
                  topics.
                </p>
              </div>
              <Button type="button" variant="outline" onClick={() => setShowCreateForm(true)}>
                <Plus className="mr-2 h-4 w-4" />
                Create your first group
              </Button>
            </CardContent>
          </Card>
        )}
      </section>

      <section aria-labelledby="discover-study-groups" className="space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-semibold tracking-widest text-primary uppercase">
              Find your people
            </p>
            <h2 id="discover-study-groups" className="mt-1 text-2xl font-bold tracking-tight">
              Explore groups{' '}
              <span className="text-muted-foreground">({availableGroups.length})</span>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Search by topic or choose a study focus.
            </p>
          </div>
          <div className="relative w-full lg:max-w-sm">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              className="h-11 rounded-xl bg-background pl-9"
              aria-label="Search public study groups"
              placeholder="Search groups or topics"
              value={searchQuery}
              onChange={event => setSearchQuery(event.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter groups by focus">
          <button
            type="button"
            aria-pressed={selectedType === 'all'}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedType === 'all' ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'}`}
            onClick={() => setSelectedType('all')}
          >
            All groups
          </button>
          {GROUP_TYPES.map(groupType => (
            <button
              key={groupType.value}
              type="button"
              aria-pressed={selectedType === groupType.value}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedType === groupType.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'}`}
              onClick={() => setSelectedType(groupType.value)}
            >
              {groupType.label}
            </button>
          ))}
        </div>
        {isLoadingPublicGroups ? (
          <div
            role="status"
            aria-label="Loading public groups"
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          >
            {[0, 1, 2].map(item => (
              <div key={item} className="h-64 animate-pulse rounded-2xl border bg-muted/40" />
            ))}
          </div>
        ) : publicGroupsError ? (
          <Card role="alert" className="border-destructive/30 bg-destructive/5 py-0 shadow-none">
            <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
              <p className="text-sm text-destructive">Public groups could not be loaded.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refetchPublicGroups()}
              >
                Try again
              </Button>
            </CardContent>
          </Card>
        ) : filteredGroups.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredGroups.map(group => renderGroupCard(group, 'available'))}
          </div>
        ) : (
          <Card className="overflow-hidden border-dashed bg-muted/20 py-0 shadow-none">
            <CardContent className="flex flex-col items-center px-6 py-10 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                {searchQuery || selectedType !== 'all' ? (
                  <Search aria-hidden="true" className="h-6 w-6" />
                ) : (
                  <Compass aria-hidden="true" className="h-6 w-6" />
                )}
              </div>
              <h3 className="mt-4 font-semibold">
                {searchQuery || selectedType !== 'all'
                  ? 'No groups match those filters'
                  : 'No public groups to explore yet'}
              </h3>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                {searchQuery || selectedType !== 'all'
                  ? 'Try another search or clear the focus filter.'
                  : 'Start a group around a course, exam, or topic and invite your peers.'}
              </p>
              {searchQuery || selectedType !== 'all' ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-4"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedType('all');
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button type="button" className="mt-4" onClick={() => setShowCreateForm(true)}>
                  <Plus className="mr-2 h-4 w-4" />
                  Create a group
                </Button>
              )}
            </CardContent>
          </Card>
        )}
      </section>
    </main>
  );
}
