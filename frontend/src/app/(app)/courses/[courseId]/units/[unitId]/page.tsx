import { redirect } from 'next/navigation';
import { UnitLayout } from '@/features/courses/components/units/UnitLayout';
import { ProtectedRoute } from '@/features/auth/components/ProtectedRoute';

type UnitPageProps = {
  params: Promise<{ courseId: string; unitId: string }>;
  searchParams: Promise<{ topicId?: string; panel?: string; scheduledEventId?: string }>;
};

export default async function CoursesUnitPage({ params, searchParams }: UnitPageProps) {
  const [{ courseId, unitId }, query] = await Promise.all([params, searchParams]);
  if (query.topicId) {
    const topicPath = `/courses/${encodeURIComponent(courseId)}/units/${encodeURIComponent(unitId)}/topics/${encodeURIComponent(query.topicId)}`;
    const nextQuery = new URLSearchParams();
    if (query.panel) nextQuery.set('panel', query.panel);
    if (query.scheduledEventId) nextQuery.set('scheduledEventId', query.scheduledEventId);
    redirect(`${topicPath}${nextQuery.size ? `?${nextQuery.toString()}` : ''}`);
  }

  return (
    <ProtectedRoute>
      <UnitLayout unitId={unitId} courseId={courseId} />
    </ProtectedRoute>
  );
}
