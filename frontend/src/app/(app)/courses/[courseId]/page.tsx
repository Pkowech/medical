import { Suspense } from 'react';
import { CourseOverview } from '@/features/courses/components/CourseOverview';
import { LoadingSpinner } from '@/shared/components/ui/loading-spinner';

export default function CoursePage() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <CourseOverview />
    </Suspense>
  );
}
