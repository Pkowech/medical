'use client';

import React from 'react';
import { ProtectedRoute } from '@/features/auth/components/ProtectedRoute';
import { SearchResults } from '@/features/search/components/SearchResults';

export default function SearchPage() {
  return (
    <ProtectedRoute>
      <SearchResults />
    </ProtectedRoute>
  );
}
