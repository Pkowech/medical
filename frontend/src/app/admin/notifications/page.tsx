'use client';

import { FormEvent, useEffect, useState } from 'react';
import { apiService } from '@/features/auth/services/apiClient';
import { Button } from '@/shared/components/ui/button';

export default function AdminNotificationsPage() {
  const [notifications, setNotifications] = useState<any[]>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = async () => {
    try {
      const response = await apiService.get<any>('/admin/notifications');
      const payload = response.data?.data ?? response.data;
      setNotifications(Array.isArray(payload) ? payload : []);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Failed to load notifications.');
    }
  };

  useEffect(() => { void load(); }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiService.post('/admin/notifications/announcement', { title, message, priority: 'medium' });
      setTitle('');
      setMessage('');
      setSuccess('Announcement sent.');
      await load();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Failed to send announcement.');
    }
  };

  return (
    <main className="space-y-6">
      <div><h1 className="text-2xl font-semibold">Notifications</h1><p className="text-sm text-muted-foreground">Send announcements and review delivery records.</p></div>
      {error && <div role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</div>}
      {success && <div role="status" className="rounded-md border border-green-500/30 p-3 text-sm">{success}</div>}
      <form onSubmit={submit} className="grid gap-3 rounded-lg border p-4">
        <label className="grid gap-1 text-sm">Title<input className="rounded-md border bg-background px-3 py-2" value={title} onChange={event => setTitle(event.target.value)} required /></label>
        <label className="grid gap-1 text-sm">Message<textarea className="min-h-28 rounded-md border bg-background px-3 py-2" value={message} onChange={event => setMessage(event.target.value)} required /></label>
        <Button type="submit" className="w-fit">Send announcement</Button>
      </form>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-3">Recipient</th><th className="p-3">Message</th><th className="p-3">Created</th></tr></thead>
          <tbody>{notifications.map(item => <tr key={item.id} className="border-b last:border-0"><td className="p-3">{item.user?.email || item.userId}</td><td className="p-3">{item.message}</td><td className="p-3">{item.createdAt ? new Date(item.createdAt).toLocaleString() : '-'}</td></tr>)}</tbody>
        </table>
      </div>
    </main>
  );
}
