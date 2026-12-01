import { apiService } from '@/features/auth/services/apiClient';

export interface CompleteOnboardingPayload {
  healthcareField: string;
  careerStage: string;
  progressionStage?: string;
  programmeId?: string;
  institutionId?: string;
  jurisdiction?: string;
  targetExamId?: string;
  studyYear?: number;
  yearOfExperience?: number;
  specialization?: string;
  institution?: string | null;
  targetExam?: string | null;
  focusTopics?: string[];
  dailyGoalMinutes?: number;
}

export interface StarterPathItem {
  id: string;
  title: string;
  description: string | null;
  difficulty: string;
  estimatedDurationWeeks: number | null;
  estimatedHoursPerWeek?: number | null;
  specialization: string | null;
  targetCareerStages?: string[];
  /** LearningPathType: STANDARD_STUDY | EXAM_BLUEPRINT | CLINICAL_COMPETENCY */
  pathType?: string;
  category?: { name: string } | null;
}

export interface OnboardingStatusResponse {
  isCompleted: boolean;
  completionPercentage: number;
  profile?: {
    healthcareField?: string | null;
    careerStage?: string | null;
    progressionStage?: string | null;
    programmeId?: string | null;
    institutionId?: string | null;
    jurisdiction?: string | null;
    studyYear?: number | null;
    yearOfExperience?: number | null;
    specialization?: string | null;
    institution?: string | null;
    targetExam?: string | null;
    dailyGoalMinutes?: number | null;
    focusTopics?: string[];
  };
  suggestedStarterPaths?: StarterPathItem[];
}

class OnboardingService {
  async getStatus(): Promise<OnboardingStatusResponse> {
    const res = await apiService.get<OnboardingStatusResponse | { data: OnboardingStatusResponse }>('/onboarding/status');
    const data = res.data;
    if (data && typeof data === 'object' && 'data' in data && data.data) {
      return data.data as OnboardingStatusResponse;
    }
    return data as OnboardingStatusResponse;
  }

  async complete(payload: CompleteOnboardingPayload): Promise<OnboardingStatusResponse> {
    const res = await apiService.post<OnboardingStatusResponse | { data: OnboardingStatusResponse }>('/onboarding/complete', payload);
    const data = res.data;
    if (data && typeof data === 'object' && 'data' in data && data.data) {
      return data.data as OnboardingStatusResponse;
    }
    return data as OnboardingStatusResponse;
  }

  async getStarterPaths(
    field?: string,
    specialization?: string,
    careerStage?: string,
    targetExam?: string,
  ): Promise<StarterPathItem[]> {
    const params = new URLSearchParams();
    if (field) params.append('field', field);
    if (specialization) params.append('specialization', specialization);
    if (careerStage) params.append('careerStage', careerStage);
    if (targetExam) params.append('targetExam', targetExam);
    const res = await apiService.get<StarterPathItem[] | { data: StarterPathItem[] }>(`/onboarding/starter-paths?${params}`);
    const data = res.data;
    if (data && typeof data === 'object' && 'data' in data && Array.isArray(data.data)) {
      return data.data;
    }
    return Array.isArray(data) ? data : [];
  }
}

export const onboardingService = new OnboardingService();
