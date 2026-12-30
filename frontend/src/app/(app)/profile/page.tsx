'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { Button } from '@/shared/components/ui/button';
import {
  User,
  Edit,
  Award,
  Clock,
  Settings,
  BookOpen,
  TrendingUp,
  Target,
  LogOut,
  Loader2,
} from 'lucide-react';
import useRequireAuth from '@/features/auth/hooks/useRequireAuth'; // Keep this for session management
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useCachedUserProfile } from '@/features/profile/hooks/useCachedUserProfile';
import { useRouter } from 'next/navigation';
import { ProfileCompletenessBar } from '@/features/profile/components/ProfileCompletenessBar';
import type { LocalUserProfile } from '@/shared/types/profileInterface';
import { healthcareFieldLabel } from '@/shared/utils/healthcareProfile';
import { useToast } from '@/shared/components/ui/use-toast';

export default function ProfilePage() {
  const { isLoading, session } = useRequireAuth();
  const { logout } = useAuth();
  const { toast } = useToast();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const {
    data: userProfile,
    isError: profileRefreshFailed,
    isAuthorizationError,
  } = useCachedUserProfile(session?.user);
  const profile: LocalUserProfile = {
    id: userProfile?.id,
    username: userProfile?.username || session?.user?.username || '',
    firstName: userProfile?.firstName || session?.user?.firstName || '',
    lastName: userProfile?.lastName || session?.user?.lastName || '',
    email: userProfile?.email || session?.user?.email || '',
    phoneNumber: userProfile?.phoneNumber || '',
    bio: userProfile?.bio || '',
    location: userProfile?.location || '',
    careerStage: userProfile?.careerStage || '',
    healthcareField: userProfile?.healthcareField || '',
    studyYear: userProfile?.studyYear ?? null,
    specialization: userProfile?.specialization || '',
    yearOfExperience: userProfile?.yearOfExperience ?? null,
    profileImage: userProfile?.profileImage || session?.user?.image || undefined,
    coursesEnrolled: userProfile?.stats?.coursesEnrolled ?? 0,
    coursesCompleted: userProfile?.stats?.coursesCompleted ?? 0,
    totalStudyTime: userProfile?.stats?.totalStudyTime ?? 0,
    averageScore: userProfile?.stats?.averageScore ?? 0,
  };
  const profileAnalyticsAvailable = userProfile?.analyticsAvailable ?? false;
  const profileError = isAuthorizationError
    ? 'Your profile could not be verified. Showing only the identity information available in your session.'
    : profileRefreshFailed
      ? 'Showing saved profile information. It may be out of date until the service is available.'
      : userProfile && !profileAnalyticsAvailable
        ? 'Learning statistics are temporarily unavailable.'
        : null;
  const router = useRouter();

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await logout();
    } catch {
      setIsSigningOut(false);
      toast({
        variant: 'destructive',
        title: 'Sign out failed',
        description: 'You could not be signed out. Please try again.',
      });
    }
  };

  if (isLoading) {
    return (
      <div
        className="flex min-h-[60vh] items-center justify-center"
        role="status"
        aria-live="polite"
      >
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden="true" />
        <span className="sr-only">Loading profile</span>
      </div>
    );
  }

  // Helper to get formatted name
  const getDisplayName = () => {
    const name = `${profile.firstName} ${profile.lastName}`.trim();
    return name || session?.user?.name || 'User';
  };

  return (
    <div id="profile-overview" className="min-h-screen bg-background">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-7">
          <div className="flex min-w-0 items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted shadow-sm">
              {profile.profileImage ? (
                <Image
                  src={profile.profileImage}
                  alt={`${getDisplayName()} profile`}
                  width={64}
                  height={64}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-lg font-semibold text-muted-foreground" aria-hidden="true">
                  {`${profile.firstName.charAt(0)}${profile.lastName.charAt(0)}`.toUpperCase() ||
                    'U'}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <p className="mb-1 text-sm font-medium text-primary">Your learning account</p>
              <h1 className="truncate text-2xl font-bold text-foreground sm:text-3xl">
                {getDisplayName()}
              </h1>
              <p className="truncate text-sm text-muted-foreground">
                {profile.email || 'Email not provided'}
              </p>
              {profile.username && (
                <p className="mt-1 text-sm text-muted-foreground">@{profile.username}</p>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button onClick={() => router.push('/profile/edit')} className="w-full sm:w-auto">
              <Edit className="mr-2 h-4 w-4" aria-hidden="true" />
              Edit profile
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleSignOut}
              disabled={isSigningOut}
              className="w-full border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto"
            >
              {isSigningOut ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSigningOut ? 'Signing out…' : 'Sign out'}
            </Button>
          </div>
        </div>

        {profileError && (
          <div
            className="mb-6 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
            role="alert"
          >
            {profileError}
          </div>
        )}

        <div className="mb-8">
          <ProfileCompletenessBar profile={profile} variant="full" />
        </div>

        <section
          aria-label="Learning statistics"
          className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
        >
          <Card className="border-border bg-card shadow-sm">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium uppercase text-muted-foreground">Enrolled</p>
                  <p className="mt-1 text-2xl font-bold text-foreground">
                    {profileAnalyticsAvailable ? profile.coursesEnrolled : '—'}
                  </p>
                </div>
                <BookOpen className="h-7 w-7 text-blue-500" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-sm">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium uppercase text-muted-foreground">Completed</p>
                  <p className="mt-1 text-2xl font-bold text-foreground">
                    {profileAnalyticsAvailable ? profile.coursesCompleted : '—'}
                  </p>
                </div>
                <TrendingUp className="h-7 w-7 text-emerald-600" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-sm">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium uppercase text-muted-foreground">Study time</p>
                  <p className="mt-1 text-2xl font-bold text-foreground">
                    {profileAnalyticsAvailable
                      ? `${Math.round((profile.totalStudyTime ?? 0) / 60)}h`
                      : '—'}
                  </p>
                </div>
                <Clock className="h-7 w-7 text-violet-600" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-sm">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium uppercase text-muted-foreground">
                    Average score
                  </p>
                  <p className="mt-1 text-2xl font-bold text-foreground">
                    {profileAnalyticsAvailable ? `${Math.round(profile.averageScore ?? 0)}%` : '—'}
                  </p>
                </div>
                <Target className="h-7 w-7 text-amber-600" aria-hidden="true" />
              </div>
            </CardContent>
          </Card>
        </section>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card className="border-border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center text-foreground">
                <User className="mr-3 h-5 w-5 text-blue-600" aria-hidden="true" />
                Personal Information
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Full name
                  </p>
                  <p className="mt-1 break-words text-sm font-medium text-foreground">
                    {`${profile.firstName} ${profile.lastName}`.trim() || 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Email address
                  </p>
                  <p className="mt-1 break-words text-sm font-medium text-foreground">
                    {profile.email || 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Username
                  </p>
                  <p className="mt-1 break-words text-sm font-medium text-foreground">
                    {profile.username ? `@${profile.username}` : 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Phone number
                  </p>
                  <p className="mt-1 break-words text-sm font-medium text-foreground">
                    {profile.phoneNumber || 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Location
                  </p>
                  <p className="mt-1 break-words text-sm font-medium text-foreground">
                    {profile.location || 'Not provided'}
                  </p>
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Bio
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                  {profile.bio || 'Add a short introduction to your profile.'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center text-foreground">
                <Award className="mr-3 h-5 w-5 text-violet-600" aria-hidden="true" />
                Healthcare Profile
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Healthcare field
                  </p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {healthcareFieldLabel(profile.healthcareField) || 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Current stage
                  </p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {profile.careerStage === 'student'
                      ? 'Student or trainee'
                      : profile.careerStage === 'postgraduate'
                        ? 'Postgraduate / resident / trainee'
                        : profile.careerStage === 'professional'
                          ? 'Healthcare professional'
                          : 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Specialty or area of interest
                  </p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {profile.specialization || 'Not provided'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {profile.careerStage === 'student' || profile.careerStage === 'postgraduate'
                      ? profile.careerStage === 'postgraduate'
                        ? 'Training year'
                        : 'Year of study'
                      : 'Professional experience'}
                  </p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {profile.careerStage === 'student' || profile.careerStage === 'postgraduate'
                      ? profile.studyYear
                        ? `Year ${profile.studyYear}`
                        : 'Not provided'
                      : profile.careerStage === 'professional' &&
                          profile.yearOfExperience !== null &&
                          profile.yearOfExperience !== undefined
                        ? `${profile.yearOfExperience} year${profile.yearOfExperience === 1 ? '' : 's'}`
                        : 'Not provided'}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <section className="mt-10">
          <div className="mb-5">
            <h2 className="text-xl font-bold text-foreground">Account management</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Manage your profile, preferences, and account security.
            </p>
          </div>
          <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="border-border bg-card shadow-sm transition-colors hover:border-primary/40">
              <CardHeader>
                <CardTitle className="flex items-center text-foreground">
                  <Settings className="mr-2 h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Settings
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-5 min-h-10 text-sm text-muted-foreground">
                  Update your preferences, notifications, and privacy settings.
                </p>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => router.push('/settings')}
                >
                  Open settings
                </Button>
              </CardContent>
            </Card>

            <Card className="border-border bg-card shadow-sm transition-colors hover:border-primary/40">
              <CardHeader>
                <CardTitle className="flex items-center text-foreground">
                  <Award className="mr-2 h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Achievements
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-5 min-h-10 text-sm text-muted-foreground">
                  Review your badges, milestones, and learning progress.
                </p>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => router.push('/gamification')}
                >
                  View achievements
                </Button>
              </CardContent>
            </Card>

            <Card className="border-border bg-card shadow-sm transition-colors hover:border-primary/40">
              <CardHeader>
                <CardTitle className="flex items-center text-foreground">
                  <Clock className="mr-2 h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  Current session
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-5 min-h-10 text-sm text-muted-foreground">
                  Review this device’s sign-in details or sign out securely.
                </p>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => router.push('/profile/sessions')}
                >
                  Review session
                </Button>
              </CardContent>
            </Card>
          </div>
        </section>
      </div>
    </div>
  );
}
