// frontend/src/app/(app)/analytics/page.tsx

'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function AnalyticsPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/progress');
  }, [router]);

  return (
    <p role="status" className="p-6 text-sm text-muted-foreground">
      Opening Progress...
    </p>
  );
}
