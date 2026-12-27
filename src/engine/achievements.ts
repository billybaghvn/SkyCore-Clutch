import type { ThemeId } from '../themes';
import type { DifficultyId } from './difficulty';

export type AchievementId =
  | 'first-clutch'
  | 'full-combo'
  | 'metronome'
  | 'zero-drift'
  | 'triple-threat'
  | 'challenger-clear';

export interface AchievementDef {
  id: AchievementId;
  name: string;
  description: string;
  icon: string;
}

export interface AchievementProgress {
  unlockedIds: AchievementId[];
  completedThemes: ThemeId[];
}

export interface RunAchievementContext {
  theme: ThemeId;
  difficulty: DifficultyId;
  missCount: number;
  totalJudged?: number;
  timingCount?: number;
  /** Mean absolute timing error across hit notes: mean(|dt|) in ms. */
  meanAbsTimingMs: number | null;
  /** Signed mean timing bias in ms (informational). */
  avgTimingMs?: number | null;
  /** Run accuracy percentage (0–100). */
  accuracyPct: number;
  beatPro: boolean;
  usedPause: boolean;
}

export const ACHIEVEMENTS_STORAGE_KEY = 'skycore-clutch-achievements';

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first-clutch',
    name: 'FIRST CLUTCH',
    description: 'Finish a full 60s run',
    icon: '01',
  },
  {
    id: 'full-combo',
    name: 'FULL COMBO',
    description: '0 misses on a completed run',
    icon: 'FC',
  },
  {
    id: 'metronome',
    name: 'METRONOME',
    description: '≤8ms avg error · 0 misses & ≥95% acc',
    icon: '±8',
  },
  {
    id: 'zero-drift',
    name: 'ZERO DRIFT',
    description: 'S-Rank run after using Pause/Resume',
    icon: 'S+',
  },
  {
    id: 'triple-threat',
    name: 'TRIPLE THREAT',
    description: 'Complete a run on all 3 editions',
    icon: '×3',
  },
  {
    id: 'challenger-clear',
    name: 'CHALLENGER CLEAR',
    description: 'Finish a run on CHALLENGER',
    icon: 'CH',
  },
];

const VALID_ACHIEVEMENT_IDS = new Set<AchievementId>(ACHIEVEMENTS.map((item) => item.id));
const VALID_THEME_IDS = new Set<ThemeId>(['overdrive', 'winter', 'overclock']);

export function readAchievementProgress(): AchievementProgress {
  try {
    const raw = window.localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY);
    if (!raw) return { unlockedIds: [], completedThemes: [] };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { unlockedIds: [], completedThemes: [] };
    }
    const candidate = parsed as { unlockedIds?: unknown; completedThemes?: unknown };
    const unlockedIds = Array.isArray(candidate.unlockedIds)
      ? candidate.unlockedIds.filter((id): id is AchievementId =>
          typeof id === 'string' && VALID_ACHIEVEMENT_IDS.has(id as AchievementId))
      : [];
    const completedThemes = Array.isArray(candidate.completedThemes)
      ? candidate.completedThemes.filter((id): id is ThemeId =>
          typeof id === 'string' && VALID_THEME_IDS.has(id as ThemeId))
      : [];
    return {
      unlockedIds: [...new Set(unlockedIds)],
      completedThemes: [...new Set(completedThemes)],
    };
  } catch (error) {
    console.error('Unable to load achievements.', error);
    return { unlockedIds: [], completedThemes: [] };
  }
}

export function saveAchievementProgress(progress: AchievementProgress): boolean {
  try {
    window.localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(progress));
    return true;
  } catch (error) {
    console.error('Unable to save achievements.', error);
    return false;
  }
}

export function evaluateRunAchievements(
  ctx: RunAchievementContext,
  current: AchievementProgress,
): { next: AchievementProgress; newlyUnlocked: AchievementId[]; earnedThisRun: AchievementId[] } {
  const unlockedSet = new Set<AchievementId>(current.unlockedIds);
  const completedThemesSet = new Set<ThemeId>(current.completedThemes);
  completedThemesSet.add(ctx.theme);

  const newlyUnlocked: AchievementId[] = [];
  const earnedThisRun: AchievementId[] = [];
  const unlock = (id: AchievementId) => {
    earnedThisRun.push(id);
    if (!unlockedSet.has(id)) {
      unlockedSet.add(id);
      newlyUnlocked.push(id);
    }
  };

  unlock('first-clutch');

  if (ctx.missCount === 0 && (ctx.totalJudged ?? 1) > 0) {
    unlock('full-combo');
  }

  const hasValidHits = (ctx.timingCount ?? 0) > 0 && (ctx.totalJudged ?? 0) > 0;
  const isCleanRun = ctx.missCount === 0 && ctx.accuracyPct >= 95;
  if (
    hasValidHits &&
    ctx.meanAbsTimingMs !== null &&
    ctx.meanAbsTimingMs <= 8 &&
    isCleanRun
  ) {
    unlock('metronome');
  }

  if (ctx.beatPro && ctx.usedPause) {
    unlock('zero-drift');
  }

  if (completedThemesSet.size >= 3) {
    unlock('triple-threat');
  }

  if (ctx.difficulty === 'challenger') {
    unlock('challenger-clear');
  }

  return {
    next: {
      unlockedIds: [...unlockedSet],
      completedThemes: [...completedThemesSet],
    },
    newlyUnlocked,
    earnedThisRun,
  };
}
