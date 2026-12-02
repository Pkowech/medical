'use client';

import React from 'react';

interface ProgressBarProps {
  value: number; // 0-100
  label?: string;
  colorClass?: string;
  className?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({
  value,
  label = 'Progress',
  colorClass = 'bg-blue-600',
  className = '',
}) => {
  const safe = Math.max(0, Math.min(100, Math.round(value || 0)));
  // centralized inline style usage; keep eslint suppression local to this file

  const style = { width: `${safe}%` };

  return (
    <div
      className={`w-full bg-secondary dark:bg-secondary rounded-full ${className}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={safe}
      aria-valuetext={`${safe}% complete`}
    >
      <div className={`${colorClass} h-full rounded-full transition-all duration-300`} style={style} />
    </div>
  );
};

export default ProgressBar;
