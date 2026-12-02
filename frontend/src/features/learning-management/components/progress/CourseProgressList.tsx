import React from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/shared/components/ui/card';
import { Badge } from '@/shared/components/ui/badge';
import { CheckCircle } from 'lucide-react';
import ProgressBar from '@/shared/components/ui/ProgressBar';
import type { CourseProgress } from '@/shared/types/progressInterface';
import { formatDateSafe } from './displayUtils';

const CourseProgressList = ({ courses }: { courses?: CourseProgress[] }) => {
  if (!courses || courses.length === 0) return null;
  return (
    <div>
      <h2 className="text-xl font-bold mb-4">Course Progress</h2>
      <div className="space-y-4">
        {courses.map((course, index) => (
          <Card key={`${course.id}-${course.unitId ?? index}`}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center">
                  <h3 className="font-medium">{course.title}</h3>
                  {course.completed && (
                    <Badge variant="secondary" className="ml-2 bg-emerald-50 text-emerald-700 border-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/20">
                      <CheckCircle className="h-3 w-3 mr-1" aria-hidden="true" />
                      Completed
                    </Badge>
                  )}
                  {course.courseAvailabilityState === 'archived' && (
                    <Badge variant="outline" className="ml-2">Archived · historical</Badge>
                  )}
                  {course.courseAvailabilityState === 'unavailable' && (
                    <Badge variant="outline" className="ml-2">Course unavailable</Badge>
                  )}
                  {course.courseAvailabilityState === 'unpublished' && (
                    <Badge variant="outline" className="ml-2">Not currently published</Badge>
                  )}
                </div>
                <span className="text-sm font-medium">
                  {course.courseAvailabilityState === 'archived'
                    ? 'Historical progress unavailable'
                    : course.courseAvailabilityState === 'unpublished'
                      ? 'Course is not currently published'
                    : course.progressState === 'empty'
                      ? 'No published units to track'
                    : course.progressPercentage === null
                      ? 'Progress unavailable'
                    : `${course.progressPercentage}%`}
                </span>
              </div>

              {course.progressPercentage !== null &&
                course.courseAvailabilityState === 'available' && (
                <div className="w-full">
                  <ProgressBar
                    value={course.progressPercentage}
                    label={`${course.title} progress`}
                    className="h-2 rounded-full"
                    colorClass={course.completed ? 'bg-emerald-500' : 'bg-indigo-600'}
                  />
                </div>
              )}

              <p className="mt-2 text-xs text-muted-foreground">
                {course.lastAccessedAtState === 'unavailable'
                  ? 'Course access timestamp unavailable'
                  : course.lastAccessedAtState === 'empty'
                    ? 'No recorded course access yet'
                    : `Last accessed: ${formatDateSafe(course.lastAccessedAt)}`}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {course.courseAvailabilityState === 'archived'
                  ? 'Published topic coverage is unavailable for archived content'
                  : course.courseAvailabilityState === 'unpublished'
                    ? 'Published topic coverage is not available for this course'
                  : course.completedTopics !== null && course.completedTopics !== undefined &&
                    course.totalTopics !== null && course.totalTopics !== undefined
                  ? `Published topics complete: ${course.completedTopics} of ${course.totalTopics}`
                  : 'Published topic counts unavailable'}
              </p>
              {course.courseAvailabilityState === 'available' && (
                <Link
                href={`/courses/${encodeURIComponent(course.id)}`}
                className="mt-3 inline-flex min-h-9 items-center rounded-md px-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open course
                </Link>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

export default CourseProgressList;
