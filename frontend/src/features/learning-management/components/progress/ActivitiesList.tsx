import React from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/shared/components/ui/card';
import { formatDateSafe } from './displayUtils';
import type { ProgressActivity } from '@/shared/types/progressInterface';

const ActivitiesList = ({ activities }: { activities?: ProgressActivity[] }) => {
  if (!activities || activities.length === 0) return null;
  return (
    <div>
      <h2 className="text-xl font-bold mb-4">Recent Activities</h2>
      <Card>
        <CardContent className="p-4">
          <ul className="space-y-4">
            {activities.map((activity) => (
              <li key={activity.id} className="flex items-start">
                <div className="shrink-0 h-4 w-4 rounded-full bg-slate-400 dark:bg-secondary mt-1" />
                <div className="ml-3">
                  <p className="text-sm font-medium">{activity.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {activity.type} · {formatDateSafe(activity.date)}
                  </p>
                  {(activity.courseId || activity.unitId || activity.topicId) && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {[activity.courseId && `Course ${activity.courseId}`,
                        activity.unitId && `Unit ${activity.unitId}`,
                        activity.topicId && `Topic ${activity.topicId}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  {activity.courseId && (
                    <Link
                      href={
                        activity.unitId && activity.topicId
                          ? `/courses/${encodeURIComponent(activity.courseId)}/units/${encodeURIComponent(activity.unitId)}/topics/${encodeURIComponent(activity.topicId)}`
                          : activity.unitId
                            ? `/courses/${encodeURIComponent(activity.courseId)}/units/${encodeURIComponent(activity.unitId)}`
                            : `/courses/${encodeURIComponent(activity.courseId)}`
                      }
                      className="mt-1 inline-flex min-h-8 items-center text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Open associated learning content
                    </Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
};

export default ActivitiesList;
