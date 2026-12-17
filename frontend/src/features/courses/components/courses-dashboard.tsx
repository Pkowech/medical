'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  BookOpen,
  Star,
  CheckCircle,
  Search,
  type LucideIcon,
  Layers,
  ChevronRight,
  MoreVertical,
  LogOut,
  FolderOpen,
  Clock3,
  Users,
  X,
  SlidersHorizontal,
} from 'lucide-react';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type QueryFunctionContext,
  type InfiniteData,
} from '@tanstack/react-query';
import { usePageHeader } from '@/core/providers/HeaderContext';
import { courseService } from '@/features/courses/services/courseService';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { getInstructorDisplayName } from '@/lib/utils';
import {
  CourseFilter,
  Course,
} from '@/shared/types/courseInterface';
import { Progress } from '@/shared/components/ui/progress';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';

interface CoursesPageData {
  courses: Course[];
  stats: { total?: number };
  page: number;
  limit: number;
}

const displayString = (value: unknown, fallback = '') =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;

export const CoursesDashboard = () => {
  const { setHeader } = usePageHeader();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'enrolled' | 'discover' | 'recommended'>(
    user?.id ? 'enrolled' : 'discover',
  );
  const [filters, setFilters] = useState<CourseFilter>({
    searchTerm: '',
    difficulty: '',
    category: '',
    status: user?.id ? 'enrolled' : 'all',
  });
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [courseToUnenroll, setCourseToUnenroll] = useState<Course | null>(null);
  const [isUnenrolling, setIsUnenrolling] = useState(false);
  const [isCategoryFilterOpen, setIsCategoryFilterOpen] = useState(false);
  const router = useRouter();
  const setCourseTab = (tab: 'enrolled' | 'discover' | 'recommended') => {
    setActiveTab(tab);
    const hashByTab = {
      enrolled: '#course-progress',
      discover: '#courses-discover',
      recommended: '#courses-recommended',
    } as const;
    const hash = hashByTab[tab];
    if (window.location.hash !== hash) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}${hash}`,
      );
      window.dispatchEvent(new Event('hashchange'));
    }
  };

  useEffect(() => {
    if (user?.id) {
      setActiveTab(current => current === 'discover' ? current : 'enrolled');
      setFilters(current => ({
        ...current,
        status: current.status === 'all' ? 'enrolled' : current.status,
      }));
    }
  }, [user?.id]);

  const {
    data: progressDashboard,
  } = useQuery({
    queryKey: ['course-progress-dashboard', user?.id],
    queryFn: () => courseService.getProgressDashboard(user!.id),
    enabled: Boolean(user?.id),
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    meta: { persist: Boolean(user?.id) },
  });
  const {
    data: courseCategories = [],
    isLoading: categoriesLoading,
    isError: categoriesError,
    refetch: refetchCategories,
  } = useQuery({
    queryKey: ['course-categories'],
    queryFn: () => courseService.getCategories(),
    enabled: activeTab === 'discover',
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    meta: { persist: true },
  });
  const courseProgressById = new Map(
    (progressDashboard?.courses ?? []).map(item => [item.courseId, item]),
  );
  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setDebouncedSearchTerm(filters.searchTerm.trim());
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const searchTerm = filters.searchTerm.trim();
      setDebouncedSearchTerm(searchTerm);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [filters.searchTerm]);

  // Set page header
  useEffect(() => {
    setHeader({
      title: 'Courses',
      description: 'Manage your learning and discover new medical paths',
      icon: '📚',
    });

    return () => {
      setHeader(null);
    };
  }, []);

  // Sync tab with filters.status
  useEffect(() => {
    setFilters(prev => ({
      ...prev,
      status: activeTab === 'discover' ? 'all' : activeTab,
    }));
  }, [activeTab]);

  useEffect(() => {
    const syncTabFromHash = () => {
      const tabByHash: Record<string, 'enrolled' | 'discover' | 'recommended'> = {
        '#course-progress': 'enrolled',
        '#courses-discover': 'discover',
        '#courses-recommended': 'recommended',
      };
      const tab = tabByHash[window.location.hash];
      if (tab && (tab !== 'enrolled' || user?.id)) setActiveTab(tab);
    };

    syncTabFromHash();
    window.addEventListener('hashchange', syncTabFromHash);
    return () => window.removeEventListener('hashchange', syncTabFromHash);
  }, [user?.id]);

  // Fetch all courses with filters
  const pageSize = 12;
  const {
    data: infiniteData,
    isLoading: coursesLoading,
    isError: coursesError,
    error: coursesErrorDetails,
    refetch: refetchCourses,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery<CoursesPageData, Error, InfiniteData<CoursesPageData>>({
    queryKey: [
      'courses',
      filters.difficulty,
      filters.category,
      filters.status,
      filters.status === 'enrolled' ? '' : debouncedSearchTerm,
    ],
    initialPageParam: 1,
    queryFn: async ({ pageParam }: QueryFunctionContext): Promise<CoursesPageData> => {
      const pageNum = typeof pageParam === 'number' ? pageParam : 1;
      
      if (filters.status === 'recommended' && !debouncedSearchTerm) {
        const recommended = await courseService.getRecommendedCourses(pageSize);
        return { 
          courses: recommended, 
          stats: { total: recommended.length }, 
          page: 1, 
          limit: pageSize 
        };
      }

      let endpoint = '/courses';

      if (filters.status === 'enrolled') {
        endpoint = '/courses/my-courses';
      } else {
        endpoint = '/courses';
      }

      let raw: unknown;
      if (endpoint === '/courses') {
        raw = await courseService.getCourses({
          page: pageNum,
          limit: pageSize,
          search: debouncedSearchTerm || undefined,
          difficulty: (filters.difficulty as "beginner" | "intermediate" | "advanced" | "expert") || undefined,
          categoryId: filters.category,
        });
      } else {
        raw = await courseService.getEnrolledCourses({
          status: 'active',
          page: pageNum,
          limit: pageSize,
        });
      }

      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const rawObj = raw as Record<string, unknown>;
        const items = Array.isArray(rawObj.items) ? (rawObj.items as unknown[]) : [];
        const courses = items.map(item => {
          if (item && typeof item === 'object') {
            const itemObj = item as Record<string, unknown>;
            if (itemObj.course && typeof itemObj.course === 'object') {
              return {
                ...(itemObj.course as Course),
                isEnrolled: true,
                progressPercentage:
                  typeof itemObj.progressPercentage === 'number' &&
                  Number.isFinite(itemObj.progressPercentage)
                    ? itemObj.progressPercentage
                    : null,
                lastAccessed: typeof itemObj.lastAccessed === 'string'
                  ? itemObj.lastAccessed
                  : (itemObj.course as Course).lastAccessed,
              };
            }
          }
          return item as Course;
        });
        return {
          courses,
          stats: { total: typeof rawObj.total === 'number' ? rawObj.total : 0 },
          page: typeof rawObj.page === 'number' ? rawObj.page : 1,
          limit: typeof rawObj.pageSize === 'number' ? rawObj.pageSize : pageSize,
        };
      } else if (Array.isArray(raw)) {
        const unitItems = raw as Array<Record<string, unknown>>;
        const courses: Course[] = unitItems.map(unit => ({
          id: displayString(unit.courseId),
          name: displayString(unit.courseTitle),
          title: displayString(unit.unitTitle),
          description: `Part of ${displayString(unit.courseTitle)}`,
          categoryId: '',
          status: 'published',
          price: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          estimatedHours: Math.round((Number(unit.totalTopics ?? 0)) * 0.5), // Estimate if not available
          enrollmentCount: 0,
          rating: 0,
          difficulty: 'intermediate',
          isEnrolled: true,
          progressPercentage: Number(unit.progressPercentage ?? 0),
          unitId: unit.unitId as string | undefined,
          nextTopicId: unit.nextTopicId as string | undefined,
        }));
        return { courses, stats: { total: unitItems.length }, page: 1, limit: unitItems.length };
      }

      return { courses: [], stats: {}, page: pageNum, limit: pageSize };
    },
    staleTime: 5 * 60 * 1000,
    getNextPageParam: (lastPage: CoursesPageData) => {
      const stats = lastPage.stats as Record<string, unknown> | undefined;
      const total = stats && typeof stats.total === 'number' ? stats.total : 0;
      const loaded = lastPage.page * lastPage.limit;
      return loaded < total ? lastPage.page + 1 : undefined;
    },
    meta: { persist: Boolean(user?.id) },
  });

  const loadedCourses = infiniteData?.pages.flatMap(page => page.courses) ?? [];
  const totalCourseCount = infiniteData?.pages[0]?.stats.total ?? loadedCourses.length;
  const normalizedSearch = debouncedSearchTerm.toLocaleLowerCase();
  const visibleCourses = activeTab === 'enrolled' && normalizedSearch
    ? loadedCourses.filter(course =>
        [course.title, course.name, course.code, course.description, course.category?.name]
          .some(value => value?.toLocaleLowerCase().includes(normalizedSearch)),
      )
    : loadedCourses;
  const suggestedCoursesQuery = useQuery({
    queryKey: ['course-suggestions', user?.id],
    queryFn: () => courseService.getCourses({ page: 1, limit: 3 }),
    enabled: Boolean(user?.id) && activeTab === 'enrolled' && !coursesLoading &&
      !coursesError && !debouncedSearchTerm && loadedCourses.length === 0,
    staleTime: 5 * 60 * 1000,
  });
  const suggestedCourses = suggestedCoursesQuery.data?.items.slice(0, 3) ?? [];

  const requestCourseUnenrollment = (course: Course) => {
    setCourseToUnenroll(course);
  };

  const unenrollFromCourse = async () => {
    if (!courseToUnenroll) return;
    const course = courseToUnenroll;
    const courseName = course.title || course.name;

    setIsUnenrolling(true);
    try {
      await courseService.unenrollFromCourse(course.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['courses'] }),
        queryClient.invalidateQueries({ queryKey: ['active-units'] }),
        queryClient.invalidateQueries({ queryKey: ['course-progress-dashboard'] }),
      ]);
      toast.success(`You are unenrolled from ${courseName}. Your progress was kept.`);
      setCourseToUnenroll(null);
    } catch (error) {
      console.error('Failed to unenroll from course:', error);
      toast.error('Could not unenroll from this course.');
    } finally {
      setIsUnenrolling(false);
    }
  };

  return (
    <div className="min-w-0 bg-background px-3 pb-5 pt-3 sm:px-0 sm:py-3 md:py-4">
      <div id="course-progress" className="mx-auto flex w-full max-w-screen-2xl flex-col gap-4 sm:gap-5">
        <section className="relative isolate overflow-hidden rounded-[1.75rem] bg-blue-700 px-5 py-5 text-white shadow-sm sm:hidden" aria-labelledby="courses-mobile-title">
          <BookOpen aria-hidden="true" className="absolute -right-2 -top-2 h-28 w-28 rotate-12 text-white/15" />
          <div className="relative max-w-[85%]">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-100">Your learning library</p>
            <h1 id="courses-mobile-title" className="mt-2 text-2xl font-semibold leading-tight">
              {activeTab === 'enrolled' ? 'Keep learning' : activeTab === 'recommended' ? 'Picked for you' : 'Find your next class'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-blue-100">
              {activeTab === 'enrolled' ? 'Pick up where you left off and keep your progress moving.' : activeTab === 'recommended' ? 'Explore classes matched to your interests and learning history.' : 'Explore classes and find a new topic to learn.'}
            </p>
          </div>
        </section>
        {/* Search & Tabs Header */}
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-3 dark:border-border dark:bg-card sm:flex-row sm:items-center sm:p-4">
          <div className="flex min-w-0 flex-col gap-2">
            <div
              className="hidden w-full items-center gap-1 rounded-full bg-muted p-1 dark:bg-card lg:grid lg:w-fit"
              style={{ gridTemplateColumns: `repeat(${user ? 3 : 1}, minmax(0, 1fr))` }}
            >
              {user && <TabButton
                active={activeTab === 'enrolled'} 
                onClick={() => {
                  setCourseTab('enrolled');
                  setFilters(prev => ({ ...prev, searchTerm: '' }));
                  setDebouncedSearchTerm('');
                }}
                label="Mine"
                accessibleLabel="My Classes"
                icon={BookOpen}
              />}
              <TabButton 
                id="courses-discover"
                active={activeTab === 'discover'} 
                onClick={() => { setCourseTab('discover'); }}
                label="Discover"
                icon={Search}
              />
              {user && <TabButton
                id="courses-recommended"
                active={activeTab === 'recommended'} 
                onClick={() => {
                  setCourseTab('recommended');
                  setFilters(prev => ({ ...prev, searchTerm: '' }));
                  setDebouncedSearchTerm('');
                }}
                label="For You"
                icon={Star}
              />}
            </div>
            {activeTab === 'recommended' && (
              <p className="text-xs text-muted-foreground dark:text-muted-foreground ml-2 animate-in fade-in slide-in-from-left-2">
                Based on subjects from your classes, learner ratings, and course popularity.
              </p>
            )}
          </div>

          <div className="flex w-full items-center gap-2 sm:max-w-xl">
            <form onSubmit={handleSearch} className="relative min-w-0 flex-1">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search classes"
                value={filters.searchTerm}
                onChange={e => setFilters(current => ({ ...current, searchTerm: e.target.value }))}
                aria-label="Search classes"
                className="h-11 w-full rounded-full border border-border bg-card py-2.5 pl-10 pr-10 text-sm text-foreground outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 dark:border-border dark:bg-background dark:text-foreground dark:focus:ring-blue-950"
              />
              {filters.searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setFilters(current => ({ ...current, searchTerm: '' }));
                    setDebouncedSearchTerm('');
                  }}
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <X aria-hidden="true" className="h-4 w-4" />
                </button>
              )}
            </form>
            {activeTab === 'discover' && (
              <button
                type="button"
                onClick={() => setIsCategoryFilterOpen(true)}
                aria-label={`Filter by category${filters.category ? `: ${courseCategories.find(category => category.id === filters.category)?.name ?? 'selected'}` : ''}`}
                aria-haspopup="dialog"
                className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-background"
              >
                <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
                {filters.category && (
                  <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-blue-600" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Content Grid */}
        {coursesError ? (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
            <p>
              Could not load courses: {coursesErrorDetails instanceof Error ? coursesErrorDetails.message : 'Please try again later.'}
            </p>
            <button
              type="button"
              onClick={() => void refetchCourses()}
              className="mt-3 rounded-md border border-rose-300 px-3 py-2 font-semibold hover:bg-rose-100 dark:border-rose-800 dark:hover:bg-rose-950"
            >
              Retry
            </button>
          </div>
        ) : coursesLoading ? (
          <div
            className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4"
            role="status"
            aria-label="Loading courses"
          >
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="overflow-hidden rounded-xl border border-border bg-card p-3">
                <div className="h-24 animate-pulse rounded-lg bg-muted" />
                <div className="mt-4 space-y-3">
                  <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
                  <div className="h-4 w-4/5 animate-pulse rounded bg-muted" />
                  <div className="h-4 w-full animate-pulse rounded bg-muted" />
                  <div className="h-10 animate-pulse rounded-lg bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-foreground dark:text-foreground">
                {activeTab === 'enrolled' ? 'Enrolled classes' : activeTab === 'recommended' ? 'Recommended classes' : 'Explore classes'}
              </h2>
              <span className="shrink-0 text-sm font-medium text-muted-foreground dark:text-muted-foreground" aria-live="polite">
                {activeTab === 'enrolled' && debouncedSearchTerm ? visibleCourses.length : totalCourseCount} {activeTab === 'enrolled' ? 'enrolled' : 'classes'}
              </span>
            </div>
            {!user && (
              <p className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100">
                Browse the course catalog without an account. Sign in to enroll, access lessons, and track your progress.
              </p>
            )}
            {visibleCourses.length > 0 ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] sm:gap-4">
                {visibleCourses.map(course => (
                  <CourseCard 
                    key={course.id}
                    course={courseProgressById.has(course.id)
                      ? {
                          ...course,
                          progressPercentage:
                            courseProgressById.get(course.id)?.progressPercentage ?? null,
                        }
                      : course}
                    onUnenrollCourse={requestCourseUnenrollment}
                    router={router}
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-border bg-card px-5 py-10 dark:bg-card">
                <div className="mb-4 rounded-full bg-blue-50 p-4 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
                  {activeTab === 'enrolled'
                    ? <BookOpen aria-hidden="true" className="h-9 w-9" />
                    : <Search aria-hidden="true" className="h-9 w-9" />}
                </div>
                <h3 className="text-center text-xl font-bold text-foreground dark:text-foreground">
                  {activeTab === 'enrolled'
                    ? debouncedSearchTerm
                      ? 'No enrolled classes match your search'
                      : "You haven't enrolled in any courses yet."
                    : filters.searchTerm || filters.category
                      ? 'No classes match your filters'
                      : 'No classes available yet'}
                </h3>
                <p className="text-muted-foreground max-w-xs text-center mt-2">
                  {activeTab === 'enrolled' 
                    ? debouncedSearchTerm
                      ? hasNextPage
                        ? 'Load more enrolled classes to search the rest of your list, or search the course catalog.'
                        : 'Try a different search or explore the full course catalog.'
                      : 'Explore the catalog to find a class that fits your goals.'
                    : filters.searchTerm || filters.category
                      ? 'Try another search or clear your filters to see more classes.'
                      : 'Check back soon for new classes in the catalog.'}
                </p>
                {activeTab === 'enrolled' && !debouncedSearchTerm && (
                  <button 
                    type="button"
                    onClick={() => {
                      setFilters(current => ({ ...current, searchTerm: '', category: '' }));
                      setDebouncedSearchTerm('');
                      setActiveTab('discover');
                    }}
                    className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-blue-700 px-5 font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                  >
                    Explore Catalog
                    <ChevronRight aria-hidden="true" className="h-4 w-4" />
                  </button>
                )}
                {activeTab === 'enrolled' && debouncedSearchTerm && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('discover')}
                    className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-blue-700 px-5 font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                  >
                    Search the catalog
                    <ChevronRight aria-hidden="true" className="h-4 w-4" />
                  </button>
                )}
                {activeTab === 'discover' && (filters.searchTerm || filters.category) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilters(current => ({ ...current, searchTerm: '', category: '' }));
                      setDebouncedSearchTerm('');
                    }}
                    className="mt-4 text-sm font-semibold text-blue-700 underline-offset-4 hover:underline dark:text-blue-300"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}

            {activeTab === 'enrolled' && loadedCourses.length === 0 && !debouncedSearchTerm && (
              <section aria-labelledby="suggested-courses-title" className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3 id="suggested-courses-title" className="text-base font-semibold text-foreground">
                    Suggested classes
                  </h3>
                  {suggestedCourses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('discover')}
                      className="text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300"
                    >
                      View all
                    </button>
                  )}
                </div>
                {suggestedCoursesQuery.isLoading ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading suggested classes">
                    {Array.from({ length: 3 }, (_, index) => (
                      <div key={index} className="h-48 animate-pulse rounded-xl border border-border bg-card" />
                    ))}
                  </div>
                ) : suggestedCoursesQuery.isError ? (
                  <p role="alert" className="text-sm text-destructive">
                    Suggested classes could not be loaded.{' '}
                    <button type="button" className="font-semibold underline" onClick={() => void suggestedCoursesQuery.refetch()}>
                      Retry
                    </button>
                  </p>
                ) : suggestedCourses.length > 0 ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {suggestedCourses.map(course => (
                      <CourseCard
                        key={course.id}
                        course={course}
                        onUnenrollCourse={requestCourseUnenrollment}
                        router={router}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">New classes will appear here as they become available.</p>
                )}
              </section>
            )}

            {hasNextPage && (
              <div className="flex justify-center pt-8">
                <button
                  type="button"
                  onClick={() => void fetchNextPage()}
                  disabled={isFetchingNextPage}
                  className="px-8 py-3 bg-card dark:bg-card border border-border dark:border-border rounded-2xl font-bold text-muted-foreground dark:text-muted-foreground hover:bg-background dark:hover:bg-secondary transition-all shadow-sm"
                >
                  {isFetchingNextPage ? 'Loading…' : 'Show More Courses'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <Dialog
        open={Boolean(courseToUnenroll)}
        onOpenChange={open => {
          if (!open && !isUnenrolling) setCourseToUnenroll(null);
        }}
      >
        <DialogContent className="max-w-md rounded-2xl border-border bg-card p-6 dark:border-border dark:bg-card">
          <DialogHeader className="text-left">
            <DialogTitle className="text-lg text-foreground dark:text-foreground">Unenroll from this class?</DialogTitle>
            <DialogDescription className="pt-2 leading-relaxed text-muted-foreground dark:text-muted-foreground">
              You’ll be unenrolled from <span className="font-semibold text-foreground dark:text-foreground">{courseToUnenroll?.title || courseToUnenroll?.name}</span>.
              Your course progress will be kept, and you can enroll again later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2 gap-2 sm:space-x-0">
            <button
              type="button"
              onClick={() => setCourseToUnenroll(null)}
              disabled={isUnenrolling}
              className="inline-flex h-10 items-center justify-center rounded-lg border border-border px-4 text-sm font-semibold text-muted-foreground transition hover:bg-background disabled:opacity-50 dark:border-border dark:text-muted-foreground dark:hover:bg-card"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void unenrollFromCourse()}
              disabled={isUnenrolling}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <LogOut className="h-4 w-4" />
              {isUnenrolling ? 'Unenrolling…' : 'Unenroll'}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={isCategoryFilterOpen} onOpenChange={setIsCategoryFilterOpen}>
        <DialogContent className="bottom-0 left-0 top-auto w-full max-w-none translate-x-0 translate-y-0 rounded-t-2xl border-border bg-card p-5 dark:border-border dark:bg-card sm:bottom-auto sm:left-[50%] sm:top-[50%] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="text-foreground">Filter by category</DialogTitle>
            <DialogDescription>Choose a category to narrow the catalog.</DialogDescription>
          </DialogHeader>
          {categoriesError ? (
            <p role="alert" className="text-sm text-destructive">
              Categories could not be loaded.{' '}
              <button type="button" className="font-semibold underline" onClick={() => void refetchCategories()}>
                Retry
              </button>
            </p>
          ) : categoriesLoading ? (
            <p role="status" className="text-sm text-muted-foreground">Loading categories…</p>
          ) : (
            <div className="grid max-h-[55vh] gap-2 overflow-y-auto">
              {[{ id: '', name: 'All categories' }, ...courseCategories].map(category => (
                <button
                  key={category.id || 'all'}
                  type="button"
                  aria-pressed={filters.category === category.id}
                  onClick={() => {
                    setFilters(current => ({ ...current, category: category.id }));
                    setIsCategoryFilterOpen(false);
                  }}
                  className={`min-h-11 rounded-xl border px-4 text-left text-sm font-medium transition-colors ${
                    filters.category === category.id
                      ? 'border-blue-600 bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-200'
                      : 'border-border text-foreground hover:bg-muted'
                  }`}
                >
                  {category.name}
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

interface TabButtonProps {
  id?: string;
  active: boolean;
  onClick: () => void;
  label: string;
  accessibleLabel?: string;
  icon: LucideIcon;
}

const TabButton = ({ id, active, onClick, label, accessibleLabel, icon: Icon }: TabButtonProps) => (
  <button
    id={id}
    type="button"
    onClick={onClick}
    aria-pressed={active}
    aria-label={accessibleLabel ?? label}
    className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 py-2 text-xs font-medium transition-colors sm:gap-2 sm:px-4 sm:text-sm ${
      active
        ? 'bg-card text-blue-700 shadow-sm dark:bg-secondary dark:text-blue-300'
        : 'text-muted-foreground hover:bg-card/70 hover:text-foreground dark:text-muted-foreground dark:hover:bg-secondary/70 dark:hover:text-foreground'
    }`}
  >
    <Icon aria-hidden="true" className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600 dark:text-blue-300' : 'text-muted-foreground'}`} />
    <span className="truncate">{label}</span>
  </button>
);

