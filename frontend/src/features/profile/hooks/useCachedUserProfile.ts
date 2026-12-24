import { useQuery } from '@tanstack/react-query';
import { userService } from '@/features/profile/services/userService';
import type { UserProfileResponse } from '@/shared/types/profileInterface';

const PROFILE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface ProfileIdentity {
  id: string;
  email?: string | null;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  profileImage?: string | null;
  avatar?: string | null;
  image?: string | null;
  careerStage?: UserProfileResponse['careerStage'];
  healthcareField?: string | null;
  studyYear?: number | null;
  specialization?: string | null;
  yearOfExperience?: number | null;
  isActive?: boolean;
  isEmailVerified?: boolean;
  totalCourses?: number;
  completedCourses?: number;
  role?: string;
  permissions?: string[];
}

function getSessionProfile(user: ProfileIdentity): UserProfileResponse {
  return {
    id: user.id,
    email: user.email || '',
    username: user.username || undefined,
    firstName: user.firstName || undefined,
    lastName: user.lastName || undefined,
    profileImage: user.profileImage || user.avatar || user.image || undefined,
    careerStage: user.careerStage,
    healthcareField: user.healthcareField,
    studyYear: user.studyYear,
    specialization: user.specialization,
    yearOfExperience: user.yearOfExperience,
    isActive: user.isActive ?? true,
    isEmailVerified: user.isEmailVerified ?? false,
    twoFactorEnabled: false,
    streakDays: 0,
    totalCourses: user.totalCourses ?? 0,
    stats: {
      coursesEnrolled: user.totalCourses ?? 0,
      coursesCompleted: user.completedCourses ?? 0,
      totalStudyTime: 0,
      averageScore: 0,
      badges: 0,
      points: 0,
      level: null,
      currentStreak: 0,
    },
    recentActivity: [],
    analyticsAvailable: false,
    role: user.role,
    permissions: user.permissions,
  };
}

export function useCachedUserProfile(user: ProfileIdentity | undefined) {
  const query = useQuery({
    queryKey: ['user-profile', user?.id],
    queryFn: () => userService.getMyProfile(),
    enabled: Boolean(user?.id),
    staleTime: 5 * 60 * 1000,
    gcTime: PROFILE_CACHE_MAX_AGE_MS,
    initialData: user ? () => getSessionProfile(user) : undefined,
    initialDataUpdatedAt: 0,
    meta: { persist: Boolean(user?.id) },
  });

  const errorStatus = (query.error as { status?: number } | null)?.status;
  const isAuthorizationError =
    query.isError && (errorStatus === 401 || errorStatus === 403);

  return {
    ...query,
    data: isAuthorizationError && user ? getSessionProfile(user) : query.data,
    isAuthorizationError,
  };
}
