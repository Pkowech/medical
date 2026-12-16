'use client';

import React, { useState, useEffect } from 'react';
import {
  Target,
  CheckCircle,
  ArrowRight,
  ArrowLeft,
  X,
  AlertCircle,
  Lightbulb,
  Star,
} from 'lucide-react';
import { apiService } from '@/features/auth/services/apiClient';
import { learningGoalsService } from '../../services/learningGoalsService';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { GoalCreationWizardProps, SMARTSuggestions, LearningGoal } from '@/shared/types/learningGoalsInterface';
import { formatDateOnly } from '@/shared/utils/date-only';

type Milestone = {
  id?: string;
  title: string;
  description?: string;
  targetDate?: string;
  targetValue?: number;
  order?: number;
  completed?: boolean;
  completedAt?: string;
};

type GoalResourceType = 'none' | 'course' | 'learningPath';
type GoalResourceOption = { id: string; title: string };

const parseGoalResourceOptions = (
  payload: unknown,
  collectionName: string,
): GoalResourceOption[] => {
  let value = payload;
  for (let depth = 0; depth < 5; depth += 1) {
    if (Array.isArray(value)) {
      return value.map(item => {
        if (!item || typeof item !== 'object') {
          throw new Error(`The ${collectionName} response contained an invalid item.`);
        }
        const record = item as Record<string, unknown>;
        const title = record.title ?? record.name;
        if (typeof record.id !== 'string' || typeof title !== 'string') {
          throw new Error(`The ${collectionName} response contained an item without an ID or title.`);
        }
        return { id: record.id, title };
      });
    }
    if (!value || typeof value !== 'object') break;
    const record = value as Record<string, unknown>;
    value = record[collectionName] ?? record.items ?? record.data;
  }
  throw new Error(`Could not read the ${collectionName} response.`);
};

