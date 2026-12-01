'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiService } from '@/features/auth/services/apiClient';
import { Button } from '@/shared/components/ui/button';

export default function AdminMaterialsPage() {
  const [materials, setMaterials] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiService.get<any>('/admin/materials').then(response => {
      const payload = response.data?.data ?? response.data;
      setMaterials(Array.isArray(payload) ? payload : []);
    }).catch((requestError: unknown) => {
      setError(requestError instanceof Error ? requestError.message : 'Failed to load materials.');
    });
  }, []);

  return (
    <main className="space-y-6">
      <div className="flex items-center justify-between"><div><h1 className="text-2xl font-semibold">Materials</h1><p className="text-sm text-muted-foreground">Review globally stored educational files.</p></div><Button asChild><Link href="/admin/materials/upload">Upload material</Link></Button></div>
      {error && <div role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</div>}
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-3">Filename</th><th className="p-3">Type</th><th className="p-3">Size</th><th className="p-3">Created</th></tr></thead>
          <tbody>{materials.map(item => <tr key={item.id} className="border-b last:border-0"><td className="p-3">{item.filename}</td><td className="p-3">{item.mimetype}</td><td className="p-3">{item.size}</td><td className="p-3">{item.createdAt ? new Date(item.createdAt).toLocaleString() : '-'}</td></tr>)}</tbody>
        </table>
      </div>
    </main>
  );
}
