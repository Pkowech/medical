'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/ui/card';
import { Progress } from '@/shared/components/ui/progress';
import { Badge } from '@/shared/components/ui/badge';
import Link from 'next/link';
import { Button } from '@/shared/components/ui/button';
import {
  TrendingUp,
  Target,
  BookOpen,
  AlertTriangle,
  CheckCircle,
  BarChart3,
  Brain,
  Lightbulb,
  ArrowRight,
} from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import type { PerformanceData } from '@/shared/types/analyticsInterface';

interface PerformanceAnalyticsProps {
  data: PerformanceData;
}

export function PerformanceAnalyticsContent({ data }: PerformanceAnalyticsProps) {
  const getScoreColor = (score: number) => {
    if (score >= 80) return 'text-green-600 dark:text-green-400';
    if (score >= 60) return 'text-yellow-600 dark:text-yellow-400';
    return 'text-red-600 dark:text-red-400';
  };

  const overallScore = (data.totalAttempts ?? 0) > 0 && typeof data.overallScore === 'number' && Number.isFinite(data.overallScore)
    ? data.overallScore
    : null;
  const learningTrends = data.learningTrends?.length
    ? data.learningTrends
    : Object.entries(data.progressTrend ?? {}).map(([date, score]) => ({ date, score }));
  const weakAreas = [...new Set([...(data.weakAreas ?? []), ...(data.weaknesses ?? [])])];

  return (
    <div className="space-y-6">
      {/* Overall Performance */}
      <Card className="bg-card/80 dark:bg-card/50 backdrop-blur-sm border-border dark:border-border/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground dark:text-foreground">
            <Target className="h-5 w-5 text-blue-500" />
            Overall Performance
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className={`text-3xl font-bold ${getScoreColor(overallScore ?? 0)}`}>
                {overallScore === null ? 'No score yet' : `${overallScore.toFixed(1)}%`}
              </div>
              <p className="text-muted-foreground dark:text-muted-foreground">Average Score</p>
            </div>
            <div className="text-right">
              <div className="text-lg font-semibold text-foreground dark:text-foreground">
                {data.questionsAttempted ??
                  data.categoryBreakdown?.reduce((sum, cat) => sum + (cat.questionsAnswered || 0), 0) ??
                  0}
              </div>
              <p className="text-muted-foreground dark:text-muted-foreground">Questions Attempted</p>
            </div>
          </div>
          <Progress value={overallScore ?? 0} className="h-3" />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-blue-500" />
            Flashcard review
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            Review activity and flashcard focus areas are available in Progress.
          </p>
          <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
            <Link href="/progress">
              Open Progress
              <ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      {/* Learning Trends */}
      {learningTrends.length > 0 && (
        <Card className="bg-card/80 dark:bg-card/50 backdrop-blur-sm border-border dark:border-border/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-foreground dark:text-foreground">
              <TrendingUp className="h-5 w-5 text-green-500" />
              Learning Trends
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={learningTrends}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={date => new Date(date).toLocaleDateString()}
                  />
                  <YAxis domain={[0, 100]} />
                  <Tooltip
                    labelFormatter={label =>
                      typeof label === 'string' || typeof label === 'number'
                        ? new Date(label).toLocaleDateString()
                        : ''
                    }
                    formatter={value => [`${value}%`, 'Score']}
                  />
                  <Line
                    type="monotone"
                    dataKey="score"
                    stroke="#3B82F6"
                    strokeWidth={2}
                    dot={{ fill: '#3B82F6', strokeWidth: 2, r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Category Breakdown */}
      <Card className="bg-card/80 dark:bg-card/50 backdrop-blur-sm border-border dark:border-border/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground dark:text-foreground">
            <BarChart3 className="h-5 w-5 text-purple-500" />
            Performance by Category
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {data.categoryBreakdown && data.categoryBreakdown.length > 0 ? data.categoryBreakdown.map((category, index) => (
              <div key={index} className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h4 className="font-medium text-foreground dark:text-muted-foreground">{category.category}</h4>
                    <Badge variant="outline" className="dark:border-border dark:text-muted-foreground">{category.questionsAnswered} questions</Badge>
                  </div>
                  <div className={`font-semibold ${getScoreColor(category.score ?? 0)}`}>
                    {typeof category.score === 'number' && Number.isFinite(category.score)
                      ? `${category.score.toFixed(1)}%`
                      : '—'}
                  </div>
                </div>
                <Progress value={category.score ?? 0} className="h-2" />
                <div className="flex items-center justify-between text-sm text-muted-foreground dark:text-muted-foreground">
                  <span>Avg. time: {typeof category.averageTime === 'number' ? `${Math.round(category.averageTime)}s` : '—'}</span>
                  {(category.score ?? 0) >= 80 ? (
                    <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
                      <CheckCircle className="h-3 w-3" />
                      Strong area
                    </span>
                  ) : (category.score ?? 0) < 60 ? (
                    <span className="flex items-center gap-1 text-red-600 dark:text-red-400">
                      <AlertTriangle className="h-3 w-3" />
                      Needs improvement
                    </span>
                  ) : null}
                </div>
              </div>
            )) : (
              <p className="text-sm text-muted-foreground">No category-level response data yet.</p>
            )}
          </div>
        </CardContent>
      </Card>

      {weakAreas.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Brain className="h-5 w-5 text-orange-500" />
              Assessment weak areas
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {weakAreas.map((area) => (
                <Badge key={area} variant="outline" className="min-h-8 max-w-full whitespace-normal text-left">
                  <AlertTriangle aria-hidden="true" className="mr-1.5 h-3.5 w-3.5 shrink-0 text-orange-500" />
                  {area}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {(data.recommendations?.length ?? 0) > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Lightbulb className="h-5 w-5 text-yellow-500" />
              Assessment recommendations
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {data.recommendations?.map((recommendation, index) => (
                <li key={`${index}-${recommendation}`} className="flex items-start gap-3 text-sm">
                  <Lightbulb aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-yellow-500" />
                  <span>{recommendation}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Next Steps */}
      {(data.nextSteps?.length ?? 0) > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Target className="h-5 w-5 text-green-500" />
              Next Steps
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {data.nextSteps?.map((step, index) => (
                <li key={index} className="flex items-start gap-3">
                  <div className="shrink-0 w-6 h-6 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-sm font-medium">
                    {index + 1}
                  </div>
                  <span className="text-muted-foreground">{step}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
