// frontend/src/app/(app)/admin/content/page.tsx

'use client';

import React, { useState, useEffect } from 'react';
import { courseService } from '@/features/courses/services/courseService';
import { unitService, Unit } from '@/features/courses/services/unitService';
import { topicService, Topic } from '@/features/courses/services/topicService';
import { Course } from '@/shared/types/courseInterface';
import { CourseForm } from '@/features/courses/components/CourseForm';
import { UnitForm } from '@/features/courses/components/UnitForm';
import { TopicForm } from '@/features/courses/components/TopicForm';
import { AdminCourseList } from '@/features/courses/components/AdminCourseList';
import { Button } from '@/shared/components/ui/button';
import { PlusCircle, AlertCircle } from 'lucide-react';
import { usePageHeader } from '@/core/providers/HeaderContext';

type FormMode = 'none' | 'course' | 'unit' | 'topic';

const getSaveErrorMessage = (error: unknown, fallback: string): string => {
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string' &&
    error.message.trim()
  ) {
    return error.message;
  }
  return fallback;
};

interface FormContext {
  mode: FormMode;
  course?: Course;
  unit?: Unit;
  topic?: Topic;
}

export default function AdminContentPage() {
  const { setHeader } = usePageHeader();
  const [courses, setCourses] = useState<Course[]>([]);
  const [coursePage, setCoursePage] = useState(1);
  const [courseTotalPages, setCourseTotalPages] = useState(1);
  const [loadingCourseIds, setLoadingCourseIds] = useState<Set<string>>(new Set());
  const [loadedCourseIds, setLoadedCourseIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [formContext, setFormContext] = useState<FormContext>({ mode: 'none' });

  useEffect(() => {
    setHeader({
      title: 'Content Management',
      description: 'Create and manage courses, units, and topics.',
      actions: (
        <Button size="sm" onClick={() => setFormContext({ mode: 'course' })} className="gap-2">
          <PlusCircle className="h-4 w-4" />
          <span className="hidden sm:inline">Create Course</span>
          <span className="sm:hidden">Create</span>
        </Button>
      ),
    });
    return () => setHeader(null);
  }, [setHeader]);

  // Load all courses with their units and topics
  const fetchCourses = async () => {
    try {
      setLoading(true);
      setError(null);
      const result = await courseService.getAdminCourses({ page: coursePage, limit: 20 });
      setLoadedCourseIds(new Set());
      setCourses(result.items || []);
      setCourseTotalPages(result.totalPages || 1);
    } catch (err) {
      setError('Failed to fetch courses.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const loadCourseDetails = async (courseId: string) => {
    if (loadedCourseIds.has(courseId) || loadingCourseIds.has(courseId)) return;

    setLoadingCourseIds(current => new Set(current).add(courseId));
    try {
      const detailedCourse = await courseService.getCourseById(courseId);
      setCourses(current => current.map(item => (item.id === courseId ? detailedCourse : item)));
      setLoadedCourseIds(current => new Set(current).add(courseId));
    } catch (err) {
      setError(getSaveErrorMessage(err, 'Failed to load course units and topics'));
    } finally {
      setLoadingCourseIds(current => {
        const next = new Set(current);
        next.delete(courseId);
        return next;
      });
    }
  };

  useEffect(() => {
    fetchCourses();
  }, [coursePage]);

  // Clear success/error messages after 5 seconds
  useEffect(() => {
    if (successMessage || error) {
      const timer = setTimeout(() => {
        setSuccessMessage(null);
        setError(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [successMessage, error]);

  // Handle course creation/update
  const handleCreateOrUpdateCourse = async (courseData: Partial<Course>) => {
    try {
      let updatedCourse: Course;
      if (formContext.course?.id) {
        updatedCourse = await courseService.updateCourse(formContext.course.id, courseData);
        setCourses(courses.map(c => (c.id === updatedCourse.id ? updatedCourse : c)));
        setSuccessMessage('Course updated successfully');
      } else {
        updatedCourse = await courseService.createCourse(courseData);
        setCourses([...courses, updatedCourse]);
        setSuccessMessage('Course created successfully');
      }
      setFormContext({ mode: 'none' });
    } catch (err) {
      const message = getSaveErrorMessage(err, 'Failed to save course');
      setError(message);
      console.error('Failed to save course:', message);
    }
  };

  // Handle course deletion
  const handleDeleteCourse = async (course: Course) => {
    if (
      confirm(
        `Delete "${course.title}" and its curriculum? Courses with learner history or curriculum references must be archived instead.`
      )
    ) {
      try {
        await courseService.deleteCourse(course.id);
        setCourses(courses.filter(c => c.id !== course.id));
        setSuccessMessage('Course deleted successfully');
      } catch (err) {
        setError('Failed to delete course');
        console.error(err);
      }
    }
  };

  // Handle unit creation/update
  const handleCreateOrUpdateUnit = async (unitData: Partial<Unit>) => {
    try {
      if (formContext.unit?.id) {
        const updatedUnit = await unitService.updateUnit(formContext.unit.id, unitData);
        setCourses(
          courses.map(c => {
            if (c.id === formContext.course?.id && c.units) {
              return {
                ...c,
                units: c.units.map(u => (u.id === updatedUnit.id ? updatedUnit : u)),
              };
            }
            return c;
          })
        );
        setSuccessMessage('Unit updated successfully');
      } else {
        const newUnit = await unitService.createUnit(formContext.course?.id || '', unitData);
        setCourses(
          courses.map(c => {
            if (c.id === formContext.course?.id) {
              return {
                ...c,
                units: [...(c.units || []), newUnit],
              };
            }
            return c;
          })
        );
        setSuccessMessage('Unit created successfully');
      }
      setFormContext({ mode: 'none' });
    } catch (err) {
      const message = getSaveErrorMessage(err, 'Failed to save unit');
      setError(message);
      console.error('Failed to save unit:', message);
    }
  };

  // Handle unit deletion
  const handleDeleteUnit = async (unit: Unit) => {
    if (
      confirm(
        `Are you sure you want to delete "${unit.title}"? This will also delete all associated topics.`
      )
    ) {
      try {
        await unitService.deleteUnit(unit.id);
        setCourses(
          courses.map(c => {
            if (c.units) {
              return {
                ...c,
                units: c.units.filter(u => u.id !== unit.id),
              };
            }
            return c;
          })
        );
        setSuccessMessage('Unit deleted successfully');
      } catch (err) {
        setError('Failed to delete unit');
        console.error(err);
      }
    }
  };

  // Handle topic creation/update
  const handleCreateOrUpdateTopic = async (
    topicData: Partial<Topic>,
    hasPendingMaterial: boolean
  ): Promise<Topic> => {
    try {
      if (formContext.topic?.id) {
        const updatedTopic = await topicService.updateTopic(formContext.topic.id, topicData);
        setCourses(
          courses.map(c => {
            if (c.units) {
              return {
                ...c,
                units: c.units.map(u => {
                  if (u.topics) {
                    return {
                      ...u,
                      topics: u.topics.map(t => (t.id === updatedTopic.id ? updatedTopic : t)),
                    };
                  }
                  return u;
                }),
              };
            }
            return c;
          })
        );
        setSuccessMessage('Topic updated successfully');
        setFormContext(
          hasPendingMaterial ? { ...formContext, topic: updatedTopic } : { mode: 'none' }
        );
        return updatedTopic;
      } else {
        const newTopic = await topicService.createTopic(formContext.unit?.id || '', topicData);
        setCourses(
          courses.map(c => {
            if (c.units) {
              return {
                ...c,
                units: c.units.map(u => {
                  if (u.id === formContext.unit?.id) {
                    return {
                      ...u,
                      topics: [...(u.topics || []), newTopic],
                    };
                  }
                  return u;
                }),
              };
            }
            return c;
          })
        );
        setSuccessMessage('Topic created successfully');
        setFormContext(hasPendingMaterial ? { ...formContext, topic: newTopic } : { mode: 'none' });
        return newTopic;
      }
    } catch (err) {
      setError(getSaveErrorMessage(err, 'Failed to save topic'));
      console.error(err);
      throw err;
    }
  };

  // Handle topic deletion
  const handleDeleteTopic = async (topic: Topic) => {
    if (confirm(`Are you sure you want to delete "${topic.title}"?`)) {
      try {
        await topicService.deleteTopic(topic.id);
        setCourses(
          courses.map(c => {
            if (c.units) {
              return {
                ...c,
                units: c.units.map(u => {
                  if (u.topics) {
                    return {
                      ...u,
                      topics: u.topics.filter(t => t.id !== topic.id),
                    };
                  }
                  return u;
                }),
              };
            }
            return c;
          })
        );
        setSuccessMessage('Topic deleted successfully');
      } catch (err) {
        setError('Failed to delete topic');
        console.error(err);
      }
    }
  };

  if (loading) {
    return <div className="text-center py-8">Loading Content Management...</div>;
  }

  return (
    <div className="space-y-8">
      {/* Success/Error Messages */}
      {successMessage && (
        <div className="bg-green-100 border border-green-400 text-green-700 px-4 py-3 rounded relative">
          {successMessage}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded flex items-gap-2"
        >
          <AlertCircle className="h-5 w-5 mr-2" />
          {error}
        </div>
      )}

      {/* Forms */}
      {formContext.mode === 'course' && (
        <CourseForm
          course={formContext.course || null}
          canManageCategories
          onSave={handleCreateOrUpdateCourse}
          onCancel={() => setFormContext({ mode: 'none' })}
        />
      )}

      {formContext.mode === 'unit' && formContext.course && (
        <UnitForm
          unit={formContext.unit || null}
          courseId={formContext.course.id}
          courseTitle={formContext.course.title || formContext.course.name}
          onSave={handleCreateOrUpdateUnit}
          onCancel={() => setFormContext({ mode: 'none' })}
        />
      )}

      {formContext.mode === 'topic' && formContext.unit && (
        <TopicForm
          topic={formContext.topic || null}
          courseId={formContext.course?.id || formContext.unit.courseId}
          courseTitle={formContext.course?.title || formContext.course?.name}
          unitId={formContext.unit.id}
          unitTitle={formContext.unit.title || formContext.unit.name}
          onSave={handleCreateOrUpdateTopic}
          onCancel={() => setFormContext({ mode: 'none' })}
        />
      )}

      {/* Course List */}
      {formContext.mode === 'none' && (
        <AdminCourseList
          courses={courses}
          loadingCourseIds={loadingCourseIds}
          onExpandCourse={loadCourseDetails}
          onEdit={course => setFormContext({ mode: 'course', course })}
          onDelete={handleDeleteCourse}
          onAddUnit={course => setFormContext({ mode: 'unit', course })}
          onEditUnit={(unit, courseId) => {
            const course = courses.find(c => c.id === courseId);
            if (course) {
              setFormContext({ mode: 'unit', course, unit });
            }
          }}
          onDeleteUnit={handleDeleteUnit}
          onAddTopic={(unit, courseId) => {
            const course = courses.find(c => c.id === courseId);
            if (course) {
              setFormContext({ mode: 'topic', course, unit });
            }
          }}
          onEditTopic={(topic, unitId, course) => {
            const selectedUnit = course.units?.find(unit => unit.id === unitId);
            if (selectedUnit) {
              setFormContext({ mode: 'topic', course, unit: selectedUnit, topic });
            }
          }}
          onDeleteTopic={handleDeleteTopic}
        />
      )}
      {formContext.mode === 'none' && courseTotalPages > 1 && (
        <nav aria-label="Course management pages" className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">
            Page {coursePage} of {courseTotalPages}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={coursePage <= 1}
              onClick={() => setCoursePage(page => Math.max(1, page - 1))}
            >
              Previous
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={coursePage >= courseTotalPages}
              onClick={() => setCoursePage(page => Math.min(courseTotalPages, page + 1))}
            >
              Next
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
