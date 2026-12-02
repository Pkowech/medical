import React from 'react';
import { ProgressData } from '@/shared/types/progressInterface';
import { downloadJson } from '@/features/learning-management/utils/progressUtils';
import {
  buildProgressExportPayload,
  type ProgressExportFilters,
} from './progressExportPayload';

const ProgressExport = ({
  progressData,
  filters,
}: {
  progressData?: ProgressData | null;
  filters: ProgressExportFilters;
}) => {
  const handleExport = () => {
    const payload = buildProgressExportPayload(progressData, new Date(), filters);
    const filename = `progress-dashboard-${new Date().toISOString().slice(0,10)}.json`;
    downloadJson(payload, filename);
  };

  return (
    <div className="mb-4 flex items-center gap-2">
      <button type="button" onClick={handleExport} className="inline-flex min-h-10 items-center px-3 py-1 bg-blue-600 text-white rounded-md text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Export Dashboard (JSON)
      </button>
    </div>
  );
};

export default ProgressExport;
