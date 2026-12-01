'use client';

import { useEffect, useState } from 'react';
import { apiService } from '@/features/auth/services/apiClient';
import { Button } from '@/shared/components/ui/button';

export default function AdminOperationsPage() {
  const [summary, setSummary] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setError(null);
    try {
      const [summaryResponse, eventsResponse] = await Promise.all([
        apiService.get<any>('/admin/operations/summary'),
        apiService.get<any[]>('/admin/outbox/events?state=pending&limit=50'),
      ]);
      setSummary(summaryResponse.data);
      setEvents(Array.isArray(eventsResponse.data) ? eventsResponse.data : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Failed to load operations data.');
    }
  };

  useEffect(() => { void load(); }, []);

  return (
    <main className="space-y-6">
      <div className="flex items-center justify-between"><div><h1 className="text-2xl font-semibold">Operations</h1><p className="text-sm text-muted-foreground">Monitor application outbox and background event processing.</p></div><Button variant="outline" onClick={() => void load()}>Refresh</Button></div>
      {error && <div role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</div>}
      {summary && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Pending</p><p className="text-3xl font-semibold">{summary.outbox?.pending ?? 0}</p></div>
          <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Failed</p><p className="text-3xl font-semibold">{summary.outbox?.failed ?? 0}</p></div>
          <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Stale</p><p className="text-3xl font-semibold">{summary.outbox?.stale ?? 0}</p></div>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-3">Event</th><th className="p-3">Attempts</th><th className="p-3">Created</th><th className="p-3">Error</th></tr></thead>
          <tbody>{events.map(item => <tr key={item.id} className="border-b last:border-0"><td className="p-3">{item.eventType}</td><td className="p-3">{item.attempts}</td><td className="p-3">{item.createdAt ? new Date(item.createdAt).toLocaleString() : '-'}</td><td className="p-3">{item.lastError || '-'}</td></tr>)}</tbody>
        </table>
      </div>
    </main>
  );
}
