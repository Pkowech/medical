import React from 'react';
import { ProgressData } from '@/shared/types/progressInterface';
import { downloadJson } from '@/features/learning-management/utils/progressUtils';
import { buildProgressExportPayload } from './progressExportPayload';

const ProgressExport = ({ progressData }: { progressData?: ProgressData | null }) => {
  const handleExport = () => {
    const payload = buildProgressExportPayload(progressData);
    const filename = `progress-dashboard-${new Date().toISOString().slice(0,10)}.json`;
    downloadJson(payload, filename);
  };

  return (
    <div className="mb-4 flex items-center gap-2">
      <button onClick={handleExport} className="inline-flex items-center px-3 py-1 bg-blue-600 text-white rounded-md text-sm">
        Export Dashboard (JSON)
      </button>
    </div>
  );
};

export default ProgressExport;
