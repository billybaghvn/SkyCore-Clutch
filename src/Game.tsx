import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { AudioEngine } from './audio/AudioEngine';
import { BeatSequencer, TRACK_DURATION } from './audio/BeatSequencer';
import {
  ACHIEVEMENTS,
  evaluateRunAchievements,
  readAchievementProgress,
  saveAchievementProgress,
  type AchievementId,
  type AchievementProgress,
} from './engine/achievements';
import {
  generateBeatmap,
  generateProBenchmark,
  getComboMultiplier,
  readStoredFlow,
  saveStoredFlow,
  type BenchmarkEvent,
  type FlowMode,
} from './engine/BeatmapGenerator';
import {
  createDronePointerState,
  POINTER_POP_DECAY_SEC,
  renderFrame,
  selectNextTargetNote,
  settleDronePointerAtAngle,
  snapDronePointer,
  updateDronePointer,
  type DronePointerState,
  type DroneTrailPoint,
  type ResumeCountdownState,
} from './engine/CanvasRenderer';
import {
  DIFFICULTIES,
  DIFFICULTY_LIST,
  readStoredDifficulty,
  saveStoredDifficulty,
  type DifficultyId,
} from './engine/difficulty';
import {
  consumeMissedNotes,
  evaluateHoldRelease,
  evaluateParry,
  getHoldProgress,
  isHoldAutoComplete,
} from './engine/ParryEngine';
import type { GameSnapshot, HitFeedback, Judgment, Particle, PulseNote } from './engine/type';
import {
  readStoredTheme,
  saveStoredTheme,
  THEME_LIST,
  THEMES,
  type ThemeId,
} from './themes';

const INITIAL_SNAPSHOT: GameSnapshot = {
  phase: 'IDLE',
  score: 0,
  ghostScore: 0,
  combo: 0,
  maxCombo: 0,
  timeLeft: TRACK_DURATION,
  lastJudgment: null,
  perfectCount: 0,
  greatCount: 0,
  goodCount: 0,
  missCount: 0,
  timingSumMs: 0,
  absTimingSumMs: 0,
  timingCount: 0,
  isClutch: false,
  burstEnergy: 0,
  burstReady: false,
  burstActive: false,
  burstTimeLeft: 0,
};

interface LeaderboardEntry {
  initials: string;
  score: number;
  maxCombo: number;
  edition?: ThemeId;
  /** @deprecated Legacy alias preserved for backward-compatible localStorage reads. */
  theme?: ThemeId;
  difficulty?: DifficultyId;
  flow?: FlowMode;
}

const EDITION_CODES: Record<ThemeId, string> = {
  overdrive: 'OD',
  winter: 'WC',
  overclock: 'OC',
};

