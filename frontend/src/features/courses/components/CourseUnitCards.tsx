'use client';

import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  FolderOpen,
  PlayCircle,
} from 'lucide-react';
import type { Course, CourseUnit } from '@/shared/types/courseInterface';
import type { Material } from '@/shared/types/materialInterface';
import type { TopicProgress } from '@/shared/types/progressInterface';
import { materialService } from '@/features/courses/services/materialService';
import { getTopicCompletionPercentage, getUnitCompletionPercentage } from '@/features/courses/utils/course-progress';
import { Button } from '@/shared/components/ui/button';

interface CourseUnitCardsProps {
  course: Course;
  scope: 'owned' | 'shared' | 'enrolled';
  userId?: string;
  topicProgress: ReadonlyMap<string, TopicProgress>;
  activeUnitIds: ReadonlySet<string>;
  completedUnitIds: ReadonlySet<string>;
  unitProgressById: ReadonlyMap<string, number>;
  activatingUnitId: string | null;
  onOpenUnit: (unitId: string, topicId?: string) => void;
  onScheduleTopic: (topicId: string) => void;
}

const materialUnitId = (material: Material) => material.unitId ?? material.unit?.id;
const materialTopicId = (material: Material) => material.topicId ?? material.topic?.id;

const unitTitle = (unit: CourseUnit, index: number) =>
  unit.title || unit.name || `Unit ${index + 1}`;

