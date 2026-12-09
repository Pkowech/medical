'use client';

import { useEffect, useState } from 'react';
import { performanceMonitor } from '@/features/analytics/services/performanceMonitor';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import type {
  PageLoadMetric as ImportedPageLoadMetric,
  ApiPerformanceMetric as ImportedApiPerformanceMetric,
  ResourceMetric as ImportedResourceMetric,
} from '@/shared/types/analyticsInterface';

interface MetricData {
  timestamp: number;
  value: number;
  name: string;
}

export function PerformanceDashboard() {
  const [metrics, setMetrics] = useState<MetricData[]>([]);
  const [pageLoadMetrics, setPageLoadMetrics] = useState<ImportedPageLoadMetric[]>([]);
  const [apiMetrics, setApiMetrics] = useState<ImportedApiPerformanceMetric[]>([]);
  const [resourceMetrics, setResourceMetrics] = useState<ImportedResourceMetric[]>([]);

  useEffect(() => {
    const updateMetrics = () => {
      const allMetrics = performanceMonitor.getMetrics();
      const formattedMetrics = allMetrics.map(metric => ({
        timestamp: metric.timestamp,
        value: metric.value,
        name: metric.name,
      }));
      setMetrics(formattedMetrics);

      const pageLoads = performanceMonitor.getPageLoadMetrics();
      setPageLoadMetrics(pageLoads);

      const apis = performanceMonitor.getApiMetrics();
      setApiMetrics(apis);

      const resources = performanceMonitor.getResourceMetrics();
      setResourceMetrics(resources);
    };

    const interval = setInterval(updateMetrics, 5000);
    updateMetrics();

    return () => clearInterval(interval);
  }, []);

  return (
    <div className="mx-auto w-full max-w-screen-2xl min-w-0 space-y-4 sm:space-y-6">
      {/* Page Load Metrics */}
      <div className="min-w-0 rounded-lg border border-border bg-card/80 p-4 shadow-sm backdrop-blur-sm dark:border-border/50 dark:bg-card/50 sm:p-6">
        <h2 className="mb-4 text-lg font-semibold text-foreground dark:text-foreground sm:text-xl">Page Load Performance (Web Vitals)</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          {pageLoadMetrics[0] ? (
            <>
              <MetricCard
                title="Load Time"
                value={formatMetric(pageLoadMetrics[0].loadTime)}
              />
              <MetricCard
                title="First Contentful Paint"
                value={formatMetric(pageLoadMetrics[0].firstContentfulPaint)}
              />
              <MetricCard
                title="Largest Contentful Paint"
                value={formatMetric(pageLoadMetrics[0].largestContentfulPaint)}
              />
              <MetricCard
                title="Time to Interactive"
                value={formatMetric(pageLoadMetrics[0].timeToInteractive)}
              />
            </>
          ) : (
            <p role="status" className="col-span-full text-sm text-muted-foreground dark:text-muted-foreground">
              Page-load measurements are not available yet. They are recorded after a full page load.
            </p>
          )}
        </div>
      </div>

      {/* API Performance */}
      <div className="min-w-0 rounded-lg border border-border bg-card/80 p-4 shadow-sm backdrop-blur-sm dark:border-border/50 dark:bg-card/50 sm:p-6">
        <h2 className="mb-4 text-lg font-semibold text-foreground dark:text-foreground sm:text-xl">API Latency &amp; Performance</h2>
        {apiMetrics.length > 0 ? (
          <div className="h-64 sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={apiMetrics}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={value => new Date(Number(value)).toLocaleTimeString()}
                />
                <YAxis />
                <Tooltip
                  labelFormatter={value => new Date(Number(value)).toLocaleString()}
                />
                <Legend />
                <Line type="monotone" dataKey="duration" stroke="#2563eb" name="Duration (ms)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground" role="status">
            API request measurements will appear as requests are recorded in this session.
          </p>
        )}
      </div>

      {/* Resource Loading */}
      <div className="min-w-0 rounded-lg border border-border bg-card/80 p-4 shadow-sm backdrop-blur-sm dark:border-border/50 dark:bg-card/50 sm:p-6">
        <h2 className="mb-4 text-lg font-semibold text-foreground dark:text-foreground sm:text-xl">Resource Loading</h2>
        {resourceMetrics.length > 0 ? (
          <>
          <ul className="space-y-2 sm:hidden" aria-label="Resource loading measurements">
            {resourceMetrics.map((resource, index) => (
              <li key={`${resource.name}-${index}`} className="rounded-lg border border-border bg-background/50 p-3">
                <p className="break-all text-sm font-medium text-foreground">{resource.name}</p>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <dt className="text-muted-foreground">Type</dt>
                    <dd className="mt-0.5 break-words font-medium">{resource.type}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Size</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">{(resource.size / 1024).toFixed(2)} KB</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Load</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">{resource.loadTime.toFixed(2)} ms</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
            <div className="hidden min-w-0 overflow-x-auto sm:block">
              <table className="min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b border-border dark:border-border/50">
                <th className="px-4 py-2 text-left text-foreground dark:text-foreground">Resource</th>
                <th className="px-4 py-2 text-left text-foreground dark:text-foreground">Type</th>
                <th className="px-4 py-2 text-left text-foreground dark:text-foreground">Size (KB)</th>
                <th className="px-4 py-2 text-left text-foreground dark:text-foreground">Load Time (ms)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border dark:divide-border/50">
              {resourceMetrics.map((resource, index) => (
                <tr key={index}>
                  <td className="px-4 py-2 text-muted-foreground dark:text-muted-foreground">{resource.name}</td>
                  <td className="px-4 py-2 text-muted-foreground dark:text-muted-foreground">{resource.type}</td>
                  <td className="px-4 py-2 text-muted-foreground dark:text-muted-foreground">{(resource.size / 1024).toFixed(2)}</td>
                  <td className="px-4 py-2 text-muted-foreground dark:text-muted-foreground">{resource.loadTime.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="py-4 text-center text-sm text-muted-foreground" role="status">
            No resource measurements have been recorded in this session.
          </p>
        )}
      </div>

      {/* Custom Metrics */}
      <div className="min-w-0 rounded-lg border border-border bg-card/80 p-4 shadow-sm backdrop-blur-sm dark:border-border/50 dark:bg-card/50 sm:p-6">
        <h2 className="mb-4 text-lg font-semibold text-foreground dark:text-foreground sm:text-xl">Custom Metrics</h2>
        {metrics.length > 0 ? (
          <div className="h-64 sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={metrics}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={value => new Date(Number(value)).toLocaleTimeString()}
                />
                <YAxis />
                <Tooltip
                  labelFormatter={value => new Date(Number(value)).toLocaleString()}
                />
                <Legend />
                <Line type="monotone" dataKey="value" stroke="#2563eb" name="Value" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground" role="status">
            Custom performance measurements will appear as they are recorded.
          </p>
        )}
      </div>
    </div>
  );
}

function MetricCard({ title, value }: { title: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-background/50 p-3 dark:border-border/50 dark:bg-card/50 sm:p-4">
      <h3 className="text-sm font-medium text-muted-foreground dark:text-muted-foreground">{title}</h3>
      <p className="break-words text-xl font-semibold text-foreground dark:text-foreground sm:text-2xl">{value}</p>
    </div>
  );
}

function formatMetric(value: number): string {
  return Number.isFinite(value) && value > 0 ? `${value.toFixed(2)}ms` : 'Not available';
}