function setDocumentCursorHidden(hidden: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('hide-cursor', hidden);
  document.body.classList.toggle('hide-cursor', hidden);
  document.documentElement.style.cursor = hidden ? 'none' : '';
  document.body.style.cursor = hidden ? 'none' : '';
  if (hidden && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

function getEntryEdition(entry: LeaderboardEntry): ThemeId | undefined {
  return entry.edition ?? entry.theme;
}

function formatLeaderboardTag(entry: LeaderboardEntry): string | null {
  const edition = getEntryEdition(entry);
  const parts: string[] = [];
  if (edition) parts.push(EDITION_CODES[edition]);
  if (entry.difficulty) parts.push(DIFFICULTIES[entry.difficulty].shortLabel);
  return parts.length > 0 ? parts.join(' · ') : null;
}

const LEADERBOARD_KEY = 'skycore-clutch-leaderboard';
const CALIBRATION_KEY = 'skycore-clutch-calibration';

const CLUTCH_START_SEC = 45;
const RESUME_COUNTDOWN_SEC = 1.2;
const RESUME_LABELS = ['3', '2', '1'];
const ATTRACT_IDLE_MS = 25000;

const BURST_MAX_ENERGY = 100;
const BURST_DURATION_SEC = 5.0;
const BURST_PERFECT_BONUS_MS = 15;
const BURST_GAIN_PERFECT = 6;
const BURST_GAIN_GOOD = 3;
const BURST_GAIN_HOLD_COMPLETE = 8;
const BURST_LOSS_MISS = 10;

function adjustBurstEnergy(snapshot: GameSnapshot, delta: number): void {
  if (snapshot.burstActive) return;
  snapshot.burstEnergy = Math.max(0, Math.min(BURST_MAX_ENERGY, snapshot.burstEnergy + delta));
  snapshot.burstReady = snapshot.burstEnergy >= BURST_MAX_ENERGY;
}

function computeDisplayTimeLeft(trackTime: number, beatDuration: number): number {
  const countdownHoldSec = beatDuration * 3;
  if (trackTime <= countdownHoldSec) return TRACK_DURATION;
  if (trackTime >= TRACK_DURATION) return 0;
  if (trackTime >= CLUTCH_START_SEC) return Math.max(0, TRACK_DURATION - trackTime);
  const activeFraction = (trackTime - countdownHoldSec) / (CLUTCH_START_SEC - countdownHoldSec);
  return TRACK_DURATION - activeFraction * CLUTCH_START_SEC;
}

function isValidThemeId(value: unknown): value is ThemeId {
  return value === 'overdrive' || value === 'winter' || value === 'overclock';
}

function isValidDifficultyId(value: unknown): value is DifficultyId {
  return value === 'rookie' || value === 'pro' || value === 'challenger';
}

function isValidFlowMode(value: unknown): value is FlowMode {
  return value === 'clockwise' || value === 'dynamic';
}

function readLeaderboard(): LeaderboardEntry[] {
  try {
    const stored = window.localStorage.getItem(LEADERBOARD_KEY);
    if (!stored) return [];
    const entries: unknown = JSON.parse(stored);
    if (!Array.isArray(entries)) return [];
    const normalized: LeaderboardEntry[] = [];
    for (const raw of entries) {
      if (typeof raw !== 'object' || raw === null) continue;
      const entry = raw as Record<string, unknown>;
      if (
        typeof entry.initials !== 'string' ||
        !/^[A-Z0-9]{3}$/.test(entry.initials) ||
        typeof entry.score !== 'number' ||
        !Number.isFinite(entry.score) ||
        typeof entry.maxCombo !== 'number' ||
        !Number.isFinite(entry.maxCombo)
      ) {
        continue;
      }
      const edition = isValidThemeId(entry.edition)
        ? entry.edition
        : isValidThemeId(entry.theme)
          ? entry.theme
          : undefined;
      const difficulty = isValidDifficultyId(entry.difficulty) ? entry.difficulty : undefined;
      const flow = isValidFlowMode(entry.flow) ? entry.flow : undefined;
      normalized.push({
        initials: entry.initials,
        score: entry.score,
        maxCombo: entry.maxCombo,
        ...(edition ? { edition } : {}),
        ...(difficulty ? { difficulty } : {}),
        ...(flow ? { flow } : {}),
      });
    }
    return normalized.sort((a, b) => b.score - a.score).slice(0, 10);
  } catch (error) {
    console.error('Unable to load the SkyCore leaderboard.', error);
    return [];
  }
}

function readCalibration(): number {
  try {
    const value = Number(window.localStorage.getItem(CALIBRATION_KEY) ?? 0);
    return Number.isFinite(value) ? Math.max(-150, Math.min(150, value)) : 0;
  } catch (error) {
    console.error('Unable to load audio calibration.', error);
    return 0;
  }
}

function getResultOutcome(score: number, proBenchmark: number) {
  const beatPro = score >= proBenchmark;
  const ratio = score / Math.max(proBenchmark, 1);

  if (beatPro) {
    return {
      outcomeClass: 'result-win',
      eyebrow: 'CLOUD9 × JETBRAINS · PRO BENCHMARK BROKEN',
      headingMain: 'PRO',
      headingAccent: 'DEFEATED!',
      rankLabel: 'S RANK',
      rankClass: 'rank-s',
    };
  }
  if (ratio >= 0.72) {
    return {
      outcomeClass: 'result-stable',
      eyebrow: 'RUN COMPLETE · ON PRO PACE',
      headingMain: 'CORE',
      headingAccent: 'STABLE',
      rankLabel: 'A RANK',
      rankClass: 'rank-a',
    };
  }
  if (ratio >= 0.4) {
    return {
      outcomeClass: 'result-stable',
      eyebrow: 'RUN COMPLETE · SYSTEM NOMINAL',
      headingMain: 'CORE',
      headingAccent: 'STABLE',
      rankLabel: 'B RANK',
      rankClass: 'rank-b',
    };
  }
  return {
    outcomeClass: 'result-overload',
    eyebrow: 'CORE STABILITY CRITICAL',
    headingMain: 'CORE',
    headingAccent: 'OVERLOAD',
    rankLabel: 'TRY AGAIN',
    rankClass: 'rank-fail',
  };
}

function freezeHoldProgress(note: PulseNote, trackTime: number): void {
  note.holdProgress = getHoldProgress(note, trackTime);
}

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [audio] = useState(() => new AudioEngine());
  const [sequencer] = useState(() => new BeatSequencer(audio));
  const notesRef = useRef<PulseNote[]>([]);
  const benchmarkRef = useRef<BenchmarkEvent[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const feedbackRef = useRef<HitFeedback | null>(null);
  const dronePointerRef = useRef<DronePointerState>(createDronePointerState(-Math.PI / 2));
  const droneTrailRef = useRef<DroneTrailPoint[]>([]);
  const impactAngleRef = useRef(0);
  const shakeRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const stateRef = useRef<GameSnapshot>(INITIAL_SNAPSHOT);
  const lastActivityRef = useRef(0);
  const scoreSavedRef = useRef(false);
  const startingRef = useRef(false);

  // Pause / resume timing refs (AudioContext is suspended while paused/resuming so clock never drifts).
  const pausedTrackTimeRef = useRef(0);
  const resumeStartTsRef = useRef<number | null>(null);
  const resumingCommitRef = useRef(false);
  const resultIdleTimerRef = useRef<number | null>(null);
  const usedPauseRef = useRef(false);

  // Hold / Charge note input state machine. down tracks whether the input source that started the
  // hold is still physically pressed (it can be released while PAUSED / RESUMING).
  const activeHoldRef = useRef<{ note: PulseNote; source: string; down: boolean } | null>(null);
  const attractHoldRef = useRef<PulseNote | null>(null);

  // Manual Overdrive Burst (5s Hyper-Sync) end timestamp anchored to gameplay trackTime.
  const burstEndTrackTimeRef = useRef<number | null>(null);
  const attractBurstEnergyRef = useRef(0);
  const attractBurstEndTimeRef = useRef<number | null>(null);

  // IDLE Booth Attract Mode state (purely visual AI demo, zero score/audio side effects).
  const idleSinceRef = useRef(0);
  const idlePointerAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const attractModeRef = useRef(false);
  const attractStartTsRef = useRef(0);
  const attractNotesRef = useRef<PulseNote[]>([]);
  const attractComboRef = useRef(0);
  const [isAttractMode, setIsAttractMode] = useState(false);

  // Track pointer position for IDLE Attract Mode inactivity anchor.
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);

  const [themeId, setThemeId] = useState<ThemeId>(readStoredTheme);
  const themeRef = useRef<ThemeId>(themeId);
  const [difficultyId, setDifficultyId] = useState<DifficultyId>(readStoredDifficulty);
  const difficultyRef = useRef<DifficultyId>(difficultyId);
  const [flowMode, setFlowMode] = useState<FlowMode>(readStoredFlow);
  const flowRef = useRef<FlowMode>(flowMode);
  const [achievements, setAchievements] = useState<AchievementProgress>(readAchievementProgress);
  const achievementsRef = useRef<AchievementProgress>(achievements);
  const [newlyUnlockedIds, setNewlyUnlockedIds] = useState<AchievementId[]>([]);
  const [runEarnedIds, setRunEarnedIds] = useState<AchievementId[]>([]);
  const [badgesOpen, setBadgesOpen] = useState(false);
  const badgesOpenRef = useRef(false);
  const [howToOpen, setHowToOpen] = useState(false);
  const howToOpenRef = useRef(false);
  const [hud, setHud] = useState<GameSnapshot>(INITIAL_SNAPSHOT);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [proTargetScore, setProTargetScore] = useState(0);
  const [calibrationMs, setCalibrationMs] = useState(readCalibration);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(readLeaderboard);
  const [initials, setInitials] = useState('C9X');
  const [scoreSaved, setScoreSaved] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const calibrationRef = useRef(calibrationMs);
  const fullscreenSupported = typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  const activeTheme = THEMES[themeId];

  const clearResultIdleTimer = useCallback(() => {
    if (resultIdleTimerRef.current !== null) {
      window.clearTimeout(resultIdleTimerRef.current);
      resultIdleTimerRef.current = null;
    }
  }, []);

  const exitAttractMode = useCallback(() => {
    idleSinceRef.current = performance.now();
    idlePointerAnchorRef.current = lastPointerPosRef.current;
    if (!attractModeRef.current) return;
    attractModeRef.current = false;
    attractNotesRef.current = [];
    attractHoldRef.current = null;
    attractBurstEnergyRef.current = 0;
    attractBurstEndTimeRef.current = null;
    attractComboRef.current = 0;
    particlesRef.current = [];
    feedbackRef.current = null;
    snapDronePointer(dronePointerRef.current, -Math.PI / 2, droneTrailRef.current);
    shakeRef.current = 0;
    setIsAttractMode(false);
  }, []);

  const updateBadgesOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setBadgesOpen((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      badgesOpenRef.current = resolved;
      return resolved;
    });
  }, []);

  const updateHowToOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setHowToOpen((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      howToOpenRef.current = resolved;
      return resolved;
    });
  }, []);

  const isGameplayCursorHidden = hud.phase === 'PLAYING' || hud.phase === 'RESUMING';

  useEffect(() => {
    setDocumentCursorHidden(isGameplayCursorHidden);
    return () => setDocumentCursorHidden(false);
  }, [isGameplayCursorHidden]);

  useEffect(() => {
    const onWindowFocus = () => {
      if (stateRef.current.phase === 'PLAYING' || stateRef.current.phase === 'RESUMING') {
        setDocumentCursorHidden(true);
      }
    };
    window.addEventListener('focus', onWindowFocus);
    return () => {
      window.removeEventListener('focus', onWindowFocus);
      setDocumentCursorHidden(false);
    };
  }, []);

  // Close the top-right popovers when clicking outside them.
  useEffect(() => {
    if (!badgesOpen && !howToOpen) return;
    const onOutsidePointerDown = (event: PointerEvent) => {
      if (badgesOpen && !(event.target instanceof HTMLElement && event.target.closest('.badges-anchor'))) {
        updateBadgesOpen(false);
      }
      if (howToOpen && !(event.target instanceof HTMLElement && event.target.closest('.howto-anchor'))) {
        updateHowToOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutsidePointerDown);
    return () => window.removeEventListener('pointerdown', onOutsidePointerDown);
  }, [badgesOpen, howToOpen, updateBadgesOpen, updateHowToOpen]);

  const ensureIdleBgm = useCallback(async (fadeSec = 0.4) => {
    if (stateRef.current.phase !== 'IDLE' && stateRef.current.phase !== 'RESULT') return;
    if (startingRef.current) return;
    const running = await audio.tryResume();
    if (!running || startingRef.current) return;
    if (stateRef.current.phase === 'IDLE' || stateRef.current.phase === 'RESULT') {
      sequencer.startIdle(themeRef.current, fadeSec);
    }
  }, [audio, sequencer]);

  // Attempt autoplay on mount and unlock IDLE ambient BGM smoothly on first user interaction.
  useEffect(() => {
    let unlocked = false;

    const unlockIdle = (event: Event) => {
      if (unlocked) return;
      // If the user's very first action is launching a run, startGame handles audio directly.
      if (
        event instanceof KeyboardEvent &&
        event.code === 'Space' &&
        stateRef.current.phase === 'IDLE'
      ) {
        unlocked = true;
        cleanup();
        return;
      }
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('[data-start-run="true"]')
      ) {
        unlocked = true;
        cleanup();
        return;
      }

      unlocked = true;
      cleanup();
      void ensureIdleBgm(0.4);
    };

    const cleanup = () => {
      window.removeEventListener('pointerdown', unlockIdle, true);
      window.removeEventListener('keydown', unlockIdle, true);
    };

    window.addEventListener('pointerdown', unlockIdle, true);
    window.addEventListener('keydown', unlockIdle, true);

    void audio.tryResume().then((running) => {
      if (running && stateRef.current.phase === 'IDLE' && !startingRef.current) {
        unlocked = true;
        cleanup();
        sequencer.startIdle(themeRef.current, 0.4);
      }
    });

    return () => {
      cleanup();
      clearResultIdleTimer();
      sequencer.stopIdle(0.05);
    };
  }, [audio, clearResultIdleTimer, ensureIdleBgm, sequencer]);

  const selectTheme = useCallback((nextTheme: ThemeId) => {
    themeRef.current = nextTheme;
    setThemeId(nextTheme);
    saveStoredTheme(nextTheme);
    idleSinceRef.current = performance.now();

    if (stateRef.current.phase === 'IDLE') {
      void audio.tryResume().then((running) => {
        if (!running || stateRef.current.phase !== 'IDLE') return;
        if (sequencer.isIdleRunning()) {
          sequencer.switchIdleTheme(nextTheme, 0.35);
        } else {
          sequencer.startIdle(nextTheme, 0.4);
        }
      });
    } else if (stateRef.current.phase === 'RESULT' && sequencer.isIdleRunning()) {
      sequencer.switchIdleTheme(nextTheme, 0.35);
    }
  }, [audio, sequencer]);

  const selectDifficulty = useCallback((nextDifficulty: DifficultyId) => {
    difficultyRef.current = nextDifficulty;
    setDifficultyId(nextDifficulty);
    saveStoredDifficulty(nextDifficulty);
    idleSinceRef.current = performance.now();
  }, []);

  const selectFlow = useCallback((nextFlow: FlowMode) => {
    flowRef.current = nextFlow;
    setFlowMode(nextFlow);
    saveStoredFlow(nextFlow);
    idleSinceRef.current = performance.now();
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      if (stateRef.current.phase === 'PLAYING' || stateRef.current.phase === 'RESUMING') {
        setDocumentCursorHidden(true);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch (error) {
      console.error('Unable to toggle fullscreen mode.', error);
    }
  }, []);

  const spawnParticles = useCallback((angle: number, judgment: Judgment) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const minDim = Math.min(canvas.clientWidth, canvas.clientHeight);
    const parryRadius = minDim * 0.145;
    const spawnRadius = minDim * 0.355;
    const hudClearance = canvas.clientWidth <= 540 ? 164 : 120;
    const centerX = canvas.clientWidth / 2;
    const centerY = Math.max(canvas.clientHeight * 0.565, spawnRadius + hudClearance);
    const x = centerX + Math.cos(angle) * parryRadius;
    const y = centerY + Math.sin(angle) * parryRadius;
    const colors = THEMES[themeRef.current].canvas.particleColors[judgment];
    const count = judgment === 'PERFECT' ? 24 : judgment === 'GREAT' ? 18 : judgment === 'MISS' ? 8 : 10;

    for (let i = 0; i < count; i++) {
      const spread = judgment === 'PERFECT' || judgment === 'GREAT' ? 0.9 : 1.4;
      const direction = angle + (Math.random() - 0.5) * spread;
      const speed = 120 + Math.random() * (judgment === 'PERFECT' ? 260 : 200);
      const tangent = (Math.random() - 0.5) * 90;
      particlesRef.current.push({
        x,
        y,
        vx: Math.cos(direction) * speed + Math.cos(angle + Math.PI / 2) * tangent,
        vy: Math.sin(direction) * speed + Math.sin(angle + Math.PI / 2) * tangent,
        life: 0.24 + Math.random() * 0.25,
        maxLife: 0.49,
        color: colors[i % colors.length],
        size: 2 + Math.random() * (judgment === 'PERFECT' ? 3.5 : 2.5),
        rotation: Math.random() * Math.PI * 2,
      });
    }
  }, []);

  const triggerBurst = useCallback(() => {
    const snapshot = stateRef.current;
    if (snapshot.phase !== 'PLAYING' || !snapshot.burstReady || snapshot.burstActive) return;
    const trackTime = Math.max(0, audio.getTrackTime());
    burstEndTrackTimeRef.current = trackTime + BURST_DURATION_SEC;
    snapshot.burstActive = true;
    snapshot.burstReady = false;
    snapshot.burstEnergy = BURST_MAX_ENERGY;
    snapshot.burstTimeLeft = BURST_DURATION_SEC;
    audio.playBurstActivate();
    setHud({ ...snapshot });
  }, [audio]);

  const triggerParry = useCallback((source = 'key') => {
    if (stateRef.current.phase !== 'PLAYING') return;
    // A hold is in progress: extra presses must not consume other notes (none exist inside a hold window).
    if (activeHoldRef.current) return;
    const trackTime = Math.max(0, audio.getTrackTime());
    const judgedTime = trackTime - calibrationRef.current / 1000;
    const snapshot = stateRef.current;
    const perfectBonusMs = snapshot.burstActive ? BURST_PERFECT_BONUS_MS : 0;
    const result = evaluateParry(notesRef.current, judgedTime, perfectBonusMs);
    if (!result) return;

    impactAngleRef.current = result.note.angle;
    const clutchMultiplier = result.note.hitTime >= CLUTCH_START_SEC ? 3 : 1;
    const burstMultiplier = snapshot.burstActive ? 2 : 1;

    if (result.judgment === 'MISS') {
      snapshot.combo = 0;
      snapshot.missCount += 1;
      adjustBurstEnergy(snapshot, -BURST_LOSS_MISS);
      shakeRef.current = 12;
      spawnParticles(result.note.angle, 'MISS');
    } else {
      settleDronePointerAtAngle(dronePointerRef.current, result.note.angle, droneTrailRef.current);

      snapshot.combo += 1;
      const comboMultiplier = getComboMultiplier(snapshot.combo);
      const difficultyMultiplier = DIFFICULTIES[difficultyRef.current].scoreMultiplier;
      snapshot.maxCombo = Math.max(snapshot.maxCombo, snapshot.combo);
      snapshot.score += Math.round(
        result.baseScore * clutchMultiplier * burstMultiplier * comboMultiplier * difficultyMultiplier,
      );
      snapshot.timingSumMs += result.signedDeltaMs;
      snapshot.absTimingSumMs += result.deltaMs;
      snapshot.timingCount += 1;
      if (result.judgment === 'PERFECT') {
        snapshot.perfectCount += 1;
        adjustBurstEnergy(snapshot, BURST_GAIN_PERFECT);
      } else if (result.judgment === 'GREAT') {
        snapshot.greatCount += 1;
      } else if (result.judgment === 'GOOD') {
        snapshot.goodCount += 1;
        adjustBurstEnergy(snapshot, BURST_GAIN_GOOD);
      }

      shakeRef.current = result.judgment === 'PERFECT' ? 7 : 3;
      spawnParticles(result.note.angle, result.judgment);
    }

    snapshot.lastJudgment = result.judgment;
    feedbackRef.current = { judgment: result.judgment, time: judgedTime, x: 0, y: 0 };
    const beatDuration = 60 / THEMES[themeRef.current].bpm;
    audio.playParrySfx(result.judgment, snapshot.combo, themeRef.current, judgedTime, beatDuration);

    if (result.note.type === 'hold') {
      activeHoldRef.current = { note: result.note, source, down: true };
      const remainingSec = Math.max(0.05, (result.note.endTime ?? result.note.hitTime) - judgedTime);
      audio.startHoldCharge(remainingSec, result.note.hitTime >= CLUTCH_START_SEC);
    }
    setHud({ ...snapshot });
  }, [audio, spawnParticles]);

  /** Settles the active hold: manual release, or auto-complete (held past endTime + grace). */
  const endActiveHold = useCallback((judgedTime: number, mode: 'release' | 'auto') => {
    const active = activeHoldRef.current;
    if (!active) return;
    activeHoldRef.current = null;
    const note = active.note;
    const snapshot = stateRef.current;
    const result = mode === 'auto'
      ? { outcome: 'perfect' as const, judgment: 'PERFECT' as const, baseScore: 200, remainingMs: 0, progress: 1 }
      : evaluateHoldRelease(note, judgedTime);

    if (result.judgment) {
      note.holdState = 'completed';
      note.holdProgress = 1;
      snapshot.combo += 1;
      snapshot.maxCombo = Math.max(snapshot.maxCombo, snapshot.combo);
      const clutchMultiplier = note.hitTime >= CLUTCH_START_SEC ? 3 : 1;
      const burstMultiplier = snapshot.burstActive ? 2 : 1;
      const difficultyMultiplier = DIFFICULTIES[difficultyRef.current].scoreMultiplier;
      snapshot.score += Math.round(
        result.baseScore * clutchMultiplier * burstMultiplier * getComboMultiplier(snapshot.combo) * difficultyMultiplier,
      );
      adjustBurstEnergy(snapshot, BURST_GAIN_HOLD_COMPLETE);
      if (result.judgment === 'PERFECT') snapshot.perfectCount += 1;
      else snapshot.goodCount += 1;
      snapshot.lastJudgment = result.judgment;
      feedbackRef.current = { judgment: result.judgment, time: judgedTime, x: 0, y: 0 };
      impactAngleRef.current = note.angle;
      shakeRef.current = result.judgment === 'PERFECT' ? 6 : 3;
      spawnParticles(note.angle, result.judgment);
      audio.releaseHoldCharge(result.outcome);
    } else {
      note.holdState = 'broken';
      note.holdProgress = result.progress;
      snapshot.combo = 0;
      snapshot.missCount += 1;
      adjustBurstEnergy(snapshot, -BURST_LOSS_MISS);
      snapshot.lastJudgment = 'MISS';
      feedbackRef.current = { judgment: 'MISS', time: judgedTime, x: 0, y: 0 };
      impactAngleRef.current = note.angle;
      shakeRef.current = 8;
      spawnParticles(note.angle, 'MISS');
      audio.releaseHoldCharge('early_release');
    }
    setHud({ ...snapshot });
  }, [audio, spawnParticles]);

  /** Drops any hold state and silences the charge synth (Reset / RESULT / menu / unmount). */
  const clearActiveHold = useCallback((forceHard = false) => {
    activeHoldRef.current = null;
    audio.stopHoldChargeImmediate(forceHard);
  }, [audio]);

  const startGame = useCallback(async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    exitAttractMode();
    updateBadgesOpen(false);
    updateHowToOpen(false);
    setNewlyUnlockedIds([]);
    setRunEarnedIds([]);
    usedPauseRef.current = false;
    burstEndTrackTimeRef.current = null;
    clearActiveHold();
    clearResultIdleTimer();
    resumeStartTsRef.current = null;
    resumingCommitRef.current = false;
    setDocumentCursorHidden(true);

    try {
      // Smoothly fade out IDLE BGM over 150ms into gameplay.
      sequencer.stopIdle(0.15);
      const startCtxTime = await audio.startTrack();
      audio.playStartCue(startCtxTime, themeRef.current);
      sequencer.start(startCtxTime, themeRef.current);
      const activeBeatDuration = 60 / THEMES[themeRef.current].bpm;
      const diffMultiplier = DIFFICULTIES[difficultyRef.current].scoreMultiplier;
      const notes = generateBeatmap(activeBeatDuration, difficultyRef.current, flowRef.current);
      notesRef.current = notes;
      const benchmark = generateProBenchmark(notes, diffMultiplier);
      benchmarkRef.current = benchmark;
      setProTargetScore(benchmark.reduce((total, event) => total + event.score, 0));
      particlesRef.current = [];
      feedbackRef.current = null;
      const firstNote = selectNextTargetNote(notes);
      const initialAngle = firstNote ? firstNote.angle : -Math.PI / 2;
      snapDronePointer(dronePointerRef.current, initialAngle, droneTrailRef.current);
      impactAngleRef.current = 0;
      shakeRef.current = 0;
      pausedTrackTimeRef.current = 0;

      stateRef.current = { ...INITIAL_SNAPSHOT, phase: 'PLAYING' };
      scoreSavedRef.current = false;
      setScoreSaved(false);
      setStorageError(null);
      setDocumentCursorHidden(true);
      setHud({ ...stateRef.current });
    } catch (error) {
      console.error('Unable to start the audio engine.', error);
      setDocumentCursorHidden(false);
      setStorageError('AUDIO COULD NOT START — CLICK TO RETRY');
    } finally {
      startingRef.current = false;
    }
  }, [audio, clearActiveHold, clearResultIdleTimer, exitAttractMode, sequencer, updateBadgesOpen, updateHowToOpen]);

  const pauseGame = useCallback(() => {
    const phase = stateRef.current.phase;
    if (phase !== 'PLAYING' && phase !== 'RESUMING') return;

    usedPauseRef.current = true;
    if (phase === 'PLAYING') {
      pausedTrackTimeRef.current = Math.max(0, audio.getTrackTime());
      // Freeze an in-flight hold: keep its progress, kill the charge synth before the clock stops.
      const heldNote = activeHoldRef.current?.note;
      if (heldNote) {
        freezeHoldProgress(heldNote, pausedTrackTimeRef.current - calibrationRef.current / 1000);
      }
      audio.stopHoldChargeImmediate(true);
      sequencer.pause();
      void audio.suspendGameplay();
    } else {
      resumeStartTsRef.current = null;
      resumingCommitRef.current = false;
    }
    droneTrailRef.current = [];
    dronePointerRef.current.snapPop = 0;

    stateRef.current = { ...stateRef.current, phase: 'PAUSED' };
    setDocumentCursorHidden(false);
    setHud({ ...stateRef.current });
  }, [audio, sequencer]);

  const beginResume = useCallback(() => {
    if (stateRef.current.phase !== 'PAUSED') return;
    resumeStartTsRef.current = performance.now();
    resumingCommitRef.current = false;
    stateRef.current = { ...stateRef.current, phase: 'RESUMING' };
    setDocumentCursorHidden(true);
    setHud({ ...stateRef.current });
  }, []);

  const restartRun = useCallback(async () => {
    if (startingRef.current) return;
    resumeStartTsRef.current = null;
    resumingCommitRef.current = false;
    clearActiveHold(true);
    sequencer.stop();
    await audio.abortGameplayAndResume();
    await startGame();
  }, [audio, clearActiveHold, sequencer, startGame]);

  const goToMainMenu = useCallback(async () => {
    clearResultIdleTimer();
    exitAttractMode();
    updateBadgesOpen(false);
    updateHowToOpen(false);
    resumeStartTsRef.current = null;
    resumingCommitRef.current = false;
    burstEndTrackTimeRef.current = null;
    clearActiveHold(true);
    sequencer.stop();

    await audio.abortGameplayAndResume();
    notesRef.current = [];
    benchmarkRef.current = [];
    particlesRef.current = [];
    feedbackRef.current = null;
    snapDronePointer(dronePointerRef.current, -Math.PI / 2, droneTrailRef.current);
    impactAngleRef.current = 0;
    shakeRef.current = 0;
    pausedTrackTimeRef.current = 0;

    stateRef.current = { ...INITIAL_SNAPSHOT };
    scoreSavedRef.current = false;
    setScoreSaved(false);
    setStorageError(null);
    setDocumentCursorHidden(false);
    setHud({ ...stateRef.current });

    if (!sequencer.isIdleRunning()) {
      sequencer.startIdle(themeRef.current, 0.05);
    } else {
      sequencer.switchIdleTheme(themeRef.current, 0.05);
    }
  }, [audio, clearActiveHold, clearResultIdleTimer, exitAttractMode, sequencer, updateBadgesOpen, updateHowToOpen]);

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    audio.setMuted(nextMuted);
    setMuted(nextMuted);
    if (!nextMuted && stateRef.current.phase === 'IDLE' && !sequencer.isIdleRunning()) {
      void ensureIdleBgm(0.4);
    }
  }, [audio, ensureIdleBgm, muted, sequencer]);

  // Unconditionally block browser context menu across all phases so right-click never leaks
  // (e.g. "Save image as..." / XDM) over .game-shell or <canvas>.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('contextmenu', onContextMenu, { capture: true });
    return () => window.removeEventListener('contextmenu', onContextMenu, { capture: true });
  }, []);

  // Auto-pause cleanly whenever the browser tab loses visibility during active gameplay.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (
        document.hidden &&
        (stateRef.current.phase === 'PLAYING' || stateRef.current.phase === 'RESUMING')
      ) {
        pauseGame();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [pauseGame]);

  // Reset the 25s idle timer on keydown, pointerdown, wheel, and pointermove (> 8px).
  // Exit active Attract Mode only on keydown or pointerdown without starting a phantom run.
  useEffect(() => {
    const onWakeCapture = (event: Event) => {
      if (stateRef.current.phase !== 'IDLE') return;
      if (attractModeRef.current) {
        event.preventDefault();
        event.stopPropagation();
        exitAttractMode();
        return;
      }
      idleSinceRef.current = performance.now();
    };
    const onIdleWheel = () => {
      if (stateRef.current.phase === 'IDLE' && !attractModeRef.current) {
        idleSinceRef.current = performance.now();
      }
    };
    window.addEventListener('keydown', onWakeCapture, true);
    window.addEventListener('pointerdown', onWakeCapture, true);
    window.addEventListener('wheel', onIdleWheel, { passive: true });
    return () => {
      window.removeEventListener('keydown', onWakeCapture, true);
      window.removeEventListener('pointerdown', onWakeCapture, true);
      window.removeEventListener('wheel', onIdleWheel);
    };
  }, [exitAttractMode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (attractModeRef.current) return;
      const inEditable =
        event.target instanceof HTMLElement &&
        Boolean(event.target.closest('input, textarea, select, [contenteditable="true"]'));

      if (event.code === 'Escape' || (event.code === 'KeyP' && !inEditable)) {
        if (stateRef.current.phase === 'PLAYING' || stateRef.current.phase === 'RESUMING') {
          event.preventDefault();
          pauseGame();
        } else if (stateRef.current.phase === 'PAUSED') {
          event.preventDefault();
          beginResume();
        } else if (stateRef.current.phase === 'IDLE' && (badgesOpenRef.current || howToOpenRef.current)) {
          event.preventDefault();
          updateBadgesOpen(false);
          updateHowToOpen(false);
        }
        return;
      }

      if (
        event.code === 'ShiftLeft' ||
        event.code === 'ShiftRight' ||
        (event.code === 'KeyE' && !inEditable)
      ) {
        if (stateRef.current.phase === 'PLAYING' && stateRef.current.burstReady) {
          event.preventDefault();
          triggerBurst();
        }
        return;
      }

      if (
        event.code !== 'Space' ||
        (event.target instanceof HTMLElement && event.target.closest('button, input, textarea, select, [contenteditable="true"]'))
      ) return;

      event.preventDefault();
      if (stateRef.current.phase === 'PLAYING') {
        triggerParry('key');
      } else if (stateRef.current.phase === 'IDLE') {
        void startGame();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [beginResume, pauseGame, startGame, triggerBurst, triggerParry, updateBadgesOpen, updateHowToOpen]);

  // Hold release handling: keyup / pointerup / pointercancel / window.blur / unmount.
  useEffect(() => {
    const releaseSource = (source: string) => {
      const active = activeHoldRef.current;
      if (!active || active.source !== source) return;
      if (stateRef.current.phase === 'PLAYING') {
        const judgedTime = Math.max(0, audio.getTrackTime()) - calibrationRef.current / 1000;
        endActiveHold(judgedTime, 'release');
      } else {
        // Released while PAUSED / RESUMING: resolved softly on resume.
        active.down = false;
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') releaseSource('key');
    };
    const onPointerUp = (event: PointerEvent) => releaseSource('pointer:' + event.pointerId);
    const onBlur = () => {
      const active = activeHoldRef.current;
      if (!active) return;
      // Losing focus swallows the matching keyup/pointerup: pause safely and treat input as released.
      if (stateRef.current.phase === 'PLAYING') pauseGame();
      active.down = false;
    };
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('blur', onBlur);
      activeHoldRef.current = null;
      audio.stopHoldChargeImmediate();
    };
  }, [audio, endActiveHold, pauseGame]);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      const pos = { x: event.clientX, y: event.clientY };
      lastPointerPosRef.current = pos;

      if (stateRef.current.phase === 'IDLE' && !attractModeRef.current) {
        const idleAnchor = idlePointerAnchorRef.current;
        if (!idleAnchor) {
          idlePointerAnchorRef.current = pos;
        } else if (Math.hypot(pos.x - idleAnchor.x, pos.y - idleAnchor.y) > 8) {
          idlePointerAnchorRef.current = pos;
          idleSinceRef.current = performance.now();
        }
      }
    };

    const onActivity = () => {
      if (stateRef.current.phase === 'RESULT') lastActivityRef.current = performance.now();
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerdown', onActivity);
    window.addEventListener('keydown', onActivity);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
    };
  }, []);

  const updateCalibration = useCallback((value: number) => {
    const next = Math.max(-150, Math.min(150, value));
    calibrationRef.current = next;
    setCalibrationMs(next);
    try {
      window.localStorage.setItem(CALIBRATION_KEY, String(next));
      setStorageError(null);
    } catch (error) {
      console.error('Unable to save audio calibration.', error);
      setStorageError('AUDIO OFFSET COULD NOT BE SAVED');
    }
  }, []);

  const saveScore = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (scoreSavedRef.current) return;
    const entry: LeaderboardEntry = {
      initials: initials.toUpperCase(),
      score: stateRef.current.score,
      maxCombo: stateRef.current.maxCombo,
      edition: themeRef.current,
      difficulty: difficultyRef.current,
      flow: flowRef.current,
    };
    const next = [...leaderboard, entry].sort((a, b) => b.score - a.score).slice(0, 10);
    try {
      window.localStorage.setItem(LEADERBOARD_KEY, JSON.stringify(next));
    } catch (error) {
      console.error('Unable to save the SkyCore leaderboard.', error);
      setStorageError('SCORE COULD NOT BE SAVED TO THIS DEVICE');
      return;
    }
    setStorageError(null);
    scoreSavedRef.current = true;
    setScoreSaved(true);
    setLeaderboard(next);
  }, [initials, leaderboard]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resizeCanvas = () => {
      const bounds = canvas.getBoundingClientRect();
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const pixelWidth = Math.max(1, Math.round(bounds.width * dpr));
      const pixelHeight = Math.max(1, Math.round(bounds.height * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      canvas.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const observer = new ResizeObserver(resizeCanvas);
    observer.observe(canvas);
    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resizeCanvas);
    };
  }, []);

  useEffect(() => {
    let lastTs = performance.now();
    let lastHudSync = 0;

    const loop = (ts: number) => {
      const dt = Math.min((ts - lastTs) / 1000, 0.05);
      lastTs = ts;

      const snapshot = stateRef.current;
      const isFrozen = snapshot.phase === 'PAUSED' || snapshot.phase === 'RESUMING';

      if (!isFrozen) {
        droneTrailRef.current = droneTrailRef.current
          .map((point) => ({ ...point, life: point.life - dt }))
          .filter((point) => point.life > 0);
        dronePointerRef.current.snapPop = Math.max(
          0,
          dronePointerRef.current.snapPop - dt / POINTER_POP_DECAY_SEC,
        );
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          let resumeCountdown: ResumeCountdownState | null = null;

          if (snapshot.phase === 'RESUMING' && resumeStartTsRef.current !== null) {
            const elapsed = (ts - resumeStartTsRef.current) / 1000;
            if (elapsed < RESUME_COUNTDOWN_SEC) {
              const stepDur = RESUME_COUNTDOWN_SEC / RESUME_LABELS.length;
              const idx = Math.min(RESUME_LABELS.length - 1, Math.floor(elapsed / stepDur));
              const localProgress = (elapsed - idx * stepDur) / stepDur;
              resumeCountdown = { label: RESUME_LABELS[idx], progress: localProgress };
            } else if (!resumingCommitRef.current) {
              resumingCommitRef.current = true;
              void audio.resumeGameplay().then(() => {
                resumingCommitRef.current = false;
                if (stateRef.current.phase !== 'RESUMING') {
                  if (stateRef.current.phase === 'PAUSED') {
                    sequencer.pause();
                    void audio.suspendGameplay();
                  }
                  return;
                }
                resumeStartTsRef.current = null;
                const resumedTarget = selectNextTargetNote(notesRef.current);
                snapDronePointer(
                  dronePointerRef.current,
                  resumedTarget ? resumedTarget.angle : dronePointerRef.current.angle,
                  droneTrailRef.current,
                );
                sequencer.resume();
                stateRef.current = { ...stateRef.current, phase: 'PLAYING' };
                const resumedHold = activeHoldRef.current;
                if (resumedHold) {
                  if (resumedHold.down) {
                    // Still held: keep charging the remaining part of the hold.
                    const resumeTime = pausedTrackTimeRef.current - calibrationRef.current / 1000;
                    const remainingSec = Math.max(0.05, (resumedHold.note.endTime ?? resumeTime) - resumeTime);
                    audio.startHoldCharge(remainingSec, resumedHold.note.hitTime >= CLUTCH_START_SEC);
                  } else {
                    // Released during pause: soft-close (no MISS, no combo break, no score).
                    resumedHold.note.holdState = 'completed';
                    activeHoldRef.current = null;
                  }
                }
                setHud({ ...stateRef.current });
              });
            }
          }

          const activeBeatDuration = 60 / THEMES[themeRef.current].bpm;

          // Trigger Booth Attract Mode after 25s of IDLE inactivity.
          if (snapshot.phase === 'IDLE' && idleSinceRef.current === 0) {
            idleSinceRef.current = ts;
          }
          if (
            snapshot.phase === 'IDLE' &&
            !attractModeRef.current &&
            !badgesOpenRef.current &&
            !howToOpenRef.current &&
            ts - idleSinceRef.current >= ATTRACT_IDLE_MS
          ) {
            attractModeRef.current = true;
            attractStartTsRef.current = ts;
            attractComboRef.current = 0;
            attractBurstEnergyRef.current = 0;
            attractBurstEndTimeRef.current = null;
            attractNotesRef.current = generateBeatmap(activeBeatDuration, 'pro', flowRef.current);
            particlesRef.current = [];
            feedbackRef.current = null;
            const firstAttract = selectNextTargetNote(attractNotesRef.current);
            snapDronePointer(
              dronePointerRef.current,
              firstAttract ? firstAttract.angle : -Math.PI / 2,
              droneTrailRef.current,
            );
            setIsAttractMode(true);
          }

          const isAttract = snapshot.phase === 'IDLE' && attractModeRef.current;
          const attractTime = isAttract ? ((ts - attractStartTsRef.current) / 1000) % TRACK_DURATION : 0;
          if (isAttract && attractTime < 0.08 && attractNotesRef.current.every((note) => note.resolved)) {
            attractNotesRef.current = generateBeatmap(activeBeatDuration, 'pro', flowRef.current);
            attractComboRef.current = 0;
            attractBurstEnergyRef.current = 0;
            attractBurstEndTimeRef.current = null;
            const firstAttract = selectNextTargetNote(attractNotesRef.current);
            snapDronePointer(
              dronePointerRef.current,
              firstAttract ? firstAttract.angle : -Math.PI / 2,
              droneTrailRef.current,
            );
          }

          const trackTime = snapshot.phase === 'PLAYING'
            ? Math.max(0, audio.getTrackTime())
            : isFrozen
              ? pausedTrackTimeRef.current
              : isAttract
                ? attractTime
                : ts / 1000;
          const renderTime = snapshot.phase === 'PLAYING' || isFrozen
            ? trackTime - calibrationRef.current / 1000
            : trackTime;

          if (isAttract) {
            if (attractBurstEndTimeRef.current !== null && attractTime >= attractBurstEndTimeRef.current) {
              attractBurstEndTimeRef.current = null;
              attractBurstEnergyRef.current = 0;
            }
            const botHold = attractHoldRef.current;
            const nextAttract = botHold ? null : selectNextTargetNote(attractNotesRef.current);
            if (botHold) {
              if (attractTime < botHold.hitTime - 0.1) {
                // Demo loop wrapped around: drop the stale hold.
                attractHoldRef.current = null;
              } else {
                botHold.holdProgress = getHoldProgress(botHold, attractTime);
                if (attractTime >= (botHold.endTime ?? botHold.hitTime)) {
                  botHold.holdState = 'completed';
                  botHold.holdProgress = 1;
                  attractHoldRef.current = null;
                  attractComboRef.current += 1;
                  if (attractBurstEndTimeRef.current === null) {
                    attractBurstEnergyRef.current = Math.min(
                      BURST_MAX_ENERGY,
                      attractBurstEnergyRef.current + BURST_GAIN_HOLD_COMPLETE,
                    );
                    if (attractBurstEnergyRef.current >= BURST_MAX_ENERGY) {
                      attractBurstEndTimeRef.current = attractTime + BURST_DURATION_SEC;
                    }
                  }
                  feedbackRef.current = { judgment: 'PERFECT', time: attractTime, x: 0, y: 0 };
                  spawnParticles(botHold.angle, 'PERFECT');
                }
              }
            }
            if (nextAttract) {
              updateDronePointer(
                dronePointerRef.current,
                nextAttract,
                attractTime,
                dt,
                droneTrailRef.current,
              );

              if (attractTime >= nextAttract.hitTime - 0.008) {
                nextAttract.resolved = true;
                if (nextAttract.type === 'hold') {
                  nextAttract.holdState = 'holding';
                  nextAttract.holdProgress = 0;
                  attractHoldRef.current = nextAttract;
                }
                impactAngleRef.current = nextAttract.angle;
                settleDronePointerAtAngle(
                  dronePointerRef.current,
                  nextAttract.angle,
                  droneTrailRef.current,
                );
                attractComboRef.current += 1;
                const demoJudgment: Judgment = nextAttract.id % 5 === 0 ? 'GREAT' : 'PERFECT';
                if (demoJudgment === 'PERFECT' && attractBurstEndTimeRef.current === null) {
                  attractBurstEnergyRef.current = Math.min(
                    BURST_MAX_ENERGY,
                    attractBurstEnergyRef.current + BURST_GAIN_PERFECT,
                  );
                  if (attractBurstEnergyRef.current >= BURST_MAX_ENERGY) {
                    attractBurstEndTimeRef.current = attractTime + BURST_DURATION_SEC;
                  }
                }
                feedbackRef.current = { judgment: demoJudgment, time: attractTime, x: 0, y: 0 };
                spawnParticles(nextAttract.angle, demoJudgment);
              }
            }
          }

          if (snapshot.phase === 'PLAYING') {
            sequencer.update();
            const judgedTime = renderTime;
            const missed = consumeMissedNotes(notesRef.current, judgedTime);
            if (missed.length > 0) {
              snapshot.combo = 0;
              snapshot.missCount += missed.length;
              adjustBurstEnergy(snapshot, -BURST_LOSS_MISS * missed.length);
              snapshot.lastJudgment = 'MISS';
              shakeRef.current = 9;
              impactAngleRef.current = missed[0].angle;
              for (const note of missed) spawnParticles(note.angle, 'MISS');
              feedbackRef.current = { judgment: 'MISS', time: judgedTime, x: 0, y: 0 };
              audio.playParrySfx('MISS', 0, themeRef.current, judgedTime, activeBeatDuration);
            }

            if (burstEndTrackTimeRef.current !== null) {
              const remainingBurst = burstEndTrackTimeRef.current - trackTime;
              if (remainingBurst <= 0) {
                burstEndTrackTimeRef.current = null;
                snapshot.burstActive = false;
                snapshot.burstReady = false;
                snapshot.burstEnergy = 0;
                snapshot.burstTimeLeft = 0;
                audio.playBurstEnd();
              } else {
                const clampedRemaining = Math.min(BURST_DURATION_SEC, remainingBurst);
                snapshot.burstActive = true;
                snapshot.burstReady = false;
                snapshot.burstTimeLeft = clampedRemaining;
                snapshot.burstEnergy = (clampedRemaining / BURST_DURATION_SEC) * BURST_MAX_ENERGY;
              }
            }

            const heldNow = activeHoldRef.current;
            if (heldNow) {
              heldNow.note.holdProgress = getHoldProgress(heldNow.note, judgedTime);
              if (isHoldAutoComplete(heldNow.note, judgedTime)) endActiveHold(judgedTime, 'auto');
            }

            const nextNote = selectNextTargetNote(notesRef.current);
            if (nextNote) {
              updateDronePointer(
                dronePointerRef.current,
                nextNote,
                judgedTime,
                dt,
                droneTrailRef.current,
              );
            }

            snapshot.isClutch = trackTime >= CLUTCH_START_SEC;
            snapshot.timeLeft = computeDisplayTimeLeft(trackTime, activeBeatDuration);
            snapshot.ghostScore = benchmarkRef.current.reduce(
              (total, event) => total + (event.hitTime <= trackTime ? event.score : 0),
              0,
            );
            if (trackTime >= TRACK_DURATION) {
              sequencer.stop();
              snapshot.phase = 'RESULT';
              snapshot.isClutch = false;
              snapshot.timeLeft = 0;
              burstEndTrackTimeRef.current = null;
              snapshot.burstActive = false;
              snapshot.burstReady = false;
              snapshot.burstTimeLeft = 0;
              lastActivityRef.current = performance.now();
              notesRef.current = [];
              clearActiveHold();
              setDocumentCursorHidden(false);

              // Deterministically evaluate & persist arcade achievements BEFORE rendering RESULT.
              const finalBenchmark = Math.max(
                snapshot.ghostScore,
                benchmarkRef.current.reduce((sum, event) => sum + event.score, 0),
                1,
              );
              const judgedCount =
                snapshot.perfectCount + snapshot.greatCount + snapshot.goodCount + snapshot.missCount;
              const finalAccuracyPct = judgedCount > 0
                ? ((snapshot.perfectCount + snapshot.greatCount * 0.75 + snapshot.goodCount * 0.4) / judgedCount) * 100
                : 0;
              const avgMs = snapshot.timingCount > 0 ? snapshot.timingSumMs / snapshot.timingCount : null;
              const meanAbsMs = snapshot.timingCount > 0 ? snapshot.absTimingSumMs / snapshot.timingCount : null;
              const storedProgress = readAchievementProgress();
              const mergedProgress: AchievementProgress = {
                unlockedIds: [...new Set([...storedProgress.unlockedIds, ...achievementsRef.current.unlockedIds])],
                completedThemes: [
                  ...new Set([...storedProgress.completedThemes, ...achievementsRef.current.completedThemes]),
                ],
              };
              const { next, newlyUnlocked, earnedThisRun } = evaluateRunAchievements(
                {
                  theme: themeRef.current,
                  difficulty: difficultyRef.current,
                  missCount: snapshot.missCount,
                  totalJudged: judgedCount,
                  timingCount: snapshot.timingCount,
                  meanAbsTimingMs: meanAbsMs,
                  avgTimingMs: avgMs,
                  accuracyPct: finalAccuracyPct,
                  beatPro: snapshot.score >= finalBenchmark,
                  usedPause: usedPauseRef.current,
                },
                mergedProgress,
              );
              achievementsRef.current = next;
              saveAchievementProgress(next);
              setAchievements(next);
              setNewlyUnlockedIds(newlyUnlocked);
              setRunEarnedIds(earnedThisRun);
              setHud({ ...snapshot });

              // Smoothly crossfade from the resolving finale chord into the IDLE lobby loop.
              const isOverclockRun = themeRef.current === 'overclock';
              const idleCrossfadeDelayMs = isOverclockRun ? 650 : 2150;
              const idleFadeInSec = isOverclockRun ? 1.8 : 0.8;
              clearResultIdleTimer();
              resultIdleTimerRef.current = window.setTimeout(() => {
                resultIdleTimerRef.current = null;
                if (stateRef.current.phase === 'RESULT' || stateRef.current.phase === 'IDLE') {
                  sequencer.startIdle(themeRef.current, idleFadeInSec);
                }
              }, idleCrossfadeDelayMs);
            } else if (ts - lastHudSync > 100) {
              lastHudSync = ts;
              setHud({ ...snapshot });
            }
          } else if (snapshot.phase === 'RESULT' && ts - lastActivityRef.current >= 15000) {
            snapshot.phase = 'IDLE';
            stateRef.current = { ...INITIAL_SNAPSHOT };
            notesRef.current = [];
            idleSinceRef.current = ts;
            setDocumentCursorHidden(false);
            setHud({ ...stateRef.current });
            if (!sequencer.isIdleRunning()) {
              sequencer.startIdle(themeRef.current, 0.6);
            }
          }

          if (!isFrozen) {
            particlesRef.current = particlesRef.current.filter((particle) => {
              particle.x += particle.vx * dt;
              particle.y += particle.vy * dt;
              particle.life -= dt;
              return particle.life > 0;
            });
            shakeRef.current = Math.max(0, shakeRef.current - dt * 38);
          }

          const isBurstActive = isAttract
            ? attractBurstEndTimeRef.current !== null && attractTime < attractBurstEndTimeRef.current
            : snapshot.burstActive;

          renderFrame(
            ctx,
            width,
            height,
            renderTime,
            isAttract ? attractNotesRef.current : notesRef.current,
            dronePointerRef.current.angle,
            droneTrailRef.current,
            particlesRef.current,
            feedbackRef.current,
            impactAngleRef.current,
            isAttract ? attractComboRef.current : snapshot.combo,
            isFrozen ? 0 : shakeRef.current,
            isAttract ? attractTime >= CLUTCH_START_SEC : snapshot.isClutch,
            snapshot.phase === 'PLAYING' || isFrozen || isAttract,
            THEMES[themeRef.current],
            snapshot.phase === 'RESULT' || snapshot.phase === 'PAUSED',
            resumeCountdown,
            activeBeatDuration,
            dronePointerRef.current.snapPop,
            dronePointerRef.current.isRapidSwitch,
            snapshot.phase === 'IDLE' && !isAttract,
            isBurstActive,
          );
        }
      }

      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafRef.current);
      sequencer.stop();
    };
  }, [audio, clearActiveHold, clearResultIdleTimer, endActiveHold, sequencer, spawnParticles]);

  const progressMaximum = Math.max(proTargetScore, hud.score, 1);
  const playerProgress = Math.min(hud.score / progressMaximum, 1);
  const ghostProgress = Math.min(hud.ghostScore / progressMaximum, 1);
  const scoreDelta = hud.score - hud.ghostScore;
  const comboMultiplier = getComboMultiplier(hud.combo);

  const proBenchmark = Math.max(hud.ghostScore, proTargetScore, 1);
  const resultDelta = hud.score - proBenchmark;
  const resultOutcome = getResultOutcome(hud.score, proBenchmark);

  const totalJudged = hud.perfectCount + hud.greatCount + hud.goodCount + hud.missCount;
  const accuracyPct = totalJudged > 0
    ? ((hud.perfectCount + hud.greatCount * 0.75 + hud.goodCount * 0.4) / totalJudged) * 100
    : 0;
  const meanAbsTimingMs = hud.timingCount > 0 ? Math.round(hud.absTimingSumMs / hud.timingCount) : null;
  const avgBiasMs = hud.timingCount > 0 ? Math.round(hud.timingSumMs / hud.timingCount) : null;
  const avgTimingLabel = meanAbsTimingMs === null ? '--' : `±${meanAbsTimingMs}ms`;
  const avgBiasLabel = avgBiasMs === null
    ? null
    : `BIAS ${avgBiasMs > 0 ? '+' : ''}${avgBiasMs}ms`;

  const earnedBadgesOrdered = ACHIEVEMENTS
    .filter((badge) => achievements.unlockedIds.includes(badge.id))
    .sort((a, b) => {
      const aNew = newlyUnlockedIds.includes(a.id) ? 0 : 1;
      const bNew = newlyUnlockedIds.includes(b.id) ? 0 : 1;
      return aNew - bNew;
    });

  const otherThemeId: ThemeId = themeId === 'overdrive' ? 'winter' : themeId === 'winter' ? 'overclock' : 'overdrive';
  const unlockedBadgeCount = achievements.unlockedIds.length;
  const showActiveHud = hud.phase === 'PLAYING' || hud.phase === 'PAUSED' || hud.phase === 'RESUMING';

  return (
    <main
      className={`game-shell game-root theme-${themeId}${isGameplayCursorHidden ? ' hide-cursor' : ''}`}
      style={activeTheme.cssVars as CSSProperties}
      onPointerDown={(event) => {
        if (event.button === 2) {
          if (stateRef.current.phase === 'PLAYING' || stateRef.current.phase === 'RESUMING') {
            event.preventDefault();
            if (stateRef.current.phase === 'PLAYING') {
              triggerBurst();
            }
          }
          return;
        }
        if (
          !(event.target instanceof HTMLElement && event.target.closest('.top-controls, .pause-overlay, .burst-touch-btn')) &&
          (stateRef.current.phase === 'PLAYING' || stateRef.current.phase === 'RESUMING')
        ) {
          event.preventDefault();
          setDocumentCursorHidden(true);
          if (stateRef.current.phase === 'PLAYING') {
            triggerParry('pointer:' + event.pointerId);
          }
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragStart={(event) => {
        if (stateRef.current.phase === 'PLAYING' || stateRef.current.phase === 'RESUMING') {
          event.preventDefault();
        }
      }}
    >
      <canvas
        ref={canvasRef}
        className="game-canvas"
        style={{ cursor: isGameplayCursorHidden ? 'none' : undefined }}
        aria-label="SkyCore Clutch rhythm game"
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      <div className="broadcast-texture" aria-hidden="true" />

      <div className="top-controls" onPointerDown={(event) => event.stopPropagation()}>
        {hud.phase === 'IDLE' && !isAttractMode && (
          <>
            <div className="howto-anchor">
              <button
                type="button"
                className={`tactical-btn howto-toggle${howToOpen ? ' active' : ''}`}
                aria-expanded={howToOpen}
                aria-label="How to play"
                onClick={() => {
                  idleSinceRef.current = performance.now();
                  updateBadgesOpen(false);
                  updateHowToOpen((open) => !open);
                }}
              >
                <span className="howto-icon" aria-hidden="true">?</span>
                <span>HOW TO</span>
              </button>
              {howToOpen && (
                <div className="howto-popover" role="dialog" aria-label="How to play">
                  <div className="howto-popover-head">
                    <span>HOW TO PLAY</span>
                    <span className="howto-esc">ESC</span>
                  </div>
                  <ul className="howto-list">
                    <li>
                      <strong className="howto-term">PARRY</strong>
                      <span><kbd>SPACE</kbd> / Left Click / Tap on the strike ring.</span>
                    </li>
                    <li>
                      <strong className="howto-term">HOLD <em>(Overclock)</em></strong>
                      <span>Hold <kbd>SPACE</kbd> / Left Click through the energy tail, release at the end for a bonus.</span>
                    </li>
                    <li>
                      <strong className="howto-term">BURST ×2</strong>
                      <span>At 100%, press <kbd>SHIFT</kbd> / <kbd>E</kbd> / Right Click to activate 5s <em>Hyper-Sync</em> (+15ms PERFECT).</span>
                    </li>
                    <li>
                      <strong className="howto-term">CLUTCH ×3</strong>
                      <span>Final 15s (45–60s) triples score — stacks with Burst for ×6.</span>
                    </li>
                  </ul>
                </div>
              )}
            </div>
            <div className="badges-anchor">
              <button
                type="button"
                className={`tactical-btn badges-toggle${badgesOpen ? ' active' : ''}`}
                aria-expanded={badgesOpen}
                onClick={() => {
                  idleSinceRef.current = performance.now();
                  updateHowToOpen(false);
                  updateBadgesOpen((open) => !open);
                }}
              >
                <span className="badges-pip" aria-hidden="true" />
                <span>BADGES</span>
                <strong>{unlockedBadgeCount}/{ACHIEVEMENTS.length}</strong>
              </button>
              {badgesOpen && (
                <div className="badges-popover" role="region" aria-label="Arcade achievements">
                  <div className="badges-popover-head">
                    <span>ACHIEVEMENTS</span>
                    <strong>{unlockedBadgeCount}/{ACHIEVEMENTS.length}</strong>
                  </div>
                  <ul className="badges-list">
                    {ACHIEVEMENTS.map((badge) => {
                      const unlocked = achievements.unlockedIds.includes(badge.id);
                      return (
                        <li key={badge.id} className={unlocked ? 'unlocked' : 'locked'}>
                          <span className="badge-icon">{badge.icon}</span>
                          <span className="badge-copy">
                            <strong>{badge.name}</strong>
                            <small>{badge.description}</small>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </>
        )}
        {showActiveHud && (
          <button
            className="tactical-btn pause-button"
            type="button"
            aria-label={hud.phase === 'PAUSED' ? 'Resume game' : 'Pause game'}
            aria-pressed={hud.phase === 'PAUSED'}
            title={hud.phase === 'PAUSED' ? 'Resume (Esc / P)' : 'Pause (Esc / P)'}
            onClick={() => (hud.phase === 'PAUSED' ? beginResume() : pauseGame())}
          >
            <span aria-hidden="true">{hud.phase === 'PAUSED' ? '▶' : '❚❚'}</span>
          </button>
        )}
        {fullscreenSupported && (
          <button
            className="tactical-btn fullscreen-button"
            type="button"
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-pressed={isFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen booth mode'}
            onClick={() => void toggleFullscreen()}
          >
            <span aria-hidden="true">{isFullscreen ? '⤢' : '⛶'}</span>
          </button>
        )}
        <button
          className="tactical-btn mute-button"
          type="button"
          aria-label={muted ? 'Unmute music' : 'Mute music'}
          aria-pressed={muted}
          onClick={toggleMute}
        >
          <span aria-hidden="true">{muted ? '♪̸' : '♫'}</span>
          {muted ? 'MUTED' : 'SOUND ON'}
        </button>
      </div>

      {showActiveHud && (
        <header className="playing-topbar">
          <div className="hud-module game-hud" aria-live="polite">
            <div className="hud-stat">
              <span className="hud-label">SCORE</span>
              <strong>{hud.score.toLocaleString()}</strong>
            </div>
            <div className="hud-divider" aria-hidden="true" />
            <div className={`hud-time${hud.isClutch ? ' clutch' : ''}`}>
              <span className="hud-label">{hud.isClutch ? 'CLUTCH ×3' : 'CLOCK'}</span>
              <strong>{hud.timeLeft.toFixed(1)}s</strong>
            </div>
            <div className="hud-divider" aria-hidden="true" />
            <div className="hud-stat hud-combo">
              <span className="hud-label">COMBO</span>
              <div className="hud-combo-row">
                {comboMultiplier > 1 && (
                  <span className="combo-mult-badge">{comboMultiplier.toFixed(comboMultiplier === 1.5 ? 1 : 2)}×</span>
                )}
                <strong>{hud.combo}×</strong>
              </div>
            </div>
          </div>

          <div
            className="hud-module ghost-bar"
            aria-label={`Beat the C9 Pro. Your score ${hud.score}; C9 Pro score ${hud.ghostScore}.`}
          >
            <div className="ghost-label">
              <span className="ghost-title">BEAT THE C9 PRO</span>
              <span className={`ghost-delta ${scoreDelta >= 0 ? 'ahead' : 'behind'}`}>
                {scoreDelta === 0
                  ? 'EVEN'
                  : `${scoreDelta > 0 ? '+' : '-'}${Math.abs(scoreDelta).toLocaleString()} ${scoreDelta > 0 ? 'AHEAD' : 'BEHIND'}`}
              </span>
            </div>
            <div className="ghost-lane">
              <span>YOU</span>
              <div className="ghost-track">
                <div className="ghost-player" style={{ width: `${playerProgress * 100}%` }} />
              </div>
              <strong>{hud.score.toLocaleString()}</strong>
            </div>
            <div className="ghost-lane">
              <span>C9 PRO</span>
              <div className="ghost-track">
                <div className="ghost-pro" style={{ width: `${ghostProgress * 100}%` }} />
              </div>
              <strong>{hud.ghostScore.toLocaleString()}</strong>
            </div>
          </div>
        </header>
      )}

      {showActiveHud && (
        <div
          className={`hud-burst-bar${hud.burstActive ? ' is-active' : hud.burstReady ? ' is-ready' : ''}`}
          aria-live="polite"
        >
          <div className="hud-burst-meta">
            <span className="hud-burst-label">
              {hud.burstActive
                ? 'HYPER-SYNC ×2'
                : hud.burstReady
                  ? 'BURST READY · SHIFT / E / RMB'
                  : 'OVERDRIVE BURST'}
            </span>
            <strong className="hud-burst-value">
              {hud.burstActive
                ? `${hud.burstTimeLeft.toFixed(1)}s`
                : `${Math.round(hud.burstEnergy)}%`}
            </strong>
          </div>
          <div className="hud-burst-track">
            <div
              className="hud-burst-fill"
              style={{ width: `${Math.max(0, Math.min(100, hud.burstEnergy))}%` }}
            />
          </div>
        </div>
      )}

      {hud.phase === 'PLAYING' && hud.burstReady && (
        <button
          type="button"
          className="burst-touch-btn"
          aria-label="Activate Overdrive Burst"
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            triggerBurst();
          }}
        >
          <span>BURST</span>
          <small>×2 · 5s</small>
        </button>
      )}

      {hud.phase === 'PAUSED' && (
        <section
          className="pause-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pause-heading"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="pause-card">
            <p className="pause-eyebrow">{activeTheme.name} · {activeTheme.editionTag}</p>
            <h2 id="pause-heading">RUN <span>PAUSED</span></h2>

            <div className="pause-telemetry">
              <div>
                <span>SCORE</span>
                <strong>{hud.score.toLocaleString()}</strong>
              </div>
              <div>
                <span>TIME LEFT</span>
                <strong>{hud.timeLeft.toFixed(1)}s</strong>
              </div>
              <div>
                <span>COMBO</span>
                <strong>{hud.combo}×</strong>
              </div>
            </div>

            <div className="pause-actions">
              <button
                className="primary-button pause-resume-btn"
                type="button"
                onClick={beginResume}
              >
                RESUME <span>ESC / P</span>
              </button>
              <div className="pause-secondary-row">
                <button
                  className="tactical-btn secondary-button"
                  type="button"
                  onClick={() => void restartRun()}
                >
                  RESTART ↻
                </button>
                <button
                  className="tactical-btn secondary-button"
                  type="button"
                  onClick={() => void goToMainMenu()}
                >
                  MAIN MENU
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {hud.phase === 'IDLE' && isAttractMode && (
        <section className="attract-overlay" aria-live="polite">
          <div className="attract-badge">
            <span className="edition-dot" aria-hidden="true" />
            ATTRACT DEMO · PRESS ANY KEY
          </div>
          <p className="attract-sub">{activeTheme.name} · {activeTheme.bpm} BPM</p>
        </section>
      )}

      {hud.phase === 'IDLE' && !isAttractMode && (
        <section className="title-screen">
          <div className="broadcast-header">
            <span className="broadcast-brand">CLOUD9</span>
            <span className="broadcast-x" aria-hidden="true">×</span>
            <span className="broadcast-brand">JETBRAINS</span>
            <span className="broadcast-divider" aria-hidden="true" />
            <span className="broadcast-event">EVENT MINI GAME</span>
          </div>

          <div className="hero-stage">
            <p className="edition-pill">
              <span className="edition-dot" aria-hidden="true" />
              {activeTheme.editionTag}
            </p>
            <div className="hero-title-slot">
              <h1>
                {themeId === 'winter' ? (
                  <>WINTER <span>CLUTCH</span></>
                ) : themeId === 'overclock' ? (
                  <>OVER<span>CLOCK</span></>
                ) : (
                  <>SKYCORE <span>CLUTCH</span></>
                )}
              </h1>
            </div>
            <p className="intro-copy">{activeTheme.tagline}</p>

            <div className="mode-selector" role="group" aria-label="Select game edition">
              {THEME_LIST.map((option) => {
                const isSelected = option.id === themeId;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`mode-option mode-${option.id}${isSelected ? ' active' : ''}`}
                    onClick={() => selectTheme(option.id)}
                  >
                    <span className="mode-option-top">
                      <span className="mode-option-name">{option.shortName}</span>
                      <span className="mode-option-swatches" aria-hidden="true">
                        {option.swatches.map((swatchColor) => (
                          <span key={swatchColor} className="mode-swatch" style={{ background: swatchColor }} />
                        ))}
                      </span>
                    </span>
                    <span className="mode-option-sub">{option.bpm} BPM</span>
                  </button>
                );
              })}
            </div>

            <div className="difficulty-selector" role="group" aria-label="Select difficulty">
              {DIFFICULTY_LIST.map((option) => {
                const isSelected = option.id === difficultyId;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`diff-pill${isSelected ? ' active' : ''}`}
                    onClick={() => selectDifficulty(option.id)}
                  >
                    <span>{option.label}</span>
                    <small>{option.multiplierLabel}</small>
                  </button>
                );
              })}
            </div>

            <div className="flow-selector">
              <span className="flow-label" id="flow-selector-label">FLOW:</span>
              <div className="flow-options" role="group" aria-labelledby="flow-selector-label">
                <button
                  type="button"
                  aria-pressed={flowMode === 'clockwise'}
                  className={`flow-pill${flowMode === 'clockwise' ? ' active' : ''}`}
                  onClick={() => selectFlow('clockwise')}
                >
                  CLOCKWISE
                </button>
                <button
                  type="button"
                  aria-pressed={flowMode === 'dynamic'}
                  className={`flow-pill${flowMode === 'dynamic' ? ' active' : ''}`}
                  onClick={() => selectFlow('dynamic')}
                >
                  DYNAMIC
                </button>
              </div>
            </div>

            <button
              className="primary-button"
              type="button"
              data-start-run="true"
              onClick={() => void startGame()}
            >
              START RUN <span>60 SEC</span>
            </button>

            <div className="controls-strip">
              <p className="controls-hint">
                <kbd>SPACE / CLICK</kbd> Parry · <kbd>HOLD</kbd> Overclock · <kbd>SHIFT / E / RMB</kbd> Burst ×2 · <kbd>ESC</kbd> Pause
              </p>
              <p className="music-hint">{activeTheme.musicHint}</p>
            </div>
            {storageError && <p className="storage-error" role="alert">{storageError}</p>}
          </div>

          <label className="calibration-control" htmlFor="audio-calibration">
            <span>AUDIO OFFSET <strong>{calibrationMs > 0 ? '+' : ''}{calibrationMs}ms</strong></span>
            <input
              id="audio-calibration"
              type="range"
              min="-150"
              max="150"
              step="5"
              value={calibrationMs}
              onChange={(event) => updateCalibration(Number(event.currentTarget.value))}
            />
          </label>

          <section className="leaderboard" aria-label="Top ten leaderboard">
            <div className="leaderboard-head">
              <h2>LOCAL TOP 10</h2>
              <span className="leaderboard-tag">BOOTH</span>
            </div>
            {leaderboard.length === 0 ? (
              <p className="leaderboard-empty">NO RUNS RECORDED YET</p>
            ) : (
              <ol className="leaderboard-list">
                {leaderboard.map((entry, index) => {
                  const tagText = formatLeaderboardTag(entry);
                  const entryEdition = getEntryEdition(entry);
                  return (
                    <li key={`${entry.initials}-${entry.score}-${index}`}>
                      <span className="lb-entry-left">
                        <span className="lb-rank">{String(index + 1).padStart(2, '0')}</span>
                        <span className="lb-name">{entry.initials}</span>
                        {tagText && (
                          <span className={`lb-tag${entryEdition ? ` lb-tag-${entryEdition}` : ''}`}>
                            {tagText}
                          </span>
                        )}
                        {entry.flow === 'dynamic' && (
                          <span className="lb-tag lb-tag-dyn">DYN</span>
                        )}
                      </span>
                      <strong>{entry.score.toLocaleString()}</strong>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </section>
      )}

      {hud.phase === 'RESULT' && (
        <section className={`result-screen ${resultOutcome.outcomeClass}`}>
          <div className="result-card">
            <div className="result-header">
              <div>
                <p className="result-eyebrow">{resultOutcome.eyebrow}</p>
                <h2>{resultOutcome.headingMain} <span>{resultOutcome.headingAccent}</span></h2>
              </div>
              <span className={`rank-badge ${resultOutcome.rankClass}`}>{resultOutcome.rankLabel}</span>
            </div>

            <div className="result-score-row">
              <div className="result-score-block">
                <p className="result-caption">
                  FINAL SCORE · {activeTheme.shortName} · {DIFFICULTIES[difficultyId].label}
                  {flowMode === 'dynamic' ? ' · DYNAMIC' : ''}
                </p>
                <div className="result-score">{hud.score.toLocaleString()}</div>
              </div>
              <div className="result-pro">
                <span>C9 PRO BENCHMARK</span>
                <span className="result-pro-value">
                  <strong>{proBenchmark.toLocaleString()}</strong>
                  <span className={`result-delta ${resultDelta >= 0 ? 'ahead' : 'behind'}`}>
                    {resultDelta === 0
                      ? 'EVEN'
                      : `${resultDelta > 0 ? '+' : '-'}${Math.abs(resultDelta).toLocaleString()} ${resultDelta > 0 ? 'AHEAD' : 'BEHIND'}`}
                  </span>
                </span>
              </div>
            </div>

            {earnedBadgesOrdered.length > 0 && (
              <div
                className={`result-badges-strip ${newlyUnlockedIds.length > 0 ? 'result-badges-new' : 'result-badges-earned'}`}
                aria-label={newlyUnlockedIds.length > 0 ? 'Newly unlocked and earned badges' : 'Earned badges'}
              >
                <div className="result-badges-head">
                  <span className="result-badges-label">
                    {newlyUnlockedIds.length > 0
                      ? `BADGES · +${newlyUnlockedIds.length} NEW THIS RUN`
                      : 'EARNED BADGES'}
                  </span>
                  <span className="result-badges-count">{unlockedBadgeCount}/{ACHIEVEMENTS.length} EARNED</span>
                </div>
                <div className="result-badges-chips">
                  {earnedBadgesOrdered.map((badge) => {
                    const isNew = newlyUnlockedIds.includes(badge.id);
                    const earnedNow = runEarnedIds.includes(badge.id);
                    return (
                      <span
                        key={badge.id}
                        className={`result-badge-chip${isNew ? ' is-new' : earnedNow ? ' is-earned-run is-existing' : ' is-existing'}`}
                        title={badge.description}
                      >
                        <span className="badge-icon">{badge.icon}</span>
                        <span className="result-badge-meta">
                          <span className="result-badge-title-row">
                            <strong>{badge.name}</strong>
                            {isNew && <span className="badge-new-pill">NEW</span>}
                          </span>
                          {isNew && <small>{badge.description}</small>}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="result-stats">
              <div className="result-stat-cell stat-highlight">
                <span>ACCURACY</span>
                <strong>{accuracyPct.toFixed(1)}%</strong>
              </div>
              <div className="result-stat-cell">
                <span>AVG TIMING</span>
                <strong>{avgTimingLabel}</strong>
                {avgBiasLabel && <small className="result-stat-sub">{avgBiasLabel}</small>}
              </div>
              <div className="result-stat-cell">
                <span>BEST COMBO</span>
                <strong>{hud.maxCombo}×</strong>
              </div>
              <div className="result-stat-cell">
                <span>PERFECT</span>
                <strong>{hud.perfectCount}</strong>
              </div>
              <div className="result-stat-cell">
                <span>MISSES</span>
                <strong>{hud.missCount}</strong>
              </div>
            </div>

            <div className="result-lower">
              <div className="result-actions">
                {!scoreSaved ? (
                  <form className="initials-form" onSubmit={saveScore}>
                    <label htmlFor="arcade-initials">INITIALS</label>
                    <input
                      id="arcade-initials"
                      autoComplete="off"
                      maxLength={3}
                      pattern="[A-Za-z0-9]{3}"
                      value={initials}
                      onChange={(event) => setInitials(event.currentTarget.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3))}
                      aria-label="Three-character arcade initials"
                    />
                    <button
                      className="primary-button save-button"
                      type="submit"
                      disabled={initials.length !== 3}
                    >
                      SAVE SCORE
                    </button>
                  </form>
                ) : (
                  <p className="score-saved">SCORE SAVED · RETURNING AFTER 15S IDLE</p>
                )}

                <div className="result-cta-stack">
                  <button
                    className="primary-button"
                    type="button"
                    data-start-run="true"
                    onClick={() => void startGame()}
                  >
                    PLAY AGAIN <span>↻</span>
                  </button>
                  <div className="result-secondary-row">
                    <button
                      className="tactical-btn secondary-button"
                      type="button"
                      onClick={() => void goToMainMenu()}
                    >
                      MAIN MENU
                    </button>
                    <button
                      className="tactical-btn secondary-button"
                      type="button"
                      onClick={() => selectTheme(otherThemeId)}
                    >
                      TRY {THEMES[otherThemeId].shortName}
                    </button>
                  </div>
                </div>
                {storageError && <p className="storage-error" role="alert">{storageError}</p>}
              </div>

              <section className="leaderboard result-leaderboard" aria-label="Top ten leaderboard">
                <div className="leaderboard-head">
                  <h2>LOCAL TOP 10</h2>
                  <span className="leaderboard-tag">BOOTH</span>
                </div>
                {leaderboard.length === 0 ? (
                  <p className="leaderboard-empty">NO SCORES YET</p>
                ) : (
                  <ol className="leaderboard-list">
                    {leaderboard.map((entry, index) => {
                      const tagText = formatLeaderboardTag(entry);
                      const entryEdition = getEntryEdition(entry);
                      return (
                        <li key={`${entry.initials}-${entry.score}-${index}`}>
                          <span className="lb-entry-left">
                            <span className="lb-rank">{String(index + 1).padStart(2, '0')}</span>
                            <span className="lb-name">{entry.initials}</span>
                            {tagText && (
                              <span className={`lb-tag${entryEdition ? ` lb-tag-${entryEdition}` : ''}`}>
                                {tagText}
                              </span>
                            )}
                            {entry.flow === 'dynamic' && (
                              <span className="lb-tag lb-tag-dyn">DYN</span>
                            )}
                          </span>
                          <strong>{entry.score.toLocaleString()}</strong>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
