'use client';

import { useEffect, useState } from 'react';
import { apiService } from '@/features/auth/services/apiClient';
import { Button } from '@/shared/components/ui/button';

export default function AdminModerationPage() {
  const [cases, setCases] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiService.get<any[]>('/admin/moderation/question-flags');
      setCases(Array.isArray(response.data) ? response.data : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Failed to load moderation cases.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  return (
    <main className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Community Moderation</h1>
          <p className="text-sm text-muted-foreground">Review and resolve question moderation cases.</p>
        </div>
        <Button variant="outline" onClick={() => void load()} disabled={loading}>Refresh</Button>
      </div>
      {error && <div role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</div>}
      {loading ? <p className="py-8 text-center text-muted-foreground">Loading cases...</p> : cases.length === 0 ? (
        <p className="py-8 text-center text-muted-foreground">No moderation cases require review.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left"><th className="p-3">Question</th><th className="p-3">Status</th><th className="p-3">Opened</th></tr></thead>
            <tbody>{cases.map((item) => (
              <tr key={item.questionId || item.id} className="border-b last:border-0">
                <td className="p-3">{item.questionId}</td>
                <td className="p-3">{item.status}</td>
                <td className="p-3">{item.openedAt ? new Date(item.openedAt).toLocaleString() : '-'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </main>
  );
}
