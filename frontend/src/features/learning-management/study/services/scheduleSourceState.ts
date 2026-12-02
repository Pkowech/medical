export type ScheduleSourceState = 'available' | 'empty' | 'unavailable';
export type ScheduleResultSourceState = ScheduleSourceState | 'partial';

export const getAggregateScheduleState = (
  sourceStates: readonly ScheduleSourceState[],
): ScheduleResultSourceState => {
  if (sourceStates.length === 0 || sourceStates.every(state => state === 'unavailable')) {
    return 'unavailable';
  }
  if (sourceStates.some(state => state === 'unavailable')) {
    return 'partial';
  }
  return sourceStates.every(state => state === 'empty') ? 'empty' : 'available';
};
