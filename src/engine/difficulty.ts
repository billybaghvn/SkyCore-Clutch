export type DifficultyId = 'rookie' | 'pro' | 'challenger';

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  shortLabel: string;
  multiplierLabel: string;
  scoreMultiplier: number;
  normalApproach: number;
  clutchApproach: number;
  description: string;
}

export const DIFFICULTY_STORAGE_KEY = 'skycore-clutch-difficulty';

export const DIFFICULTIES: Record<DifficultyId, DifficultyConfig> = {
  rookie: {
    id: 'rookie',
    label: 'ROOKIE',
    shortLabel: 'RK',
    multiplierLabel: '0.9×',
    scoreMultiplier: 0.9,
    normalApproach: 1.28,
    clutchApproach: 0.96,
    description: 'Relaxed density & wider approach window',
  },
  pro: {
    id: 'pro',
    label: 'PRO',
    shortLabel: 'PRO',
    multiplierLabel: '1.0×',
    scoreMultiplier: 1.0,
    normalApproach: 1.08,
    clutchApproach: 0.84,
    description: 'Tournament standard timing & doubles',
  },
  challenger: {
    id: 'challenger',
    label: 'CHALLENGER',
    shortLabel: 'CHL',
    multiplierLabel: '1.15×',
    scoreMultiplier: 1.15,
    normalApproach: 0.91,
    clutchApproach: 0.78,
    description: 'High density doubles & faster approach',
  },
};

export const DIFFICULTY_LIST: DifficultyConfig[] = [
  DIFFICULTIES.rookie,
  DIFFICULTIES.pro,
  DIFFICULTIES.challenger,
];

export function readStoredDifficulty(): DifficultyId {
  try {
    const raw = window.localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    if (raw === 'rookie' || raw === 'pro' || raw === 'challenger') return raw;
  } catch (error) {
    console.error('Unable to read stored difficulty.', error);
  }
  return 'pro';
}

export function saveStoredDifficulty(difficulty: DifficultyId): void {
  try {
    window.localStorage.setItem(DIFFICULTY_STORAGE_KEY, difficulty);
  } catch (error) {
    console.error('Unable to save difficulty selection.', error);
  }
}
