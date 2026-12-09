'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Brain,
  Clock,
  Target,
  CheckCircle2,
  TrendingUp,
  Search,
  Sparkles,
  BookOpen,
  ArrowRight,
  RotateCcw,
  GraduationCap,
  Award,
  Layers,
  BarChart3,
  Calendar,
  FileText,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/shared/components/ui/card';
import { Button } from '@/shared/components/ui/button';
import { Badge } from '@/shared/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/components/ui/tabs';
import { useAssessments } from '@/features/assessment/hooks/useAssessments';
import { AdaptiveQuiz } from '@/features/assessment/components/adaptiveQuiz/AdaptiveQuiz';
import { PerformanceAnalyticsContent } from '@/features/assessment/components/PerformanceAnalytics';
import {
  fetchAssessments,
  type Assessment,
} from '@/features/assessment/services/assessmentService';
import type { LearningPathProgress } from '@/shared/types/learningInterface';
import { healthcareFieldLabel } from '@/shared/utils/healthcareProfile';
import { apiService } from '@/features/auth/services/apiClient';

interface BlueprintReadinessSummary {
  id: string;
  title: string;
  readinessScore: number;
  topicCount: number;
  coveragePercentage: number;
  insufficientEvidence: boolean;
  confidence: number;
}

const FIELD_ASSESSMENT_KEYWORDS: Record<string, string[]> = {
  medicine: ['medicine', 'medical', 'physician', 'clinical'],
  nursing: ['nursing', 'nurse', 'patient care'],
  pharmacy: ['pharmacy', 'pharmacology', 'pharmaceutical', 'pharmaceutics', 'pharmacognosy'],
  dentistry: ['dentistry', 'dental', 'oral health'],
  physiotherapy: ['physiotherapy', 'physical therapy', 'rehabilitation'],
  occupational_therapy: ['occupational therapy'],
  medical_laboratory: ['medical laboratory', 'laboratory science', 'pathology'],
  radiography: ['radiography', 'radiology', 'medical imaging'],
  public_health: ['public health', 'epidemiology'],
  allied_health: ['allied health'],
};

const getAssessmentSearchText = (assessment: Assessment): string =>
  [
    assessment.title,
    assessment.description,
    assessment.category,
    assessment.courseTitle ?? '',
    assessment.unitTitle ?? '',
  ].join(' ').toLowerCase();

const getPathCourseIds = (path: LearningPathProgress): string[] => {
  const courseIds = (path.learningPath.courses ?? []).flatMap(course =>
    course && typeof course.id === 'string' ? [course.id] : [],
  );
  const phases = path.learningPath.pathStructure?.phases ?? path.learningPath.phases ?? [];
  const moduleCourseIds = phases.flatMap(phase =>
    phase.modules.flatMap(module =>
      module.type === 'course' && module.resourceId ? [module.resourceId] : [],
    ),
  );
  return [...courseIds, ...moduleCourseIds];
};

const getPathAssessmentIds = (path: LearningPathProgress): string[] => {
  const phases = path.learningPath.pathStructure?.phases ?? path.learningPath.phases ?? [];
  return phases.flatMap(phase =>
    phase.modules.flatMap(module =>
      module.type === 'assessment' && module.resourceId ? [module.resourceId] : [],
    ),
  );
};