interface CourseCardProps {
  course: Course;
  onUnenrollCourse: (course: Course) => void;
  router: ReturnType<typeof useRouter>;
}

const CourseCard = ({
  course,
  onUnenrollCourse,
  router,
}: CourseCardProps) => {
  const isEnrolled = Boolean(course.isEnrolled);
  const progress =
    typeof course.progressPercentage === 'number' &&
    Number.isFinite(course.progressPercentage)
      ? Math.min(100, Math.max(0, course.progressPercentage))
      : null;
  const owner = getInstructorDisplayName(course.instructor ?? course.createdBy);
  const courseName = course.title || course.name;
  const topicCount = course.units?.reduce((count, unit) => count + (unit.topics?.length ?? 0), 0);
  const lastAccessedDate = course.lastAccessed ? new Date(course.lastAccessed) : null;
  const lastAccessedLabel = lastAccessedDate && !Number.isNaN(lastAccessedDate.getTime())
    ? lastAccessedDate.toLocaleDateString()
    : null;
  const bannerPalettes = [
    'from-sky-700 via-blue-700 to-indigo-800',
    'from-teal-700 via-cyan-700 to-blue-800',
    'from-violet-700 via-indigo-700 to-blue-800',
    'from-emerald-700 via-teal-700 to-cyan-800',
  ];
  const paletteIndex = Array.from(course.id).reduce((sum, character) => sum + character.charCodeAt(0), 0) % bannerPalettes.length;

  const openCourse = () => router.push(`/courses/${encodeURIComponent(course.id)}`);

  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm transition-shadow hover:shadow-md dark:border-border dark:bg-card sm:rounded-xl">
      <div className={`relative flex h-24 flex-col justify-between overflow-hidden bg-linear-to-br ${bannerPalettes[paletteIndex]} px-3 py-2.5 text-white sm:px-4 sm:py-3`}>
        <BookOpen className="absolute -bottom-6 -right-3 h-24 w-24 rotate-[-12deg] text-white/10" aria-hidden="true" />
        <div className="relative flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            <span className="max-w-[45%] truncate rounded-md bg-slate-950/70 px-1.5 py-1 text-[10px] font-semibold tracking-wide text-white sm:max-w-none sm:px-2 sm:text-xs">
              {course.code || 'Course'}
            </span>
            {course.category?.name && (
              <span className="max-w-[45%] truncate rounded-md bg-slate-950/70 px-1.5 py-1 text-[10px] font-semibold text-white sm:max-w-40 sm:px-2 sm:text-xs">
                {course.category.name}
              </span>
            )}
          </div>
          {isEnrolled && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Class options for ${courseName}`}
                  onClick={event => event.stopPropagation()}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors hover:bg-card/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <MoreVertical className="h-5 w-5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuItem
                  onSelect={openCourse}
                  className="cursor-pointer"
                >
                  <FolderOpen className="mr-2 h-4 w-4" />
                  Open class
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => onUnenrollCourse(course)}
                  className="cursor-pointer text-rose-600 focus:text-rose-700 dark:text-rose-400 dark:focus:text-rose-300"
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  Unenroll from class
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="relative min-w-0">
          <button
            type="button"
            onClick={openCourse}
            className="block max-w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <h3 className="line-clamp-2 text-sm font-semibold leading-tight sm:text-lg">{courseName}</h3>
          </button>
          {progress !== null && Math.round(progress) >= 100 && isEnrolled && (
            <span className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-100">
              <CheckCircle className="h-3.5 w-3.5" />
              Completed
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-2 p-2.5 sm:gap-2.5 sm:p-3">
        <p className="hidden truncate text-xs text-muted-foreground dark:text-muted-foreground sm:block">
          Instructor: <span className="font-medium text-foreground dark:text-foreground">{owner}</span>
        </p>

        {isEnrolled ? (
          <>
            {course.description && (
              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground dark:text-muted-foreground sm:text-sm">
                {course.description}
              </p>
            )}
            {(course.units || lastAccessedLabel) && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {course.units && (
                  <span className="inline-flex items-center gap-1">
                    <Layers aria-hidden="true" className="h-3.5 w-3.5" />
                    {course.units.length} units{topicCount !== undefined ? ` · ${topicCount} topics` : ''}
                  </span>
                )}
                {lastAccessedLabel && (
                  <span className="inline-flex items-center gap-1">
                    <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
                    Last studied {lastAccessedLabel}
                  </span>
                )}
              </div>
            )}
            <div className="mt-auto space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground dark:text-muted-foreground">
                <span>Course progress</span>
                <span className="font-semibold">
                  {progress === null ? 'Progress unavailable' : `${Math.round(progress)}%`}
                </span>
              </div>
              {progress !== null && (
                <Progress value={progress} className="h-1.5 bg-muted dark:bg-card" />
              )}
            </div>
          </>
        ) : (
          <>
            <p className="line-clamp-2 min-h-8 text-xs leading-relaxed text-muted-foreground dark:text-muted-foreground sm:min-h-10 sm:text-sm">
              {course.description || 'Explore course units and learning materials.'}
            </p>
            {course.recommendationReason && (
              <p className="line-clamp-2 rounded-lg bg-indigo-50 px-3 py-2 text-xs text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200">
                {course.recommendationReason}
              </p>
            )}
          </>
        )}

        <div className="mt-auto flex items-center justify-between gap-1 border-t border-border pt-2 text-[10px] font-medium text-muted-foreground dark:border-border dark:text-muted-foreground sm:gap-2 sm:pt-2.5 sm:text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5" title={`${course.estimatedHours ?? 0} study hours`}>
            <Clock3 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{course.estimatedHours ?? 0} hrs</span>
          </span>
          <span className="hidden min-w-0 items-center gap-1.5 sm:inline-flex" title={`${course.enrollmentCount ?? 0} learners`}>
            <Users aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{course.enrollmentCount ?? 0} learners</span>
          </span>
          {typeof course.rating === 'number' && course.rating > 0 ? (
            <span className="inline-flex min-w-0 items-center gap-1.5" aria-label={`Rating ${course.rating.toFixed(1)} out of 5`}>
              <Star aria-hidden="true" className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
              <span>{course.rating.toFixed(1)}</span>
            </span>
          ) : (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Star aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate text-[11px]">No ratings yet</span>
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-border px-2.5 py-2.5 dark:border-border sm:px-4 sm:py-3">
        <button
          type="button"
          onClick={openCourse}
          className="inline-flex h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-blue-700 px-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 sm:gap-2 sm:rounded-lg sm:px-3 sm:text-sm"
        >
          {isEnrolled
            ? progress !== null && Math.round(progress) >= 100
              ? 'Review course'
              : progress !== null && progress > 0
                ? 'Continue'
                : progress === null
                  ? 'Open course'
                  : 'Start course'
            : 'View class'}
          <ChevronRight className="h-4 w-4" />
        </button>
        {isEnrolled && (
          <button
            type="button"
            aria-label={`Open materials for ${courseName}`}
            title="Course materials"
            onClick={() => router.push(`/courses/${encodeURIComponent(course.id)}?scope=enrolled#course-learning-materials`)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-border dark:text-muted-foreground dark:hover:bg-card dark:hover:text-foreground"
          >
            <Layers className="h-4 w-4" />
          </button>
        )}
      </div>
    </article>
  );
};

export default CoursesDashboard;
