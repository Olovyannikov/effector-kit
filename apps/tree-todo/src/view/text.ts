import type { FilterMode, TodoStats } from '../model';

export const filters: { mode: FilterMode; label: string }[] = [
  { mode: 'all', label: 'All' },
  { mode: 'active', label: 'Active' },
  { mode: 'completed', label: 'Completed' },
];

export const subtaskCount = ({
  subtasksTotal,
  subtasksVisible,
}: TodoStats): string =>
  `Showing ${subtasksVisible} of ${subtasksTotal} ${subtasksTotal === 1 ? 'subtask' : 'subtasks'}`;
