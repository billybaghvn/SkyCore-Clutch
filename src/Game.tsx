import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { AudioEngine } from './audio/AudioEngine';
import { BeatSequencer, TRACK_DURATION } from './audio/BeatSequencer';
import {
  generateBeatmap,
  generateProBenchmark,
  getComboMultiplier,
  type BenchmarkEvent,
} from './engine/BeatmapGenerator';
import { renderFrame, type DroneTrailPoint } from './engine/CanvasRenderer';
import { consumeMissedNotes, evaluateParry } from './engine/ParryEngine';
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
  timingCount: 0,
  isClutch: false,
};

interface LeaderboardEntry {
  initials: string;
  score: number;
  maxCombo: number;
}

const LEADERBOARD_KEY = 'skycore-clutch-leaderboard';
const CALIBRATION_KEY = 'skycore-clutch-calibration';

function readLeaderboard(): LeaderboardEntry[] {
  try {
    const stored = window.localStorage.getItem(LEADERBOARD_KEY);
    if (!stored) return [];
    const entries: unknown = JSON.parse(stored);
    if (!Array.isArray(entries)) return [];
    return entries
      .filter((entry): entry is LeaderboardEntry =>
        typeof entry === 'object' && entry !== null &&
        typeof entry.initials === 'string' && /^[A-Z0-9]{3}$/.test(entry.initials) &&
        typeof entry.score === 'number' && Number.isFinite(entry.score) &&
        typeof entry.maxCombo === 'number' && Number.isFinite(entry.maxCombo))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);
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

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [audio] = useState(() => new AudioEngine());
  const [sequencer] = useState(() => new BeatSequencer(audio));
  const notesRef = useRef<PulseNote[]>([]);
  const benchmarkRef = useRef<BenchmarkEvent[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const feedbackRef = useRef<HitFeedback | null>(null);
  const droneAngleRef = useRef<number>(-Math.PI / 2);
  const droneTrailRef = useRef<DroneTrailPoint[]>([]);
  const impactAngleRef = useRef(0);
  const shakeRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const stateRef = useRef<GameSnapshot>(INITIAL_SNAPSHOT);
  const lastActivityRef = useRef(0);
  const scoreSavedRef = useRef(false);
  const startingRef = useRef(false);

  const [themeId, setThemeId] = useState<ThemeId>(readStoredTheme);
  const themeRef = useRef<ThemeId>(themeId);
  const [hud, setHud] = useState<GameSnapshot>(INITIAL_SNAPSHOT);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cursorHidden, setCursorHidden] = useState(false);
  const [proTargetScore, setProTargetScore] = useState(0);
  const [calibrationMs, setCalibrationMs] = useState(readCalibration);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>(readLeaderboard);
  const [initials, setInitials] = useState('C9X');
  const [scoreSaved, setScoreSaved] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const calibrationRef = useRef(calibrationMs);
  const fullscreenSupported = typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  const activeTheme = THEMES[themeId];

  const selectTheme = useCallback((nextTheme: ThemeId) => {
    themeRef.current = nextTheme;
    setThemeId(nextTheme);
    saveStoredTheme(nextTheme);
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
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

  const triggerParry = useCallback(() => {
    if (stateRef.current.phase !== 'PLAYING') return;
    const trackTime = Math.max(0, audio.getTrackTime());
    const judgedTime = trackTime - calibrationRef.current / 1000;
    const result = evaluateParry(notesRef.current, judgedTime);
    if (!result) return;

    impactAngleRef.current = result.note.angle;
    const snapshot = stateRef.current;
    const clutchMultiplier = result.note.hitTime >= 45 ? 3 : 1;

    if (result.judgment === 'MISS') {
      snapshot.combo = 0;
      snapshot.missCount += 1;
      shakeRef.current = 12;
      spawnParticles(result.note.angle, 'MISS');
    } else {
      const prevAngle = droneAngleRef.current;
      const angleDiff = Math.atan2(
        Math.sin(result.note.angle - prevAngle),
        Math.cos(result.note.angle - prevAngle),
      );
      if (Math.abs(angleDiff) > 0.02) {
        droneTrailRef.current.unshift({ angle: prevAngle, life: 0.16 });
        if (droneTrailRef.current.length > 12) droneTrailRef.current.length = 12;
      }
      droneAngleRef.current = result.note.angle;

      snapshot.combo += 1;
      const comboMultiplier = getComboMultiplier(snapshot.combo);
      snapshot.maxCombo = Math.max(snapshot.maxCombo, snapshot.combo);
      snapshot.score += Math.round(result.baseScore * clutchMultiplier * comboMultiplier);
      snapshot.timingSumMs += result.signedDeltaMs;
      snapshot.timingCount += 1;
      if (result.judgment === 'PERFECT') snapshot.perfectCount += 1;
      else if (result.judgment === 'GREAT') snapshot.greatCount += 1;
      else if (result.judgment === 'GOOD') snapshot.goodCount += 1;

      shakeRef.current = result.judgment === 'PERFECT' ? 7 : 3;
      spawnParticles(result.note.angle, result.judgment);
    }

    snapshot.lastJudgment = result.judgment;
    feedbackRef.current = { judgment: result.judgment, time: judgedTime, x: 0, y: 0 };
    audio.playParrySfx(result.judgment, snapshot.combo, themeRef.current, judgedTime);
    setHud({ ...snapshot });
  }, [audio, spawnParticles]);

  const startGame = useCallback(async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    try {
      const startCtxTime = await audio.startTrack();
      audio.playStartCue(startCtxTime, themeRef.current);
      sequencer.start(startCtxTime, themeRef.current);
      const notes = generateBeatmap();
      notesRef.current = notes;
      const benchmark = generateProBenchmark(notes);
      benchmarkRef.current = benchmark;
      setProTargetScore(benchmark.reduce((total, event) => total + event.score, 0));
      particlesRef.current = [];
      feedbackRef.current = null;
      droneTrailRef.current = [];
      impactAngleRef.current = 0;
      shakeRef.current = 0;

      stateRef.current = { ...INITIAL_SNAPSHOT, phase: 'PLAYING' };
      scoreSavedRef.current = false;
      setScoreSaved(false);
      setStorageError(null);
      setHud({ ...stateRef.current });
    } catch (error) {
      console.error('Unable to start the audio engine.', error);
      setStorageError('AUDIO COULD NOT START — CLICK TO RETRY');
    } finally {
      startingRef.current = false;
    }
  }, [audio, sequencer]);

  const toggleMute = useCallback(() => {
    const nextMuted = !muted;
    audio.setMuted(nextMuted);
    setMuted(nextMuted);
  }, [audio, muted]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.code !== 'Space' ||
        event.repeat ||
        (event.target instanceof HTMLElement && event.target.closest('button, input, textarea, select, [contenteditable="true"]'))
      ) return;
      event.preventDefault();
      if (stateRef.current.phase === 'PLAYING') {
        setCursorHidden(true);
        triggerParry();
      } else if (stateRef.current.phase === 'IDLE') {
        setCursorHidden(true);
        void startGame();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [startGame, triggerParry]);

  useEffect(() => {
    const onPointerMove = () => {
      setCursorHidden(false);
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
    const entry = { initials: initials.toUpperCase(), score: stateRef.current.score, maxCombo: stateRef.current.maxCombo };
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
      droneTrailRef.current = droneTrailRef.current
        .map((point) => ({ ...point, life: point.life - dt }))
        .filter((point) => point.life > 0);

      const canvas = canvasRef.current;
      if (canvas) {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const snapshot = stateRef.current;
          const trackTime = snapshot.phase === 'PLAYING'
            ? Math.max(0, audio.getTrackTime())
            : ts / 1000;
          const renderTime = snapshot.phase === 'PLAYING'
            ? trackTime - calibrationRef.current / 1000
            : trackTime;

          if (snapshot.phase === 'PLAYING') {
            sequencer.update();
            const judgedTime = renderTime;
            const missed = consumeMissedNotes(notesRef.current, judgedTime);
            if (missed.length > 0) {
              snapshot.combo = 0;
              snapshot.missCount += missed.length;
              snapshot.lastJudgment = 'MISS';
              shakeRef.current = 9;
              impactAngleRef.current = missed[0].angle;
              for (const note of missed) spawnParticles(note.angle, 'MISS');
              feedbackRef.current = { judgment: 'MISS', time: judgedTime, x: 0, y: 0 };
              audio.playParrySfx('MISS', 0, themeRef.current, judgedTime);
            }

            const nextNote = notesRef.current.find((note) => !note.resolved);
            if (nextNote) {
              const previousAngle = droneAngleRef.current;
              const angleDelta = Math.atan2(
                Math.sin(nextNote.angle - droneAngleRef.current),
                Math.cos(nextNote.angle - droneAngleRef.current),
              );
              droneAngleRef.current += angleDelta * (1 - Math.exp(-20 * dt));
              const movedAngle = Math.atan2(
                Math.sin(droneAngleRef.current - previousAngle),
                Math.cos(droneAngleRef.current - previousAngle),
              );
              if (Math.abs(movedAngle) > 0.01) {
                droneTrailRef.current.unshift({ angle: previousAngle, life: 0.16 });
                if (droneTrailRef.current.length > 12) droneTrailRef.current.length = 12;
              }
            }

            snapshot.isClutch = trackTime >= 45;
            snapshot.timeLeft = Math.max(0, TRACK_DURATION - trackTime);
            snapshot.ghostScore = benchmarkRef.current.reduce(
              (total, event) => total + (event.hitTime <= trackTime ? event.score : 0),
              0,
            );
            if (trackTime >= TRACK_DURATION) {
              sequencer.stop();
              snapshot.phase = 'RESULT';
              snapshot.isClutch = false;
              lastActivityRef.current = performance.now();
              notesRef.current = [];
              setCursorHidden(false);
              setHud({ ...snapshot });
            } else if (ts - lastHudSync > 100) {
              lastHudSync = ts;
              setHud({ ...snapshot });
            }
          } else if (snapshot.phase === 'RESULT' && ts - lastActivityRef.current >= 15000) {
            snapshot.phase = 'IDLE';
            stateRef.current = { ...INITIAL_SNAPSHOT };
            notesRef.current = [];
            setCursorHidden(false);
            setHud({ ...stateRef.current });
          }

          particlesRef.current = particlesRef.current.filter((particle) => {
            particle.x += particle.vx * dt;
            particle.y += particle.vy * dt;
            particle.life -= dt;
            return particle.life > 0;
          });
          shakeRef.current = Math.max(0, shakeRef.current - dt * 38);

          renderFrame(
            ctx,
            width,
            height,
            renderTime,
            notesRef.current,
            droneAngleRef.current,
            droneTrailRef.current,
            particlesRef.current,
            feedbackRef.current,
            impactAngleRef.current,
            snapshot.combo,
            shakeRef.current,
            snapshot.isClutch,
            snapshot.phase === 'PLAYING',
            THEMES[themeRef.current],
            snapshot.phase === 'RESULT',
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
  }, [audio, sequencer, spawnParticles]);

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
  const avgTimingMs = hud.timingCount > 0 ? Math.round(hud.timingSumMs / hud.timingCount) : null;
  const avgTimingLabel = avgTimingMs === null ? '--' : `${avgTimingMs > 0 ? '+' : ''}${avgTimingMs}ms`;

  const otherThemeId: ThemeId = themeId === 'overdrive' ? 'winter' : 'overdrive';

  return (
    <main
      className={`game-shell theme-${themeId}${cursorHidden && hud.phase === 'PLAYING' ? ' cursor-hidden' : ''}`}
      style={activeTheme.cssVars as CSSProperties}
      onPointerDown={(event) => {
        if (!(event.target instanceof HTMLElement && event.target.closest('.top-controls')) && stateRef.current.phase === 'PLAYING') {
          triggerParry();
        }
      }}
    >
      <canvas ref={canvasRef} className="game-canvas" aria-label="SkyCore Clutch rhythm game" />
      <div className="broadcast-texture" aria-hidden="true" />

      <div className="top-controls" onPointerDown={(event) => event.stopPropagation()}>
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

      {hud.phase === 'PLAYING' && (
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

      {hud.phase === 'IDLE' && (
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
            <h1>
              {themeId === 'winter' ? (
                <>WINTER <span>CLUTCH</span></>
              ) : (
                <>SKYCORE <span>CLUTCH</span></>
              )}
            </h1>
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
                      <span className="mode-option-name">{option.name}</span>
                      <span className="mode-option-swatches" aria-hidden="true">
                        <span className="mode-swatch" style={{ background: option.canvas.accentNormal }} />
                        <span className="mode-swatch" style={{ background: option.canvas.accentClutch }} />
                        <span className="mode-swatch" style={{ background: option.canvas.clutchSecondary }} />
                      </span>
                    </span>
                    <span className="mode-option-sub">{option.editionTag}</span>
                  </button>
                );
              })}
            </div>

            <button className="primary-button" type="button" onClick={() => void startGame()}>
              START RUN <span>60 SEC</span>
            </button>

            <div className="controls-strip">
              <p className="controls-hint">PRESS <kbd>SPACE</kbd> OR TAP ANYWHERE TO PARRY</p>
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
                {leaderboard.map((entry, index) => (
                  <li key={`${entry.initials}-${entry.score}-${index}`}>
                    <span>
                      <span className="lb-rank">{String(index + 1).padStart(2, '0')}</span>
                      <span className="lb-name">{entry.initials}</span>
                    </span>
                    <strong>{entry.score.toLocaleString()}</strong>
                  </li>
                ))}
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
                <p className="result-caption">FINAL SCORE · {activeTheme.shortName}</p>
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

            <div className="result-stats">
              <div className="result-stat-cell stat-highlight">
                <span>ACCURACY</span>
                <strong>{accuracyPct.toFixed(1)}%</strong>
              </div>
              <div className="result-stat-cell">
                <span>AVG TIMING</span>
                <strong>{avgTimingLabel}</strong>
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

                <div className="result-cta-row">
                  <button className="primary-button" type="button" onClick={() => void startGame()}>
                    PLAY AGAIN <span>↻</span>
                  </button>
                  <button
                    className="tactical-btn secondary-button"
                    type="button"
                    onClick={() => selectTheme(otherThemeId)}
                  >
                    TRY {THEMES[otherThemeId].shortName}
                  </button>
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
                    {leaderboard.map((entry, index) => (
                      <li key={`${entry.initials}-${entry.score}-${index}`}>
                        <span>
                          <span className="lb-rank">{String(index + 1).padStart(2, '0')}</span>
                          <span className="lb-name">{entry.initials}</span>
                        </span>
                        <strong>{entry.score.toLocaleString()}</strong>
                      </li>
                    ))}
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