function ResourceList({ materials }: { materials: Material[] }) {
  if (materials.length === 0) return null;

  return (
    <ul className="divide-y divide-border">
      {materials.map(material => (
        <li key={material.id}>
          <Link
            href={`/knowledge-vault/${encodeURIComponent(String(material.id))}`}
            className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm text-foreground hover:bg-muted/50"
          >
            <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{material.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {material.type || material.contentType || 'Resource'}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function CourseUnitCards({
  course,
  scope,
  userId,
  topicProgress,
  activeUnitIds,
  completedUnitIds,
  unitProgressById,
  activatingUnitId,
  onOpenUnit,
  onScheduleTopic,
}: CourseUnitCardsProps) {
  const units = course.units ?? [];
  const materialQuery = useInfiniteQuery({
    queryKey: ['course-overview-materials', course.id, userId, scope],
    queryFn: ({ pageParam }) =>
      materialService.getMaterialsPaginated({
        page: pageParam,
        limit: 50,
        courseId: String(course.id),
        scope: scope === 'owned' ? 'owned' : 'enrolled',
      }),
    initialPageParam: 1,
    getNextPageParam: lastPage =>
      lastPage.page * lastPage.pageSize < lastPage.total ? lastPage.page + 1 : undefined,
    enabled: Boolean(course.id && userId),
    staleTime: 5 * 60 * 1000,
  });

  const materials = useMemo(() => {
    const fetched = materialQuery.data?.pages.flatMap(page => page.items) ?? [];
    const attached = [
      ...(course.materials ?? []),
      ...units.flatMap(unit => [
        ...(unit.materials ?? []),
        ...(unit.topics ?? []).flatMap(topic => topic.materials ?? []),
      ]),
    ];
    return Array.from(
      new Map([...fetched, ...attached].map(material => [String(material.id), material])).values(),
    );
  }, [course.materials, materialQuery.data, units]);

  const topicUnitIds = new Map(
    units.flatMap(unit => (unit.topics ?? []).map(topic => [String(topic.id), String(unit.id)])),
  );
  const getResourceUnitId = (material: Material) => {
    const unitId = materialUnitId(material);
    if (unitId != null) return String(unitId);
    const topicId = materialTopicId(material);
    return topicId == null ? undefined : topicUnitIds.get(String(topicId));
  };
  const courseResources = materials.filter(material => getResourceUnitId(material) == null);

  return (
    <section
      id="course-learning-materials"
      aria-labelledby="course-units-heading"
      className="space-y-4"
    >
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="course-units-heading" className="text-xl font-semibold text-foreground">
            Learning units
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {units.length} {units.length === 1 ? 'unit' : 'units'} · open a unit to study its topics and resources
          </p>
        </div>
      </header>

      {courseResources.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <h3 className="px-4 pt-4 text-sm font-semibold text-foreground">Course resources</h3>
          <ResourceList materials={courseResources} />
        </section>
      )}

      {units.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
          <h3 className="font-semibold text-foreground">No units in this course yet</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Course units and topics will appear here when they are added to the curriculum.
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {units.map((unit, unitIndex) => {
            const id = String(unit.id);
            const topics = unit.topics ?? [];
            const unitMaterials = materials.filter(
              material => getResourceUnitId(material) === id,
            );
            const unitResources = unitMaterials.filter(material => !materialTopicId(material));
            const reportedProgress = Math.min(100, Math.max(0, unitProgressById.get(id) ?? 0));
            const unitCompleted = completedUnitIds.has(id) ||
              (topics.length > 0 &&
                topics.every(topic => topicProgress.get(String(topic.id))?.masteryUnlocked === true)) ||
              (topics.length === 0 && reportedProgress >= 100);
            const unitProgress = topics.length > 0
              ? getUnitCompletionPercentage(topics.map(topic => topicProgress.get(String(topic.id))))
              : unitCompleted
                ? 100
                : Math.round(reportedProgress);
            const unitStarted = !unitCompleted && (
              unitProgress > 0 ||
              topics.some(topic => getTopicCompletionPercentage(topicProgress.get(String(topic.id))) > 0)
            );
            const status = unitCompleted ? 'Completed' : unitStarted ? 'In progress' : 'Not started';
            const statusStyle = unitCompleted
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
              : unitStarted
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
                : 'bg-muted text-muted-foreground';

            return (
              <article
                key={id}
                id={`unit-${id}`}
                className="min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-shadow hover:shadow-md"
              >
                <div className="space-y-3 p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-sm font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                      {String(unitIndex + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="min-w-0 flex-1 text-base font-semibold text-foreground">
                          {unitTitle(unit, unitIndex)}
                        </h3>
                        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusStyle}`}>
                          {status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {topics.length} {topics.length === 1 ? 'topic' : 'topics'}
                        {unitMaterials.length > 0 &&
                          ` · ${unitMaterials.length} ${unitMaterials.length === 1 ? 'resource' : 'resources'}`}
                        {' · '}{unitProgress}% complete
                      </p>
                    </div>
                  </div>

                  {unit.description && (
                    <p className="text-sm leading-relaxed text-muted-foreground">{unit.description}</p>
                  )}
                  {unit.learningObjectives && unit.learningObjectives.length > 0 && (
                    <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground">
                      {unit.learningObjectives.filter(Boolean).slice(0, 3).map((objective, index) => (
                        <li key={`${id}-objective-${index}`}>{objective}</li>
                      ))}
                    </ul>
                  )}
                  <div
                    className="h-1.5 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={`${unitTitle(unit, unitIndex)} progress`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={unitProgress}
                  >
                    <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${unitProgress}%` }} />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenUnit(id)}
                      disabled={activatingUnitId === id}
                    >
                      <PlayCircle aria-hidden="true" className="mr-1.5 h-4 w-4" />
                      {activatingUnitId === id
                        ? 'Starting…'
                        : unitCompleted
                          ? 'Review unit'
                          : unitStarted || activeUnitIds.has(id)
                            ? 'Continue unit'
                            : 'Start unit'}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" asChild>
                      <Link
                        href={`/courses/${encodeURIComponent(String(course.id))}/units/${encodeURIComponent(id)}`}
                      >
                        <BookOpen aria-hidden="true" className="mr-1.5 h-4 w-4" />
                        Topics
                      </Link>
                    </Button>
                    <Button type="button" variant="ghost" size="sm" asChild>
                      <Link href={`/quiz/unit/${encodeURIComponent(id)}`}>
                        <ClipboardCheck aria-hidden="true" className="mr-1.5 h-4 w-4" />
                        Quiz
                      </Link>
                    </Button>
                    <Button type="button" variant="ghost" size="sm" asChild>
                      <Link
                        href={`/courses/${encodeURIComponent(String(course.id))}?scope=${encodeURIComponent(scope)}#unit-${id}`}
                      >
                        <FolderOpen aria-hidden="true" className="mr-1.5 h-4 w-4" />
                        Materials
                      </Link>
                    </Button>
                    {activeUnitIds.has(id) || completedUnitIds.has(id) ? (
                      <Button type="button" variant="ghost" size="sm" asChild>
                        <Link
                          href={`/flashcards?courseId=${encodeURIComponent(String(course.id))}&unitId=${encodeURIComponent(id)}`}
                        >
                          Flashcards
                        </Link>
                      </Button>
                    ) : null}
                    {unit.estimatedMinutes && (
                      <span className="ml-auto text-xs text-muted-foreground">
                        About {unit.estimatedMinutes} min
                      </span>
                    )}
                  </div>
                </div>

                {unitResources.length > 0 && (
                  <section className="border-t border-border bg-muted/20">
                    <h4 className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Unit materials <span className="normal-case tracking-normal">({unitResources.length})</span>
                    </h4>
                    <ResourceList materials={unitResources} />
                  </section>
                )}

                {topics.length > 0 && (
                  <section className="border-t border-border">
                    <h4 className="px-4 py-3 text-sm font-semibold text-foreground">
                      Topics and learning materials
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        ({topics.length})
                      </span>
                    </h4>
                    <ol className="divide-y divide-border border-t border-border">
                      {topics.map((topic, topicIndex) => {
                        const topicId = String(topic.id);
                        const topicMaterials = unitMaterials.filter(
                          material => String(materialTopicId(material) ?? '') === topicId,
                        );
                        const completed = topicProgress.get(topicId)?.masteryUnlocked === true;
                        const title = topic.title || topic.name || `Topic ${topicIndex + 1}`;
                        return (
                          <li key={topicId} className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              {completed ? (
                                <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
                              ) : (
                                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-blue-500" />
                              )}
                              <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
                                {topicIndex + 1}. {title}
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => onOpenUnit(id, topicId)}
                              >
                                {topic.quizQuestionCount ? 'Study & quiz' : 'Study'}
                              </Button>
                              {userId && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => onScheduleTopic(topicId)}
                                >
                                  <CalendarClock aria-hidden="true" className="mr-1 h-3.5 w-3.5" />
                                  Schedule
                                </Button>
                              )}
                            </div>
                            <p className="mt-1 pl-6 text-xs text-muted-foreground">
                              {topic.estimatedMinutes ? `${topic.estimatedMinutes} min` : 'Topic'}
                              {topicMaterials.length > 0 &&
                                ` · ${topicMaterials.length} ${topicMaterials.length === 1 ? 'resource' : 'resources'}`}
                              {topic.quizQuestionCount ? ` · ${topic.quizQuestionCount} quiz questions` : ''}
                            </p>
                            {topic.description && (
                              <p className="mt-2 pl-6 text-xs leading-relaxed text-muted-foreground">
                                {topic.description}
                              </p>
                            )}
                            {topic.learningObjectives && topic.learningObjectives.length > 0 && (
                              <ul className="mt-2 list-inside list-disc border-t border-border pt-2 text-xs text-muted-foreground">
                                {topic.learningObjectives.filter(Boolean).map((objective, index) => (
                                  <li key={`${topicId}-objective-${index}`}>{objective}</li>
                                ))}
                              </ul>
                            )}
                            {topicMaterials.length > 0 && (
                              <div className="mt-3 overflow-hidden rounded-lg border border-border bg-muted/20">
                                <h5 className="px-3 pt-2 text-xs font-medium text-muted-foreground">
                                  Learning materials
                                </h5>
                                <ResourceList materials={topicMaterials} />
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                )}
              </article>
            );
          })}
        </div>
      )}

      {materialQuery.isLoading && (
        <p role="status" className="text-sm text-muted-foreground">Loading course resources…</p>
      )}
      {userId && !materialQuery.isLoading && !materialQuery.isError && materials.length === 0 && (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
          There are no resources linked to this course yet.
        </p>
      )}
      {!userId && materials.length === 0 && (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
          Sign in to view course resources.
        </p>
      )}
      {materialQuery.isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
          <span>
            Could not load course resources: {materialQuery.error instanceof Error
              ? materialQuery.error.message
              : 'Please try again later.'}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void materialQuery.refetch()}
            disabled={materialQuery.isFetching}
          >
            {materialQuery.isFetching ? 'Retrying…' : 'Retry'}
          </Button>
        </div>
      )}
      {materialQuery.hasNextPage && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => void materialQuery.fetchNextPage()}
            disabled={materialQuery.isFetchingNextPage}
          >
            {materialQuery.isFetchingNextPage ? 'Loading resources…' : 'Load more resources'}
          </Button>
        </div>
      )}
    </section>
  );
}
