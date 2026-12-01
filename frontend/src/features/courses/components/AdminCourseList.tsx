import React, { useState } from 'react';
import { Course } from '@/shared/types/courseInterface';
import { Unit } from '../services/unitService';
import { Topic } from '../services/topicService';
import { Card, CardContent } from '@/shared/components/ui/card';
import { Button } from '@/shared/components/ui/button';
import { Badge } from '@/shared/components/ui/badge';
import { ChevronDown, ChevronRight, Trash2, Edit, Plus } from 'lucide-react';

interface AdminCourseListProps {
  courses: Course[];
  loadingCourseIds: Set<string>;
  onExpandCourse: (courseId: string) => void;
  onEdit: (course: Course) => void;
  onDelete: (course: Course) => void;
  canDeleteCourse?: boolean;
  onAddUnit: (course: Course) => void;
  onEditUnit: (unit: Unit, courseId: string) => void;
  onDeleteUnit: (unit: Unit) => void;
  onAddTopic: (unit: Unit, courseId: string) => void;
  onEditTopic: (topic: Topic, unitId: string, course: Course) => void;
  onDeleteTopic: (topic: Topic) => void;
}

export const AdminCourseList: React.FC<AdminCourseListProps> = ({
  courses,
  loadingCourseIds,
  onExpandCourse,
  onEdit,
  onDelete,
  canDeleteCourse = true,
  onAddUnit,
  onEditUnit,
  onDeleteUnit,
  onAddTopic,
  onEditTopic,
  onDeleteTopic,
}) => {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedUnits, setExpandedUnits] = useState<Map<string, boolean>>(new Map());

  const toggleCourseExpanded = (courseId: string) => {
    const isExpanded = expanded.has(courseId);
    setExpanded(current => {
      const next = new Set(current);
      if (isExpanded) next.delete(courseId);
      else next.add(courseId);
      return next;
    });
    if (!isExpanded) onExpandCourse(courseId);
  };

  const toggleUnitExpanded = (unitId: string) => {
    const newMap = new Map(expandedUnits);
    newMap.set(unitId, !newMap.get(unitId));
    setExpandedUnits(newMap);
  };

  if (courses.length === 0) {
    return (
      <Card>
        <CardContent className="text-center py-12">
          <p className="text-muted-foreground">No courses yet. Create your first course to get started.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {courses.map((course) => (
        <Card key={course.id} className="overflow-hidden">
          <CardContent className="pt-6">
            {/* Course Header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4 flex-1">
                <button
                  onClick={() => toggleCourseExpanded(course.id)}
                  className="p-0 hover:bg-muted rounded transition"
                >
                  {expanded.has(course.id) ? (
                    <ChevronDown className="h-5 w-5" />
                  ) : (
                    <ChevronRight className="h-5 w-5" />
                  )}
                </button>
                <div className="flex-1">
                  <h3 className="font-semibold text-lg">{course.title}</h3>
                  <p className="text-sm text-muted-foreground line-clamp-1">{course.description}</p>
                  <div className="flex gap-2 mt-2">
                    <Badge variant="secondary">{course.status || 'draft'}</Badge>
                    {course.difficulty && <Badge variant="outline">{course.difficulty}</Badge>}
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onEdit(course)}
                  className="gap-1"
                >
                  <Edit className="h-4 w-4" />
                  Edit
                </Button>
                {canDeleteCourse && (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => onDelete(course)}
                    className="gap-1"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete
                  </Button>
                )}
              </div>
            </div>

            {/* Course Details - Expanded */}
            {expanded.has(course.id) && (
              <div className="mt-6 pl-12 border-l-2 border-border space-y-4">
                <div className="flex justify-between items-center mb-4">
                  <h4 className="font-semibold">
                    Units ({loadingCourseIds.has(course.id) ? '...' : course.units?.length || 0})
                  </h4>
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => onAddUnit(course)}
                    className="gap-1"
                  >
                    <Plus className="h-4 w-4" />
                    Add Unit
                  </Button>
                </div>

                {loadingCourseIds.has(course.id) ? (
                  <p className="text-sm text-muted-foreground">Loading units and topics...</p>
                ) : course.units && course.units.length > 0 ? (
                  <div className="space-y-3">
                    {course.units.map((unit: Unit) => (
                      <div key={unit.id} className="border rounded-lg p-4 bg-background">
                        {/* Unit Header */}
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3 flex-1">
                            <button
                              onClick={() => toggleUnitExpanded(unit.id)}
                              className="p-0 hover:bg-secondary rounded transition"
                            >
                              {expandedUnits.get(unit.id) ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </button>
                            <div className="flex-1">
                              <p className="font-medium">
                                {unit.title || unit.name || 'Untitled unit'}
                              </p>
                              <p className="text-xs text-muted-foreground">{unit.description}</p>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onEditUnit(unit, course.id)}
                              className="gap-1"
                            >
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => onDeleteUnit(unit)}
                              className="gap-1"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>

                        {/* Topics - Expanded Unit */}
                        {expandedUnits.get(unit.id) && (
                          <div className="mt-4 pl-8 border-l-2 border-border space-y-3">
                            <div className="flex justify-between items-center mb-3">
                              <span className="text-sm font-semibold">Topics ({unit.topics?.length || 0})</span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => onAddTopic(unit, course.id)}
                                className="gap-1 text-xs"
                              >
                                <Plus className="h-3 w-3" />
                                Add Topic
                              </Button>
                            </div>

                            {unit.topics && unit.topics.length > 0 ? (
                              <div className="space-y-2">
                                {unit.topics.map((topic: Topic) => {
                                  const normalizedTopic = {
                                    ...topic,
                                    title: topic.title || topic.name || 'Untitled Topic',
                                  };

                                  return (
                                    <div
                                      key={topic.id}
                                      className="flex items-center justify-between p-3 bg-card rounded border border-border"
                                    >
                                      <div className="flex-1">
                                        <p className="text-sm font-medium">{normalizedTopic.title}</p>
                                        <div className="flex gap-1 mt-1">
                                          {topic.isMandatory && (
                                            <Badge variant="default" className="text-xs">
                                              Mandatory
                                            </Badge>
                                          )}
                                        </div>
                                      </div>
                                      <div className="flex gap-1">
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          onClick={() => onEditTopic(normalizedTopic, unit.id, course)}
                                          className="gap-1"
                                        >
                                          <Edit className="h-3 w-3" />
                                        </Button>
                                        <Button
                                          size="sm"
                                          variant="destructive"
                                          onClick={() => onDeleteTopic(normalizedTopic)}
                                          className="gap-1"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                        </Button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-xs text-muted-foreground italic">No topics yet</p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground italic">No units yet</p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
};