export const GoalCreationWizard: React.FC<GoalCreationWizardProps> = ({
  isOpen,
  onClose,
  onGoalCreated,
  initialData,
}) => {
  const { user } = useAuth();
  const [currentStep, setCurrentStep] = useState(1);
  const [startImmediately, setStartImmediately] = useState(false);
  const [goalData, setGoalData] = useState({
    title: '',
    description: '',
    type: 'shortTerm',
    category: 'custom',
    priority: 'medium',
    targetCriteria: {
      type: 'numeric',
      targetValue: 0,
      unit: '',
      measurementMethod: '',
    },
    startDate: new Date().toISOString().split('T')[0],
    targetDate: '',
    learningPathId: '',
    courseId: '',
    smartCriteria: {
      specific: '',
      measurable: '',
      achievable: '',
      relevant: '',
      timeBound: '',
    },
    milestones: [] as Milestone[],
    reminderSettings: {
      enabled: true,
      frequency: 'daily' as 'daily' | 'weekly' | 'custom',
      time: '09:00',
      timezone: 'UTC',
      daysOfWeek: [1, 3, 5],
      intervalDays: 3,
    },
    progressTracking: {
      autoTracking: false,
      manualUpdates: true,
      dataSources: [] as string[],
      updateFrequency: 'manual' as 'real_time' | 'daily' | 'weekly' | 'manual',
    },
    dependsOnGoalId: '',
  });

  const [availableGoals, setAvailableGoals] = useState<LearningGoal[]>([]);
  const [availableCourses, setAvailableCourses] = useState<GoalResourceOption[]>([]);
  const [availableLearningPaths, setAvailableLearningPaths] = useState<GoalResourceOption[]>([]);
  const [resourceType, setResourceType] = useState<GoalResourceType>('none');
  const [resourcesLoading, setResourcesLoading] = useState(false);
  const [resourcesError, setResourcesError] = useState('');

  useEffect(() => {
    if (isOpen && initialData) {
      setCurrentStep(1);
      setStartImmediately(false);
      const metadata = initialData.metadata;
      const storedTargetCriteria =
        initialData.targetCriteria ??
        (metadata?.targetCriteria as LearningGoal['targetCriteria'] | undefined);
      const storedMilestones =
        initialData.milestones ??
        (metadata?.milestones as LearningGoal['milestones'] | undefined);
      const storedReminderSettings =
        initialData.reminderSettings ??
        (metadata?.reminderSettings as typeof goalData.reminderSettings | undefined);
      const storedProgressTracking =
        initialData.progressTracking ??
        (metadata?.progressTracking as typeof goalData.progressTracking | undefined);
      const storedSmartCriteria =
        initialData.smartCriteria ??
        (metadata?.smartCriteria as typeof goalData.smartCriteria | undefined);
      const currentCourseId =
        initialData.courseId ??
        initialData.course?.id ??
        (typeof metadata?.courseId === 'string' ? metadata.courseId : '');
      const currentLearningPathId =
        initialData.learningPathId ??
        initialData.learningPath?.id ??
        (typeof metadata?.learningPathId === 'string' ? metadata.learningPathId : '');
      setResourceType(
        currentLearningPathId ? 'learningPath' : currentCourseId ? 'course' : 'none',
      );
      const targetValue = storedTargetCriteria?.targetValue;
      const priority = String(initialData.priority ?? '');
      const normalizedPriority = ['low', 'medium', 'high', 'critical'].includes(priority)
        ? priority
        : ({ 1: 'low', 2: 'medium', 3: 'high' } as Record<string, string>)[priority] || 'medium';
      const toDateInput = (date?: string) => date?.slice(0, 10) || '';

      setGoalData(prev => ({
        ...prev,
        title: initialData.title ?? prev.title,
        description: initialData.description ?? prev.description,
        type: initialData.type ?? prev.type,
        category: initialData.category ?? prev.category,
        courseId: currentCourseId,
        learningPathId: currentLearningPathId,
        priority: normalizedPriority,
        startDate: toDateInput(initialData.startDate) || prev.startDate,
        targetDate: toDateInput(initialData.targetDate) || prev.targetDate,
        targetCriteria: {
          ...prev.targetCriteria,
          ...(storedTargetCriteria || {}),
          targetValue: typeof targetValue === 'string' ? parseFloat(targetValue) : targetValue || 0,
        },
        smartCriteria: {
          ...prev.smartCriteria,
          ...(storedSmartCriteria || {}),
        },
        milestones: (storedMilestones || []).map(milestone => ({
          ...milestone,
          targetDate: toDateInput(milestone.targetDate),
        })),
        reminderSettings: {
          ...prev.reminderSettings,
          ...(storedReminderSettings || {}),
          timezone:
            storedReminderSettings?.timezone ??
            user?.preferences?.timezone ??
            Intl.DateTimeFormat().resolvedOptions().timeZone ??
            'UTC',
        },
        progressTracking: {
          ...prev.progressTracking,
          ...(storedProgressTracking || {}),
        },
        dependsOnGoalId: initialData.dependsOnGoalId ?? prev.dependsOnGoalId,
      }));
    } else if (isOpen) {
      setGoalData(prev => ({
        ...prev,
        reminderSettings: {
          ...prev.reminderSettings,
          timezone:
            user?.preferences?.timezone ??
            Intl.DateTimeFormat().resolvedOptions().timeZone ??
            'UTC',
        },
      }));
    } else {
      resetForm();
    }
  }, [isOpen, initialData, user?.preferences?.timezone]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setResourcesLoading(true);
    setResourcesError('');

    Promise.allSettled([
      apiService.get<unknown>('/courses?status=published&page=1&limit=100'),
      apiService.get<unknown>('/learning-paths?status=published'),
    ]).then(([coursesResult, pathsResult]) => {
      if (!active) return;
      const errors: string[] = [];

      if (coursesResult.status === 'fulfilled') {
        try {
          setAvailableCourses(parseGoalResourceOptions(coursesResult.value.data, 'courses'));
        } catch (error) {
          console.error('Failed to parse available courses for goal linking:', error);
          errors.push('Courses could not be loaded.');
        }
      } else {
        console.error('Failed to load courses for goal linking:', coursesResult.reason);
        errors.push('Courses could not be loaded.');
      }

      if (pathsResult.status === 'fulfilled') {
        try {
          setAvailableLearningPaths(
            parseGoalResourceOptions(pathsResult.value.data, 'learningPaths'),
          );
        } catch (error) {
          console.error('Failed to parse learning paths for goal linking:', error);
          errors.push('Learning paths could not be loaded.');
        }
      } else {
        console.error('Failed to load learning paths for goal linking:', pathsResult.reason);
        errors.push('Learning paths could not be loaded.');
      }

      setResourcesError(errors.join(' '));
      setResourcesLoading(false);
    });

    return () => {
      active = false;
    };
  }, [isOpen]);

  const [smartSuggestions, setSmartSuggestions] = useState<SMARTSuggestions | null>(null);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ [key: string]: string }>({});

  const getErrorMessage = (e: unknown): string => {
    if (e == null) return 'Unknown error';
    if (typeof e === 'string') return e;
    if (typeof e === 'object' && e !== null) {
      const obj = e as any;
      // Check for nested error messages from backend response
      if (obj.response?.data?.message) return obj.response.data.message;
      if (obj.data?.message) return obj.data.message;
      if (obj.message) return obj.message;
    }
    try {
      return JSON.stringify(e);
    } catch {
      return 'An unexpected error occurred';
    }
  };

  const steps = [
    { id: 1, title: 'Goal Basics', description: 'Define your goal' },
    { id: 2, title: 'SMART Criteria', description: 'Make it specific and measurable' },
    { id: 3, title: 'Timeline & Milestones', description: 'Set deadlines and checkpoints' },
    { id: 4, title: 'Tracking & Reminders', description: 'Configure progress tracking' },
    {
      id: 5,
      title: initialData?.id ? 'Review & Save' : 'Review & Create',
      description: 'Confirm your goal',
    },
  ];

  useEffect(() => {
    if (currentStep === 2 && goalData.title && goalData.category) {
      generateSMARTSuggestions();
    }
  }, [currentStep, goalData.title, goalData.category]);

  const generateSMARTSuggestions = async () => {
    try {
      const suggestions = await learningGoalsService.getSmartSuggestions({
        title: goalData.title,
        category: goalData.category,
        targetCriteria: goalData.targetCriteria,
      });
      setSmartSuggestions(suggestions);
      setGoalData(prev => ({
        ...prev,
        smartCriteria: suggestions,
      }));
    } catch (error) {
      console.error('Error generating SMART suggestions:', error);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchAvailableGoals();
    }
  }, [isOpen]);

  const fetchAvailableGoals = async () => {
    try {
      const data = await learningGoalsService.getGoals({ status: 'active' });
      // Filter out current goal if editing
      setAvailableGoals(
        (data as unknown as LearningGoal[]).filter(g => g.id !== initialData?.id),
      );
    } catch (error) {
      console.error('Error fetching available goals for dependencies:', error);
    }
  };

  const validateStep = (step: number): boolean => {
    const newErrors: { [key: string]: string } = {};

    switch (step) {
      case 1:
        if (!goalData.title.trim()) newErrors.title = 'Title is required';
        if (!goalData.description.trim()) newErrors.description = 'Description is required';
        if (!initialData?.id && !goalData.targetCriteria.targetValue)
          newErrors.targetValue = 'Target value is required';
        break;

      case 2:
        if (!initialData?.id) {
          if (!goalData.smartCriteria.specific.trim())
            newErrors.specific = 'Specific criteria is required';
          if (!goalData.smartCriteria.measurable.trim())
            newErrors.measurable = 'Measurable criteria is required';
        }
        break;

      case 3:
        if (!goalData.targetDate) newErrors.targetDate = 'Target date is required';
        if (
          goalData.targetDate &&
          goalData.targetDate <= goalData.startDate
        ) {
          newErrors.targetDate = 'Target date must be after start date';
        }
        break;

      case 4:
        if (
          goalData.reminderSettings.enabled &&
          goalData.reminderSettings.frequency === 'weekly' &&
          !goalData.reminderSettings.daysOfWeek?.length
        ) {
          newErrors.reminders = 'Select at least one reminder day';
        }
        if (
          goalData.reminderSettings.enabled &&
          goalData.reminderSettings.frequency === 'custom' &&
          (!Number.isInteger(goalData.reminderSettings.intervalDays) ||
            Number(goalData.reminderSettings.intervalDays) < 1 ||
            Number(goalData.reminderSettings.intervalDays) > 365)
        ) {
          newErrors.reminders = 'Choose a reminder interval from 1 to 365 days';
        }
        break;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const nextStep = () => {
    if (validateStep(currentStep)) {
      setCurrentStep(prev => Math.min(prev + 1, steps.length));
    }
  };

  const prevStep = () => {
    setCurrentStep(prev => Math.max(prev - 1, 1));
  };

  const saveGoal = async () => {
    if (!validateStep(currentStep)) return;

    try {
      setLoading(true);
      // Strip empty strings for optional FK fields so Prisma doesn't reject them
      const orUndefined = (v?: string) => (v && v.trim() !== '' ? v : undefined);
      const payload = {
        ...goalData,
        startDate: `${goalData.startDate}T00:00:00.000Z`,
        targetDate: `${goalData.targetDate}T00:00:00.000Z`,
        courseId:
          resourceType === 'course' && goalData.courseId
            ? goalData.courseId
            : initialData?.id
              ? null
              : undefined,
        learningPathId:
          resourceType === 'learningPath' && goalData.learningPathId
            ? goalData.learningPathId
            : initialData?.id
              ? null
              : undefined,
        dependsOnGoalId: orUndefined(goalData.dependsOnGoalId),
      };
      if (initialData?.id) {
        const updatePayload = { ...payload };
        if (goalData.category === initialData.category) {
          Reflect.deleteProperty(updatePayload, 'category');
        }
        if (goalData.type === initialData.type) {
          Reflect.deleteProperty(updatePayload, 'type');
        }
        await learningGoalsService.updateGoal(initialData.id, updatePayload);
        onGoalCreated();
      } else {
        const status = startImmediately ? 'active' : 'planned';
        await learningGoalsService.createGoal({
          ...payload,
          status,
        });
        onGoalCreated(status);
      }

      onClose();
      resetForm();
    } catch (err: unknown) {
      const message = getErrorMessage(err) || `Failed to ${initialData?.id ? 'update' : 'create'} goal`;
      setErrors({ general: message });
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setCurrentStep(1);
    setStartImmediately(false);
    setGoalData({
      title: '',
      description: '',
      type: 'shortTerm',
      category: 'custom',
      priority: 'medium',
      targetCriteria: {
        type: 'numeric',
        targetValue: 0,
        unit: '',
        measurementMethod: '',
      },
      startDate: new Date().toISOString().split('T')[0],
      targetDate: '',
      learningPathId: '',
      courseId: '',
      smartCriteria: {
        specific: '',
        measurable: '',
        achievable: '',
        relevant: '',
        timeBound: '',
      },
      milestones: [] as Milestone[],
      reminderSettings: {
        enabled: true,
        frequency: 'daily' as const,
        time: '09:00',
        timezone: 'UTC',
        daysOfWeek: [1, 3, 5],
        intervalDays: 3,
      },
      progressTracking: {
        autoTracking: false,
        manualUpdates: true,
        dataSources: [] as string[],
        updateFrequency: 'manual' as const,
      },
      dependsOnGoalId: '',
    });
    setResourceType('none');
    setErrors({});
    setSmartSuggestions(null);
  };

  const addMilestone = () => {
    const newMilestone = {
      title: '',
      description: '',
      targetDate: goalData.targetDate || goalData.startDate,
      targetValue: goalData.targetCriteria.targetValue / 2,
      order: goalData.milestones.length,
    };
    setGoalData(prev => ({
      ...prev,
      milestones: [...prev.milestones, newMilestone],
    }));
  };

  const updateMilestone = (index: number, field: keyof Milestone, value: Milestone[keyof Milestone]) => {
    setGoalData(prev => ({
      ...prev,
      milestones: prev.milestones.map((milestone, i) =>
        i === index ? { ...milestone, [field]: value } : milestone
      ),
    }));
  };

  const removeMilestone = (index: number) => {
    setGoalData(prev => ({
      ...prev,
      milestones: prev.milestones.filter((_, i) => i !== index),
    }));
  };

  const selectedResourceId =
    resourceType === 'course'
      ? goalData.courseId
      : resourceType === 'learningPath'
        ? goalData.learningPathId
        : '';
  const resourceOptions =
    resourceType === 'course' ? availableCourses : availableLearningPaths;
  const currentResourceTitle =
    resourceType === 'course'
      ? initialData?.course?.title
      : initialData?.learningPath?.title;
  const optionsWithCurrentResource =
    selectedResourceId && !resourceOptions.some(option => option.id === selectedResourceId)
      ? [...resourceOptions, {
          id: selectedResourceId,
          title: currentResourceTitle || `Current ${resourceType === 'course' ? 'course' : 'learning path'}`,
        }]
      : resourceOptions;

  const renderStep1 = () => (
    <div className="space-y-6">
      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-2">Goal Title *</label>
        <input
          type="text"
          value={goalData.title}
          onChange={e => setGoalData(prev => ({ ...prev, title: e.target.value }))}
          className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
            errors.title ? 'border-red-300' : 'border-border'
          }`}
          placeholder="e.g., Complete USMLE Step 1 preparation"
        />
        {errors.title && <p className="text-red-600 text-sm mt-1">{errors.title}</p>}
      </div>

      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-2">Description *</label>
        <textarea
          value={goalData.description}
          onChange={e => setGoalData(prev => ({ ...prev, description: e.target.value }))}
          rows={3}
          className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
            errors.description ? 'border-red-300' : 'border-border'
          }`}
          placeholder="Describe what you want to achieve and why it's important"
        />
        {errors.description && <p className="text-red-600 text-sm mt-1">{errors.description}</p>}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Category</label>
          <select
            value={goalData.category}
            onChange={e => setGoalData(prev => ({ ...prev, category: e.target.value }))}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            title="Goal Category"
          >
            {![
              'study_time',
              'course_completion',
              'assessment_score',
              'skill_mastery',
              'streak_maintenance',
              'learning_path',
              'personal',
              'academic',
              'professional',
              'custom',
            ].includes(goalData.category) && (
              <option value={goalData.category}>
                {goalData.category.replaceAll('_', ' ')}
              </option>
            )}
            <option value="study_time">Study Time</option>
            <option value="course_completion">Course Completion</option>
            <option value="assessment_score">Assessment Score</option>
            <option value="skill_mastery">Skill Mastery</option>
            <option value="streak_maintenance">Streak Maintenance</option>
            <option value="learning_path">Learning Path</option>
            <option value="personal">Personal</option>
            <option value="academic">Academic</option>
            <option value="professional">Professional</option>
            <option value="custom">Custom</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Priority</label>
          <select
            value={goalData.priority}
            onChange={e => setGoalData(prev => ({ ...prev, priority: e.target.value }))}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            title="Goal Priority"
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Goal Type</label>
          <select
            value={goalData.type}
            onChange={e => setGoalData(prev => ({ ...prev, type: e.target.value }))}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            title="Goal Type"
          >
            {!['shortTerm', 'longTerm', 'recurring', 'custom'].includes(goalData.type) && (
              <option value={goalData.type}>{goalData.type}</option>
            )}
            <option value="shortTerm">Short-Term</option>
            <option value="longTerm">Long-Term</option>
            <option value="recurring">Recurring</option>
            <option value="custom">Custom</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">
            Attach to a course or learning path
          </label>
          <select
            value={resourceType}
            onChange={event => {
              setResourceType(event.target.value as GoalResourceType);
              setGoalData(prev => ({ ...prev, courseId: '', learningPathId: '' }));
            }}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          >
            <option value="none">No linked resource</option>
            <option value="course">Course</option>
            <option value="learningPath">Learning path</option>
          </select>
        </div>
        {resourceType !== 'none' && (
          <div>
            <label className="block text-sm font-medium text-muted-foreground mb-2">
              {resourceType === 'course' ? 'Course' : 'Learning path'}
            </label>
            <select
              value={selectedResourceId}
              onChange={event => {
                const id = event.target.value;
                setGoalData(prev => ({
                  ...prev,
                  courseId: resourceType === 'course' ? id : '',
                  learningPathId: resourceType === 'learningPath' ? id : '',
                }));
              }}
              disabled={resourcesLoading}
              className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-60"
            >
              <option value="">
                {resourcesLoading
                  ? 'Loading…'
                  : `Select a ${resourceType === 'course' ? 'course' : 'learning path'}`}
              </option>
              {optionsWithCurrentResource.map(option => (
                <option key={option.id} value={option.id}>{option.title}</option>
              ))}
            </select>
          </div>
        )}
        {resourcesError && resourceType !== 'none' && (
          <p role="alert" className="text-sm text-destructive md:col-span-2">
            {resourcesError} You can still save the goal without a linked resource.
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Target Value *</label>
          <input
            type="number"
            value={goalData.targetCriteria.targetValue}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                targetCriteria: {
                  ...prev.targetCriteria,
                  targetValue: parseFloat(e.target.value) || 0,
                },
              }))
            }
            className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
              errors.targetValue ? 'border-red-300' : 'border-border'
            }`}
            placeholder="100"
          />
          {errors.targetValue && (
            <p className="text-red-600 text-sm mt-1">{errors.targetValue}</p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Unit</label>
          <input
            type="text"
            value={goalData.targetCriteria.unit}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                targetCriteria: { ...prev.targetCriteria, unit: e.target.value },
              }))
            }
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            placeholder="hours, points, %"
            title="Unit of Measurement"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Measurement Type</label>
          <select
            value={goalData.targetCriteria.type}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                targetCriteria: { ...prev.targetCriteria, type: e.target.value },
              }))
            }
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            title="Measurement Type"
          >
            <option value="numeric">Numeric</option>
            <option value="percentage">Percentage</option>
            <option value="boolean">Yes/No</option>
            <option value="completion">Completion</option>
            <option value="score">Score</option>
          </select>
        </div>
      </div>
    </div>
  );

  const renderStep2 = () => (
    <div className="space-y-6">
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-6">
        <div className="flex items-start space-x-3">
          <Lightbulb className="w-5 h-5 text-blue-600 mt-0.5" />
          <div>
            <h4 className="font-medium text-blue-900 mb-1">SMART Goal Framework</h4>
            <p className="text-blue-800 text-sm">
              Make your goal Specific, Measurable, Achievable, Relevant, and Time-bound for better
              success.
            </p>
          </div>
        </div>
      </div>

      {smartSuggestions && (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 mb-6">
          <div className="flex items-start space-x-3">
            <Star className="w-5 h-5 text-green-600 mt-0.5" />
            <div>
              <h4 className="font-medium text-green-900 mb-1">AI Suggestions Generated</h4>
              <p className="text-green-800 text-sm">
                We've generated SMART criteria suggestions based on your goal. Feel free to
                customize them.
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">
            Specific - What exactly will you accomplish? *
          </label>
          <textarea
            value={goalData.smartCriteria.specific}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                smartCriteria: { ...prev.smartCriteria, specific: e.target.value },
              }))
            }
            rows={2}
            className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
              errors.specific ? 'border-red-300' : 'border-border'
            }`}
            placeholder="Be specific about what you want to achieve"
          />
          {errors.specific && <p className="text-red-600 text-sm mt-1">{errors.specific}</p>}
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">
            Measurable - How will you measure progress? *
          </label>
          <textarea
            value={goalData.smartCriteria.measurable}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                smartCriteria: { ...prev.smartCriteria, measurable: e.target.value },
              }))
            }
            rows={2}
            className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
              errors.measurable ? 'border-red-300' : 'border-border'
            }`}
            placeholder="Define how you'll track and measure success"
          />
          {errors.measurable && <p className="text-red-600 text-sm mt-1">{errors.measurable}</p>}
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">
            Achievable - Is this goal realistic?
          </label>
          <textarea
            value={goalData.smartCriteria.achievable}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                smartCriteria: { ...prev.smartCriteria, achievable: e.target.value },
              }))
            }
            rows={2}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            placeholder="Explain why this goal is achievable for you"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">
            Relevant - Why is this goal important?
          </label>
          <textarea
            value={goalData.smartCriteria.relevant}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                smartCriteria: { ...prev.smartCriteria, relevant: e.target.value },
              }))
            }
            rows={2}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            placeholder="Connect this goal to your broader objectives"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">
            Time-bound - When will you complete this?
          </label>
          <textarea
            value={goalData.smartCriteria.timeBound}
            onChange={e =>
              setGoalData(prev => ({
                ...prev,
                smartCriteria: { ...prev.smartCriteria, timeBound: e.target.value },
              }))
            }
            rows={2}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            placeholder="Set a specific deadline and timeline"
          />
        </div>
      </div>
    </div>
  );

  const renderStep3 = () => (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Start Date</label>
          <input
            type="date"
            value={goalData.startDate}
            onChange={e => setGoalData(prev => ({ ...prev, startDate: e.target.value }))}
            className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            title="Goal Start Date"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-muted-foreground mb-2">Target Date *</label>
          <input
            type="date"
            value={goalData.targetDate}
            onChange={e => setGoalData(prev => ({ ...prev, targetDate: e.target.value }))}
            className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent ${
              errors.targetDate ? 'border-red-300' : 'border-border'
            }`}
            title="Goal Target Date"
          />
          {errors.targetDate && <p className="text-red-600 text-sm mt-1">{errors.targetDate}</p>}
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-2">Pre-requisite (Depends On)</label>
        <select
          value={goalData.dependsOnGoalId}
          onChange={e => setGoalData(prev => ({ ...prev, dependsOnGoalId: e.target.value }))}
          className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          title="Dependency Goal"
        >
          <option value="">None (Independent)</option>
          {availableGoals.map(g => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground mt-1">
          Blocking logic and deadline cascading will apply if a pre-requisite is selected.
        </p>
      </div>

      <div>
        <div className="flex items-center justify-between mb-4">
          <h4 className="text-lg font-medium text-foreground">Milestones</h4>
          <button
            type="button"
            onClick={addMilestone}
            className="text-blue-600 hover:text-blue-700 text-sm font-medium"
          >
            + Add Milestone
          </button>
        </div>

        {goalData.milestones.length === 0 ? (
          <div className="text-center py-8 bg-background rounded-lg">
            <Target className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
            <p className="text-muted-foreground text-sm">
              Add milestones to break your goal into smaller, manageable steps
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {goalData.milestones.map((milestone, index) => (
              <div key={index} className="border border-border rounded-lg p-4">
                <div className="flex items-start justify-between mb-3">
                  <h5 className="font-medium text-foreground">Milestone {index + 1}</h5>
                  <button
                    type="button"
                    onClick={() => removeMilestone(index)}
                    className="text-red-600 hover:text-red-700"
                    aria-label="Remove milestone"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-muted-foreground mb-1">Title</label>
                    <input
                      type="text"
                      value={milestone.title}
                      onChange={e => updateMilestone(index, 'title', e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      placeholder="Milestone title"
                      title="Milestone Title"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-muted-foreground mb-1">
                      Target Date
                    </label>
                    <input
                      type="date"
                      value={milestone.targetDate}
                      onChange={e => updateMilestone(index, 'targetDate', e.target.value)}
                      className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      title="Milestone Target Date"
                    />
                  </div>
                </div>

                <div className="mt-3">
                  <label className="block text-sm font-medium text-muted-foreground mb-1">
                    Target Value
                  </label>
                  <input
                    type="number"
                    value={milestone.targetValue}
                    onChange={e =>
                      updateMilestone(index, 'targetValue', parseFloat(e.target.value) || 0)
                    }
                    className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                    placeholder="Target value for this milestone"
                    title="Milestone Target Value"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const renderStep4 = () => (
    <div className="space-y-6">
      <div>
        <h4 className="text-lg font-medium text-foreground mb-4">Progress Tracking</h4>

        <div className="space-y-4">
          <div className="flex items-center space-x-3">
            <input
              type="checkbox"
              id="manualUpdates"
              checked={goalData.progressTracking.manualUpdates}
              onChange={e =>
                setGoalData(prev => ({
                  ...prev,
                  progressTracking: {
                    ...prev.progressTracking,
                    manualUpdates: e.target.checked,
                  },
                }))
              }
              className="rounded border-border text-blue-600 focus:ring-blue-500"
            />
            <label htmlFor="manualUpdates" className="text-sm font-medium text-muted-foreground">
              Allow manual progress updates
            </label>
          </div>

          <div className="flex items-center space-x-3">
            <input
              type="checkbox"
              id="autoTracking"
              checked={goalData.progressTracking.autoTracking}
              onChange={e =>
                setGoalData(prev => ({
                  ...prev,
                  progressTracking: { ...prev.progressTracking, autoTracking: e.target.checked },
                }))
              }
              className="rounded border-border text-blue-600 focus:ring-blue-500"
            />
            <label htmlFor="autoTracking" className="text-sm font-medium text-muted-foreground">
              Enable automatic progress tracking (when possible)
            </label>
          </div>
        </div>
      </div>

      <div>
        <h4 className="text-lg font-medium text-foreground mb-4">Reminders</h4>
        {errors.reminders && (
          <p role="alert" className="mb-3 text-sm text-red-600">
            {errors.reminders}
          </p>
        )}

        <div className="space-y-4">
          <div className="flex items-center space-x-3">
            <input
              type="checkbox"
              id="remindersEnabled"
              checked={goalData.reminderSettings.enabled}
              onChange={e =>
                setGoalData(prev => ({
                  ...prev,
                  reminderSettings: { ...prev.reminderSettings, enabled: e.target.checked },
                }))
              }
              className="rounded border-border text-blue-600 focus:ring-blue-500"
            />
            <label htmlFor="remindersEnabled" className="text-sm font-medium text-muted-foreground">
              Enable goal reminders
            </label>
          </div>

          {goalData.reminderSettings.enabled && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 ml-6">
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-2">Frequency</label>
                <select
                  value={goalData.reminderSettings.frequency}
                  onChange={e =>
                    setGoalData(prev => ({
                      ...prev,
                      reminderSettings: {
                        ...prev.reminderSettings,
                        frequency: e.target.value as typeof prev.reminderSettings.frequency,
                      },
                    }))
                  }
                  className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  title="Reminder Frequency"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="custom">Custom</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-2">Time</label>
                <input
                  type="time"
                  value={goalData.reminderSettings.time}
                  onChange={e =>
                    setGoalData(prev => ({
                      ...prev,
                      reminderSettings: { ...prev.reminderSettings, time: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 border border-border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  title="Reminder Time"
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Uses {goalData.reminderSettings.timezone || 'UTC'}.
                </p>
              </div>
              {goalData.reminderSettings.frequency === 'weekly' && (
                <fieldset className="md:col-span-2">
                  <legend className="mb-2 text-sm font-medium text-muted-foreground">
                    Remind me on
                  </legend>
                  <div className="flex flex-wrap gap-3">
                    {[
                      ['Sun', 0],
                      ['Mon', 1],
                      ['Tue', 2],
                      ['Wed', 3],
                      ['Thu', 4],
                      ['Fri', 5],
                      ['Sat', 6],
                    ].map(([label, day]) => (
                      <label key={day} className="inline-flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={goalData.reminderSettings.daysOfWeek?.includes(Number(day)) ?? false}
                          onChange={event =>
                            setGoalData(prev => {
                              const days = new Set(prev.reminderSettings.daysOfWeek ?? []);
                              if (event.target.checked) days.add(Number(day));
                              else days.delete(Number(day));
                              return {
                                ...prev,
                                reminderSettings: {
                                  ...prev.reminderSettings,
                                  daysOfWeek: Array.from(days).sort((a, b) => a - b),
                                },
                              };
                            })
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {goalData.reminderSettings.frequency === 'custom' && (
                <div>
                  <label className="block text-sm font-medium text-muted-foreground mb-2">
                    Repeat every
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={365}
                      required
                      value={goalData.reminderSettings.intervalDays ?? 3}
                      onChange={event =>
                        setGoalData(prev => ({
                          ...prev,
                          reminderSettings: {
                            ...prev.reminderSettings,
                            intervalDays: Number(event.target.value),
                          },
                        }))
                      }
                      className="w-24 rounded-lg border border-border px-3 py-2"
                    />
                    <span className="text-sm text-muted-foreground">days</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const renderStep5 = () => (
    <div className="space-y-6">
      <div className="bg-background rounded-lg p-6">
        <h4 className="text-lg font-medium text-foreground mb-4">Goal Summary</h4>

        <div className="space-y-4">
          <div>
            <h5 className="font-medium text-muted-foreground">Title</h5>
            <p className="text-foreground">{goalData.title}</p>
          </div>

          <div>
            <h5 className="font-medium text-muted-foreground">Description</h5>
            <p className="text-foreground">{goalData.description}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <h5 className="font-medium text-muted-foreground">Target</h5>
              <p className="text-foreground">
                {goalData.targetCriteria.targetValue} {goalData.targetCriteria.unit}
              </p>
            </div>

            <div>
              <h5 className="font-medium text-muted-foreground">Deadline</h5>
              <p className="text-foreground">{formatDateOnly(goalData.targetDate)}</p>
            </div>
          </div>

          <div>
            <h5 className="font-medium text-muted-foreground">Priority</h5>
            <span
              className={`inline-block px-2 py-1 rounded-full text-xs font-medium ${
                goalData.priority === 'critical'
                  ? 'bg-red-100 text-red-800'
                  : goalData.priority === 'high'
                    ? 'bg-orange-100 text-orange-800'
                    : goalData.priority === 'medium'
                      ? 'bg-yellow-100 text-yellow-800'
                      : 'bg-green-100 text-green-800'
              }`}
            >
              {goalData.priority}
            </span>
          </div>

          {goalData.milestones.length > 0 && (
            <div>
              <h5 className="font-medium text-muted-foreground">Milestones</h5>
              <ul className="list-disc list-inside text-foreground space-y-1">
                {goalData.milestones.map((milestone, index) => (
                  <li key={index}>{milestone.title}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {!initialData?.id && (
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-foreground">
            When should this goal begin?
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-4 has-[:checked]:border-indigo-500 has-[:checked]:bg-indigo-50/60 dark:has-[:checked]:bg-indigo-950/20">
              <input
                type="radio"
                name="goal-start-timing"
                checked={!startImmediately}
                onChange={() => setStartImmediately(false)}
                className="mt-1 accent-indigo-600"
              />
              <span>
                <span className="block text-sm font-medium text-foreground">Plan for later</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  Save as planned; start it when you are ready.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-4 has-[:checked]:border-indigo-500 has-[:checked]:bg-indigo-50/60 dark:has-[:checked]:bg-indigo-950/20">
              <input
                type="radio"
                name="goal-start-timing"
                checked={startImmediately}
                onChange={() => setStartImmediately(true)}
                className="mt-1 accent-indigo-600"
              />
              <span>
                <span className="block text-sm font-medium text-foreground">Start now</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  Add this goal to your active goals.
                </span>
              </span>
            </label>
          </div>
        </fieldset>
      )}

      {errors.general && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <div className="flex items-start space-x-3">
            <AlertCircle className="w-5 h-5 text-red-600 mt-0.5" />
            <p className="text-red-800">{errors.general}</p>
          </div>
        </div>
      )}
    </div>
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex items-center justify-center min-h-screen px-4 pt-4 pb-20 text-center sm:block sm:p-0">
        <div
          className="fixed inset-0 transition-opacity bg-gray-500 bg-opacity-75"
          onClick={onClose}
        />

        <div className="relative z-10 inline-block w-full max-w-4xl p-6 my-8 overflow-hidden text-left align-middle transition-all transform bg-card shadow-xl rounded-2xl">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-bold text-foreground">
              {initialData?.id ? 'Edit Learning Goal' : 'Create Learning Goal'}
            </h2>
            <button
              onClick={onClose}
              className="p-2 text-muted-foreground hover:text-muted-foreground transition-colors"
              aria-label="Close goal creation wizard"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Progress indicator */}
          <div className="mb-8">
            <div className="flex items-center justify-between">
              {steps.map((step, index) => (
                <div key={step.id} className="flex items-center">
                  <div
                    className={`flex items-center justify-center w-8 h-8 rounded-full border-2 ${
                      currentStep >= step.id
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-border text-muted-foreground'
                    }`}
                  >
                    {currentStep > step.id ? (
                      <CheckCircle className="w-5 h-5" />
                    ) : (
                      <span className="text-sm font-medium">{step.id}</span>
                    )}
                  </div>
                  {index < steps.length - 1 && (
                    <div
                      className={`w-16 h-0.5 mx-2 ${
                        currentStep > step.id ? 'bg-blue-600' : 'bg-secondary'
                      }`}
                    />
                  )}
                </div>
              ))}
            </div>
            <div className="mt-2">
              <h3 className="text-lg font-medium text-foreground">{steps[currentStep - 1].title}</h3>
              <p className="text-sm text-muted-foreground">{steps[currentStep - 1].description}</p>
            </div>
          </div>

          {/* Step content */}
          <div className="mb-8">
            {currentStep === 1 && renderStep1()}
            {currentStep === 2 && renderStep2()}
            {currentStep === 3 && renderStep3()}
            {currentStep === 4 && renderStep4()}
            {currentStep === 5 && renderStep5()}
          </div>

          {/* Navigation buttons */}
          <div className="flex items-center justify-between">
            <button
              onClick={prevStep}
              disabled={currentStep === 1}
              className={`flex items-center space-x-2 px-4 py-2 rounded-lg transition-colors ${
                currentStep === 1
                  ? 'text-muted-foreground cursor-not-allowed'
                  : 'text-muted-foreground hover:text-muted-foreground'
              }`}
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <div className="flex space-x-3">
              <button
                onClick={onClose}
                className="px-4 py-2 text-muted-foreground hover:text-muted-foreground transition-colors"
              >
                Cancel
              </button>

              {currentStep < steps.length ? (
                <button
                  onClick={nextStep}
                  className="flex items-center space-x-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors"
                >
                  <span>Next</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  onClick={saveGoal}
                  disabled={loading}
                  className="flex items-center space-x-2 bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50"
                >
                  {loading ? (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" />
                  ) : (
                    <CheckCircle className="w-4 h-4" />
                  )}
                  <span>
                    {initialData?.id
                      ? 'Save Changes'
                      : startImmediately
                        ? 'Create & Start'
                        : 'Save as Planned'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
