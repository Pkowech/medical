import { UnitLayout } from '@/features/courses/components/units/UnitLayout';
import { ProtectedRoute } from '@/features/auth/components/ProtectedRoute';

type UnitPageProps = {
  params: Promise<{ courseId: string; unitId: string }>;
};

export default async function CoursesUnitPage({ params }: UnitPageProps) {
  const { courseId, unitId } = await params;
  return (
    <ProtectedRoute>
      <UnitLayout unitId={unitId} courseId={courseId} />
    </ProtectedRoute>
  );
}
