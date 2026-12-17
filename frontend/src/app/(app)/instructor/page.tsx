'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Role } from '@/shared/enums/role.enum';
import { LoadingSpinner } from '@/shared/components/ui/loading-spinner';
import { InstructorCourseManager } from '@/features/courses/components/InstructorCourseManager';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { usePermissions } from '@/features/auth/hooks/usePermissions';
import { courseService } from '@/features/courses/services/courseService';
import { materialService } from '@/features/courses/services/materialService';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { AlertCircle, BookOpen, CheckCircle2, ChevronRight, ClipboardList, FileText, RotateCw } from 'lucide-react';
import Link from 'next/link';

export default function InstructorDashboardPage() {
  const router = useRouter();
  const { user, isAuthenticated, isLoading } = useAuth();
  const { allRoles } = usePermissions();
  const canManageCourses = allRoles.includes(Role.instructor) || allRoles.includes(Role.admin);
  const [courseStats, setCourseStats] = useState({ total: 0, published: 0, draft: 0 });
  const [materialCount, setMaterialCount] = useState(0);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState(false);
  const [overviewAttempt, setOverviewAttempt] = useState(0);

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) {
      router.replace('/login');
    } else if (!canManageCourses) {
      router.replace('/unauthorized');
    }
  }, [canManageCourses, isAuthenticated, isLoading, router]);

  useEffect(() => {
    if (!user?.id || !canManageCourses) return;

    let cancelled = false;

    const loadOverview = async () => {
      try {
        setLoadingOverview(true);
        setOverviewError(false);
        const [courses, publishedCourses, draftCourses] = await Promise.all([
          courseService.getCourses({ page: 1, limit: 1, instructorId: user.id }),
          courseService.getCourses({ page: 1, limit: 1, instructorId: user.id, status: 'published' }),
          courseService.getCourses({ page: 1, limit: 1, instructorId: user.id, status: 'draft' }),
        ]);
        const materials = await materialService.getMaterialsPaginated({
          page: 1,
          limit: 1,
          scope: 'owned',
        });

        if (cancelled) return;

        setCourseStats({
          total: courses.total ?? courses.items.length,
          published: publishedCourses.total ?? publishedCourses.items.length,
          draft: draftCourses.total ?? draftCourses.items.length,
        });
        setMaterialCount(materials.total ?? materials.items.length);
      } catch (error) {
        console.error('Failed to load instructor overview data', error);
        if (!cancelled) setOverviewError(true);
      } finally {
        if (!cancelled) setLoadingOverview(false);
      }
    };

    void loadOverview();

    return () => {
      cancelled = true;
    };
  }, [canManageCourses, overviewAttempt, user?.id]);

  const overviewCards = useMemo(() => [
    {
      title: 'Courses',
      value: loadingOverview || overviewError ? '—' : String(courseStats.total),
      description: 'Active course catalog',
      icon: BookOpen,
      tone: 'text-blue-600',
      href: '/instructor/content',
    },
    {
      title: 'Published',
      value: loadingOverview || overviewError ? '—' : String(courseStats.published),
      description: 'Ready for learners',
      icon: CheckCircle2,
      tone: 'text-emerald-600',
      href: '/instructor/content',
    },
    {
      title: 'Question bank',
      value: 'Open',
      description: 'Author and review assessments',
      icon: ClipboardList,
      tone: 'text-indigo-600',
      href: '/instructor/quiz-authoring',
    },
    {
      title: 'Resources',
      value: loadingOverview || overviewError ? '—' : String(materialCount),
      description: 'Uploaded and linked materials',
      icon: FileText,
      tone: 'text-violet-600',
      href: '/instructor/materials',
    },
    {
      title: 'Draft courses',
      value: loadingOverview || overviewError ? '—' : String(courseStats.draft),
      description: 'Not yet published',
      icon: FileText,
      tone: 'text-amber-600',
      href: '/instructor/content',
    },
  ], [courseStats, loadingOverview, materialCount, overviewError]);

  if (isLoading || !isAuthenticated || !canManageCourses || !user?.id) {
    return <LoadingSpinner fullScreen />;
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="instructor-tools" className="space-y-3">
        <div>
          <h2 id="instructor-tools" className="text-lg font-semibold text-foreground">Teaching tools</h2>
          <p className="text-sm text-muted-foreground">Create assessments and organize your teaching resources.</p>
        </div>
        <nav aria-label="Instructor tools" className="grid gap-3 sm:grid-cols-2">
          {[
            {
              href: '/instructor/quiz-authoring',
              label: 'Quiz authoring',
              description: 'Create and review assessments for your learners.',
              action: 'Open quiz authoring',
              icon: ClipboardList,
            },
            {
              href: '/instructor/materials',
              label: 'Teaching materials',
              description: 'Upload and manage course resources.',
              action: 'Browse materials',
              icon: FileText,
            },
          ].map(({ href, label, description, action, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="group flex min-h-36 flex-col rounded-xl border border-border bg-card/80 p-4 shadow-sm transition-colors hover:border-blue-300 hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:bg-card/70 dark:hover:border-blue-800 dark:hover:bg-card"
            >
              <span className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300">
                <Icon aria-hidden="true" className="h-5 w-5" />
              </span>
              <span className="font-semibold text-foreground">{label}</span>
              <span className="mt-1 flex-1 text-sm text-muted-foreground">{description}</span>
              <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-blue-700 dark:text-blue-300">
                {action}
                <ChevronRight aria-hidden="true" className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </nav>
      </section>

      <section aria-labelledby="instructor-overview" className="space-y-3">
        <div>
          <h2 id="instructor-overview" className="text-lg font-semibold text-foreground">Teaching overview</h2>
          <p className="text-sm text-muted-foreground">A quick look at your published courses, drafts, and teaching resources.</p>
        </div>
        {overviewError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
            <span className="flex items-center gap-2"><AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />Overview data could not be loaded. Metrics are hidden until the request succeeds.</span>
            <button type="button" onClick={() => setOverviewAttempt(value => value + 1)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-current/20 px-3 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40">
              <RotateCw aria-hidden="true" className="h-4 w-4" />Retry
            </button>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {overviewCards.map(({ title, value, description, icon: Icon, tone, href }) => (
            <Link key={title} href={href} className="block">
              <Card className="h-full border-border bg-card/80 shadow-sm backdrop-blur-sm transition-colors hover:border-primary/40 dark:border-border/50 dark:bg-card/50">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
                    <div className={`rounded-lg bg-blue-50 p-2 ${tone} dark:bg-blue-950/50`}>
                      <Icon className="h-4 w-4" />
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-semibold tracking-tight">{value}</div>
                  <p className="mt-2 text-xs text-muted-foreground">{description}</p>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <InstructorCourseManager instructorId={user.id} />
    </div>
  );
}