export function AssessmentDashboard() {
  const { data: session } = useSession();
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'assessments' | 'analytics' | 'history'>(
    requestedTab === 'analytics' || requestedTab === 'history'
      ? requestedTab
      : 'assessments',
  );
  const {
    assessments,
    assessmentError,
    activeCourses,
    activePaths,
    summary,
    summaryError,
    summaryLoading,
    history,
    historyError,
    contextError,
    loading,
    refreshAssessments,
    retrySummary,
  } = useAssessments();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedType, setSelectedType] = useState<string>('All');
  const [isAdaptiveActive, setIsAdaptiveActive] = useState(false);
  const [searchRetryKey, setSearchRetryKey] = useState(0);
  const [searchResult, setSearchResult] = useState<{
    query: string;
    assessments: Assessment[];
    error: boolean;
  } | null>(null);
  const [blueprintReadiness, setBlueprintReadiness] = useState<
    BlueprintReadinessSummary[]
  >([]);
  const [blueprintReadinessLoading, setBlueprintReadinessLoading] =
    useState(true);

  useEffect(() => {
    let active = true;
    apiService
      .get<unknown>('/blueprint/summary')
      .then(response => {
        if (!active) return;
        const payload =
          response.data && typeof response.data === 'object' &&
          'data' in response.data
            ? (response.data as { data: unknown }).data
            : response.data;
        setBlueprintReadiness(
          Array.isArray(payload)
            ? payload as BlueprintReadinessSummary[]
            : [],
        );
      })
      .catch(error => {
        console.error('Failed to load blueprint readiness:', error);
        if (active) setBlueprintReadiness([]);
      })
      .finally(() => {
        if (active) setBlueprintReadinessLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const pathCourseIds = new Set(activePaths.flatMap(getPathCourseIds));
  const pathAssessmentIds = new Set(activePaths.flatMap(getPathAssessmentIds));
  const activeCourseIds = new Set(activeCourses.map(course => course.id));
  const fieldLabel = healthcareFieldLabel(session?.user?.healthcareField);
  const specialization = session?.user?.specialization?.trim();
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const isExplicitSearch = normalizedSearchQuery.length > 0;
  useEffect(() => {
    if (!normalizedSearchQuery) return;

    let isCurrentSearch = true;
    const timer = window.setTimeout(() => {
      void fetchAssessments(normalizedSearchQuery)
        .then(results => {
          if (isCurrentSearch) {
            setSearchResult({
              query: normalizedSearchQuery,
              assessments: results,
              error: false,
            });
          }
        })
        .catch(error => {
          console.error('Failed to search assessments:', error);
          if (isCurrentSearch) {
            setSearchResult({
              query: normalizedSearchQuery,
              assessments: [],
              error: true,
            });
          }
        });
    }, 300);

    return () => {
      isCurrentSearch = false;
      window.clearTimeout(timer);
    };
  }, [normalizedSearchQuery, searchRetryKey]);

  const currentSearchResult =
    searchResult?.query === normalizedSearchQuery ? searchResult : null;
  const fieldKeywords = [
    ...(session?.user?.healthcareField
      ? FIELD_ASSESSMENT_KEYWORDS[session.user.healthcareField.toLowerCase()] ?? []
      : []),
    ...(specialization ? [specialization.toLowerCase()] : []),
  ];

  const getRelevanceLabel = (assessment: Assessment): string | null => {
    if (assessment.isPastPaper) {
      return `Past paper · ${assessment.examYear ?? ''}`.trim();
    }
    const matchingPath = activePaths.find(path =>
      getPathAssessmentIds(path).includes(assessment.id),
    );
    if (matchingPath) return `Learning path assessment · ${matchingPath.learningPath.title}`;

    const enrolledCourse = activeCourses.find(course => course.id === assessment.courseId);
    if (assessment.unitId) {
      const courseTitle = enrolledCourse?.title ?? assessment.courseTitle ?? 'Course';
      return `Course practice · ${courseTitle} · ${assessment.unitTitle ?? 'Unit'}`;
    }
    if (pathCourseIds.has(assessment.courseId ?? '')) {
      const coursePath = activePaths.find(path =>
        getPathCourseIds(path).includes(assessment.courseId ?? ''),
      );
      if (coursePath) return `Learning path course · ${coursePath.learningPath.title}`;
    }

    const searchableText = getAssessmentSearchText(assessment);
    if (fieldKeywords.some(keyword => searchableText.includes(keyword))) {
      return `Matches ${specialization || fieldLabel || 'your field'}`;
    }
    return 'Independent quiz';
  };

  const relevantAssessments = assessments.filter(assessment => {
    if (activeCourseIds.has(assessment.courseId ?? '') || pathAssessmentIds.has(assessment.id)) {
      return true;
    }
    if (pathCourseIds.has(assessment.courseId ?? '')) return true;

    const searchableText = getAssessmentSearchText(assessment);
    return fieldKeywords.some(keyword => searchableText.includes(keyword));
  });
  const visibleAssessments = isExplicitSearch
    ? currentSearchResult?.assessments ?? []
    : relevantAssessments;
  const categories = ['All', ...new Set(visibleAssessments.map(assessment => assessment.category))];

  const filteredAssessments = visibleAssessments.filter(assessment => {
    const matchesCategory = selectedCategory === 'All' || assessment.category.toLowerCase() === selectedCategory.toLowerCase();
    const matchesType = selectedType === 'All' || assessment.type.toLowerCase() === selectedType.toLowerCase();
    return matchesCategory && matchesType;
  });

  const getTypeBadge = (type: Assessment['type']) => {
    switch (type) {
      case 'adaptive':
        return <Badge className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white">AI Adaptive</Badge>;
      default:
        return <Badge variant="secondary">Modular Quiz</Badge>;
    }
  };

  const overallScore = summary?.overallScore ?? null;
  const questionsAttempted = summary?.questionsAttempted ?? (summary?.categoryBreakdown?.reduce((acc, c) => acc + (c.questionsAnswered || 0), 0) || 0);
  const summaryAttempts = typeof summary?.totalAttempts === 'number' && Number.isFinite(summary.totalAttempts)
    ? summary.totalAttempts
    : 0;
  const totalAttempts = Math.max(summaryAttempts, history.length);
  const availableScores = history
    .map(item => item.score)
    .filter((score): score is number => typeof score === 'number' && Number.isFinite(score));
  const averageHistoryScore = availableScores.length
    ? availableScores.reduce((total, score) => total + score, 0) / availableScores.length
    : null;
  const bestHistoryScore = availableScores.length ? Math.max(...availableScores) : null;
  const totalHistoryTime = history.reduce(
    (total, item) => total + (typeof item.timeSpent === 'number' ? item.timeSpent : 0),
    0,
  );
  const formatAttemptTime = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return hours > 0 ? `${hours}h ${remainingMinutes}m` : `${remainingMinutes}m`;
  };
  if (isAdaptiveActive) {
    return (
      <div className="mx-auto w-full max-w-screen-lg min-w-0 space-y-4 py-2 sm:space-y-6 sm:py-4">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => setIsAdaptiveActive(false)}
            className="min-h-11 w-full justify-start gap-2 whitespace-normal sm:w-auto sm:whitespace-nowrap"
          >
            <RotateCcw className="h-4 w-4" />
            Back to Assessment Hub
          </Button>
          <Badge className="max-w-full whitespace-normal bg-gradient-to-r from-blue-600 to-indigo-600 text-white flex items-center gap-1.5 py-1 px-3">
            <Sparkles className="h-3.5 w-3.5" />
            Adaptive Diagnostic Session
          </Badge>
        </div>
        <AdaptiveQuiz onComplete={() => { void refreshAssessments(); }} />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-screen-2xl min-w-0 space-y-4 py-2 sm:space-y-6 sm:py-4">
      <section
        aria-labelledby="assessment-start-heading"
        className="rounded-xl border border-primary/20 bg-primary/[0.03] p-4 sm:p-6"
      >
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Your next step</p>
          <h2 id="assessment-start-heading" className="text-lg font-bold text-foreground">
            Where would you like to start?
          </h2>
          <p className="text-sm text-muted-foreground">
            Choose an assessment for your course or practice with a past paper.
          </p>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Button asChild className="min-h-11 w-full min-w-0 justify-between whitespace-normal">
            <Link href="#available-assessments">
              <span className="inline-flex min-w-0 items-center gap-2 text-left">
                <BookOpen aria-hidden="true" className="h-4 w-4 shrink-0" />
                <span>Browse course assessments</span>
              </span>
              <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
            </Link>
          </Button>
          <Button asChild variant="outline" className="min-h-11 w-full min-w-0 justify-between whitespace-normal">
            <Link href="/past-papers">
              <span className="inline-flex min-w-0 items-center gap-2 text-left">
                <FileText aria-hidden="true" className="h-4 w-4 shrink-0" />
                <span>Browse past papers</span>
              </span>
              <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
            </Link>
          </Button>
        </div>
      </section>

      {/* Main Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={value => {
          if (value === 'assessments' || value === 'analytics' || value === 'history') {
            setActiveTab(value);
          }
        }}
        className="min-w-0 space-y-5"
      >
        <TabsList className="grid h-auto w-full grid-cols-3 gap-1 bg-muted/60 p-1 sm:flex sm:w-fit">
          <TabsTrigger
            value="assessments"
            aria-label="Curriculum Assessments"
            className="min-h-12 min-w-0 flex-col gap-1 px-1 text-[11px] leading-tight sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm"
          >
            <BookOpen className="h-4 w-4" />
            <span className="sm:hidden">Assessments</span>
            <span className="hidden sm:inline">Curriculum Assessments</span>
          </TabsTrigger>
          <TabsTrigger
            value="analytics"
            aria-label="Academic Analytics and Weak Areas"
            className="min-h-12 min-w-0 flex-col gap-1 px-1 text-[11px] leading-tight sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm"
          >
            <BarChart3 className="h-4 w-4" />
            <span className="sm:hidden">Analytics</span>
            <span className="hidden sm:inline">Academic Analytics &amp; Weak Areas</span>
          </TabsTrigger>
          <TabsTrigger
            value="history"
            aria-label="History and Retakes"
            className="min-h-12 min-w-0 flex-col gap-1 px-1 text-[11px] leading-tight sm:min-h-11 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm"
          >
            <Clock className="h-4 w-4" />
            <span className="sm:hidden">History</span>
            <span className="hidden sm:inline">History &amp; Retakes</span>
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Available Assessments */}
        <TabsContent value="assessments" id="available-assessments" className="scroll-mt-6 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                {isExplicitSearch
                  ? 'Search results across published assessments'
                  : 'Assessments matched to your active courses, learning paths, and field'}
              </p>
              {(fieldLabel || specialization) && (
                <p className="text-xs text-muted-foreground">
                  Learning focus: {[specialization, fieldLabel].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          </div>
          {contextError && (
            <p className="text-sm text-amber-700 dark:text-amber-400" role="status">
              Some enrollment data could not be loaded, so personalized results may be incomplete.
            </p>
          )}

          {/* Filters & Search */}
          <div className="flex flex-col items-stretch justify-between gap-3 rounded-xl border border-border bg-card/70 p-3 shadow-sm md:flex-row md:items-center">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => {
                  setSearchQuery(e.target.value);
                  setSearchResult(null);
                  setSelectedCategory('All');
                }}
                placeholder="Search all assessments by title, topic, course, or specialty..."
                className="min-h-11 w-full rounded-lg border border-input bg-background py-2 pl-9 pr-4 text-sm text-foreground outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground flex items-center gap-1 mr-1">
                <Layers className="h-3.5 w-3.5" /> Category:
              </span>
              {categories.map(cat => (
                <Button
                  key={cat}
                  variant={selectedCategory === cat ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setSelectedCategory(cat)}
                  className="min-h-11 text-xs sm:min-h-0 sm:h-8"
                >
                  {cat}
                </Button>
              ))}
            </div>
          </div>

          {/* Assessment Cards Grid */}
          {loading || (isExplicitSearch && !currentSearchResult) ? (
            <div className="flex justify-center items-center py-16">
              <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-500" />
            </div>
          ) : filteredAssessments.length === 0 ? (
            <Card className="rounded-xl border-border bg-card/70 py-10 text-center shadow-sm">
              <CardContent className="space-y-4">
                <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300">
                  <Search className="h-6 w-6" aria-hidden="true" />
                </span>
                <h3 className="text-lg font-semibold text-foreground">
                  {currentSearchResult?.error
                    ? 'Assessment search unavailable'
                    : assessmentError && !isExplicitSearch
                      ? 'Assessments unavailable'
                      : isExplicitSearch
                      ? 'No matching assessments found'
                      : 'No matching assessments yet'}
                </h3>
                <p
                  className="text-sm text-muted-foreground max-w-md mx-auto"
                  role={currentSearchResult?.error || (assessmentError && !isExplicitSearch) ? 'alert' : undefined}
                >
                  {currentSearchResult?.error
                    ? 'The assessment search could not be completed. Please try again.'
                    : assessmentError && !isExplicitSearch
                      ? 'Assessments could not be loaded. Please try again.'
                    : isExplicitSearch
                      ? 'No published assessments match your search and category filters. Try another search or reset the filters.'
                      : 'There are no assessments linked to your active courses or learning paths that match your field yet. Search by topic, course, or specialty to find another assessment.'}
                </p>
                {assessmentError && !isExplicitSearch && (
                  <Button variant="outline" className="min-h-11" onClick={() => void refreshAssessments()}>
                    Retry loading assessments
                  </Button>
                )}
                {currentSearchResult?.error && (
                  <Button
                    variant="outline"
                    className="min-h-11"
                    onClick={() => {
                      setSearchResult(null);
                      setSearchRetryKey(value => value + 1);
                    }}
                  >
                    Retry search
                  </Button>
                )}
                <Button
                  variant="outline"
                  className="min-h-11"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResult(null);
                    setSelectedCategory('All');
                    setSelectedType('All');
                  }}
                >
                  Reset Filters
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredAssessments.map(assessment => (
                <Card
                  key={assessment.id}
                  className="flex flex-col justify-between hover:shadow-md transition-shadow border-border dark:border-border/60"
                >
                  <CardHeader className="space-y-3 pb-4">
                    <div className="flex items-center justify-between gap-2">
                      {getTypeBadge(assessment.type)}
                    </div>
                    <div>
                      <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                        {assessment.category}
                      </span>
                      {getRelevanceLabel(assessment) && (
                        <Badge variant="outline" className="mt-1 block w-fit text-[10px]">
                          {getRelevanceLabel(assessment)}
                        </Badge>
                      )}
                      <CardTitle className="text-lg font-bold text-foreground mt-1 line-clamp-2">
                        {assessment.title}
                      </CardTitle>
                    </div>
                    <CardDescription className="text-xs line-clamp-3">
                      {assessment.description}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0">
                    <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground bg-muted/40 dark:bg-muted/20 p-2.5 rounded-md">
                      <div className="flex items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{assessment.questionCount} Questions</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{assessment.timeLimitMinutes ? `${assessment.timeLimitMinutes} min` : 'Untimed'}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Target className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{assessment.passingScore > 0 ? `Pass: ${assessment.passingScore}%` : 'Pass score n/a'}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <GraduationCap className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Accredited</span>
                      </div>
                    </div>
                  </CardContent>

                  <CardFooter className="pt-2 border-t border-border/50 flex items-center justify-between gap-2">
                    {assessment.type === 'adaptive' ? (
                      <Button
                        onClick={() => setIsAdaptiveActive(true)}
                        className="min-h-11 w-full gap-2 bg-blue-600 text-white hover:bg-blue-700"
                      >
                        <Sparkles className="h-4 w-4" />
                        Start Adaptive Session
                      </Button>
                    ) : (
                      <Button
                        asChild
                        className="min-h-11 w-full gap-2"
                      >
                        <Link
                          href={`/assessment/${encodeURIComponent(assessment.id)}?title=${encodeURIComponent(assessment.title)}&returnTo=${encodeURIComponent(assessment.isPastPaper ? '/past-papers' : '/assessment')}`}
                        >
                            <span>{assessment.isPastPaper ? 'Start past-paper simulation' : 'Start quiz'}</span>
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      </Button>
                    )}
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Tab 2: Academic Analytics */}
        <TabsContent value="analytics" className="space-y-6">
          {summaryLoading ? (
            <Card>
              <CardContent className="flex min-h-48 items-center justify-center p-6 text-sm text-muted-foreground" role="status">
                Loading assessment analytics…
              </CardContent>
            </Card>
          ) : summaryError ? (
            <Card className="border-destructive/30">
              <CardContent className="flex flex-col items-center gap-3 p-6 text-center sm:p-8">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                  <BarChart3 aria-hidden="true" className="h-5 w-5" />
                </span>
                <div className="space-y-1">
                  <h3 className="font-semibold text-foreground">Assessment analytics unavailable</h3>
                  <p className="max-w-lg text-sm text-muted-foreground">{summaryError}</p>
                </div>
                <Button className="min-h-11" variant="outline" onClick={() => void retrySummary()}>
                  <RotateCcw aria-hidden="true" className="mr-2 h-4 w-4" />
                  Retry analytics
                </Button>
              </CardContent>
            </Card>
          ) : summary && (summary.totalAttempts ?? 0) === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center gap-3 p-6 text-center sm:p-8">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <BarChart3 aria-hidden="true" className="h-5 w-5" />
                </span>
                <div className="space-y-1">
                  <h3 className="font-semibold text-foreground">No assessment attempts yet</h3>
                  <p className="text-sm text-muted-foreground">
                    Complete an assessment to see your scores, trends, and topics to focus on.
                  </p>
                </div>
                <Button className="min-h-11" onClick={() => setActiveTab('assessments')}>
                  Browse assessments
                  <ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ) : summary ? (
            <PerformanceAnalyticsContent data={summary} />
          ) : (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center gap-3 p-6 text-center sm:p-8">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <BarChart3 aria-hidden="true" className="h-5 w-5" />
                </span>
                <div className="space-y-1">
                  <h3 className="font-semibold text-foreground">Your progress starts with one assessment</h3>
                  <p className="text-sm text-muted-foreground">
                    Complete an assessment to see your scores, trends, and topics to focus on.
                  </p>
                </div>
                <Button className="min-h-11" onClick={() => setActiveTab('assessments')}>
                  Browse assessments
                  <ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Tab 3: History & Retakes */}
        <TabsContent value="history" className="space-y-4">
          <section aria-label="Quiz history summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Total attempts', value: history.length.toString(), icon: Target },
              { label: 'Average score', value: averageHistoryScore === null ? '—' : `${averageHistoryScore.toFixed(1)}%`, icon: BarChart3 },
              { label: 'Best score', value: bestHistoryScore === null ? '—' : `${bestHistoryScore.toFixed(1)}%`, icon: Award },
              { label: 'Study time', value: formatAttemptTime(totalHistoryTime), icon: Clock },
            ].map(metric => (
              <Card key={metric.label}>
                <CardContent className="flex items-center gap-3 p-4">
                  <metric.icon aria-hidden="true" className="h-5 w-5 shrink-0 text-primary" />
                  <div>
                    <p className="text-xs text-muted-foreground">{metric.label}</p>
                    <p className="text-lg font-bold text-foreground">{metric.value}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </section>
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="text-lg">Quiz history & retakes</CardTitle>
                <CardDescription>Review past attempts, inspect results, or retake a unit quiz.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              {historyError ? (
                <div className="py-4 text-sm text-muted-foreground" role="status">
                  <p>Assessment history couldn’t be loaded.</p>
                  <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={() => void refreshAssessments()}>
                    Try again
                  </Button>
                </div>
              ) : history.length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">
                  No completed assessment attempts yet.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {history.map(item => (
                    <div key={item.id} className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">{item.quizTitle}</span>
                        <Badge variant="secondary" className="text-xs">Quiz</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {item.topicId
                          ? `Topic practice · ${item.topicTitle || item.topicId}`
                          : item.isPastPaper
                            ? `Past paper · ${item.paperTitle || item.quizTitle}${item.examYear ? ` · ${item.examYear}` : ''}`
                            : item.learningPathTitle
                              ? `Learning path assessment · ${item.learningPathTitle}`
                              : item.unitTitle
                                ? `Course practice · ${item.courseTitle || 'Course'} · ${item.unitTitle}`
                                : 'Independent quiz'}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Calendar aria-hidden="true" className="h-3.5 w-3.5" />
                          {new Date(item.completedAt).toLocaleString()}
                        </span>
                        {typeof item.timeSpent === 'number' && (
                          <span className="inline-flex items-center gap-1">
                            <Clock aria-hidden="true" className="h-3.5 w-3.5" />
                            {formatAttemptTime(item.timeSpent)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-3 sm:shrink-0 sm:items-end">
                      <div className="flex items-center justify-between gap-4 sm:justify-end">
                        <div className="text-left sm:text-right">
                          <div className="text-sm font-bold">
                            {typeof item.score === 'number' && Number.isFinite(item.score) ? `${item.score.toFixed(1)}%` : '—'}
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {item.correctAnswers ?? 0}/{item.totalQuestions ?? 0} correct
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {item.topicId && item.courseId && item.unitId && (
                          <Button variant="outline" size="sm" className="min-h-11" asChild>
                            <Link
                              href={`/courses/${encodeURIComponent(item.courseId)}/units/${encodeURIComponent(item.unitId)}?topicId=${encodeURIComponent(item.topicId)}`}
                            >
                              View topic
                            </Link>
                          </Button>
                        )}
                        {!item.topicId && item.unitId && !item.isPastPaper && item.resultsAvailable !== false && (
                          <Button size="sm" className="min-h-11" asChild>
                            <Link href={`/quiz/results?unitId=${encodeURIComponent(item.unitId)}`}>
                              Unit results
                            </Link>
                          </Button>
                        )}
                        {item.topicId && item.courseId && item.unitId ? (
                          <Button size="sm" className="min-h-11" asChild>
                            <Link
                              href={`/courses/${encodeURIComponent(item.courseId)}/units/${encodeURIComponent(item.unitId)}?topicId=${encodeURIComponent(item.topicId)}&panel=quiz`}
                            >
                              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                              Practice topic again
                            </Link>
                          </Button>
                        ) : (
                          <Button size="sm" className="min-h-11" asChild>
                            <Link
                              href={`/assessment/${encodeURIComponent(item.quizId)}?title=${encodeURIComponent(item.paperTitle || item.quizTitle)}&returnTo=${encodeURIComponent('/assessment?tab=history')}`}
                            >
                              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                              {item.isPastPaper ? 'Retake paper' : 'Open assessment'}
                            </Link>
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Top Academic Summary Cards */}
      <section aria-label="Assessment overview" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="bg-card/80 dark:bg-card/50 backdrop-blur-sm border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Academic Score</CardTitle>
            <Award className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">
              {summaryLoading ? '…' : summaryError ? 'Unavailable' : overallScore !== null && Number.isFinite(overallScore) ? `${overallScore.toFixed(1)}%` : '—'}
            </div>
            <p className="text-xs text-muted-foreground mt-1">Weighted average across completed tests</p>
          </CardContent>
        </Card>

        <Card className="bg-card/80 dark:bg-card/50 backdrop-blur-sm border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Completed Attempts</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{loading ? '…' : summary || !historyError ? totalAttempts : '—'}</div>
            <p className="text-xs text-muted-foreground mt-1">Evaluations submitted to date</p>
          </CardContent>
        </Card>

        <Card className="bg-card/80 dark:bg-card/50 backdrop-blur-sm border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Questions Answered</CardTitle>
            <Target className="h-4 w-4 text-purple-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{summaryLoading ? '…' : summaryError ? 'Unavailable' : summary ? questionsAttempted : '—'}</div>
            <p className="text-xs text-muted-foreground mt-1">Clinical question items resolved</p>
          </CardContent>
        </Card>

        <Card className="bg-card/80 dark:bg-card/50 backdrop-blur-sm border-border">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Clinical Readiness</CardTitle>
            <TrendingUp className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            {blueprintReadinessLoading ? (
              <>
                <div className="text-2xl font-bold text-foreground">…</div>
                <p className="text-xs text-muted-foreground mt-1">Loading blueprint evidence</p>
              </>
            ) : blueprintReadiness.length === 0 ? (
              <>
                <div className="text-2xl font-bold text-foreground">—</div>
                <p className="text-xs text-muted-foreground mt-1">No readiness assessment available</p>
              </>
            ) : (
              <>
                {blueprintReadiness.every(item => item.insufficientEvidence) ? (
                  <>
                    <div className="text-2xl font-bold text-foreground">Insufficient evidence</div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Complete more assessments to establish topic coverage.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="text-2xl font-bold text-foreground">
                      {Math.round(
                        blueprintReadiness
                          .filter(item => !item.insufficientEvidence)
                          .reduce((sum, item) => sum + item.readinessScore, 0) /
                          Math.max(
                            1,
                            blueprintReadiness.filter(item => !item.insufficientEvidence).length,
                          ),
                      )}%
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Heuristic evidence indicator only, not a pass probability
                    </p>
                  </>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Featured Adaptive Assessment Callout */}
      <Card className="rounded-xl border-blue-500/20 bg-gradient-to-r from-blue-500/10 via-indigo-500/5 to-transparent shadow-sm dark:from-blue-950/30 dark:via-indigo-950/20 dark:to-transparent">
        <CardContent className="p-4 sm:p-6">
          <div className="flex min-w-0 flex-col justify-between gap-4 md:flex-row md:items-center md:gap-6">
            <div className="min-w-0 max-w-2xl space-y-2">
              <div className="flex min-w-0 flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <Badge className="max-w-full whitespace-normal bg-blue-600 text-white font-medium flex items-center gap-1">
                  <Sparkles className="h-3 w-3" />
                  Computerized Adaptive Testing (CAT)
                </Badge>
                <span className="min-w-0 text-xs text-muted-foreground">Item Response Theory Enabled</span>
              </div>
              <h2 className="text-xl font-bold text-foreground">AI-Powered Diagnostic Knowledge Evaluation</h2>
              <p className="text-sm text-muted-foreground">
                Calibrates clinical item difficulty dynamically based on your accuracy and response confidence. Pinpoint prerequisite knowledge gaps before high-stakes exams.
              </p>
            </div>
            <div className="flex w-full min-w-0 items-center gap-3 md:w-auto md:shrink-0">
              <Button onClick={() => setIsAdaptiveActive(true)} className="min-h-11 w-full min-w-0 gap-2 whitespace-normal bg-blue-600 text-white shadow-sm hover:bg-blue-700 md:w-auto md:whitespace-nowrap">
                <Brain className="h-4 w-4 shrink-0" />
                <span className="min-w-0">Start Adaptive Diagnostic</span>
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

    </div>
  );
}
