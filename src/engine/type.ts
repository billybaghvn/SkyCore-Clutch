export type Judgment = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';
export type GamePhase = 'IDLE' | 'PLAYING' | 'PAUSED' | 'RESUMING' | 'RESULT';

export type NoteKind = 'tap' | 'hold';
export type HoldState = 'idle' | 'holding' | 'completed' | 'broken';
export type HoldOutcome = 'perfect' | 'good' | 'early_release';

export interface PulseNote {
  id: number;
  hitTime: number;      // Target hit time at the Parry Ring (seconds)
  angle: number;        // Incoming lane angle (radians)
  approachTime: number; // Travel duration from spawn ring to parry ring (seconds)
  resolved: boolean;
  isDouble?: boolean;
  /** Note kind; omitted / 'tap' for classic taps (fully backward compatible). */
  type?: NoteKind;
  /** Hold only: hold length in milliseconds. */
  holdDurationMs?: number;
  /** Hold only: release target in seconds (hitTime + holdDurationMs / 1000). */
  endTime?: number;
  /** Hold only: runtime state (defaults to 'idle'). */
  holdState?: HoldState;
  /** Hold only: runtime progress 0..1. */
  holdProgress?: number;
}

export interface HitFeedback {
  judgment: Judgment;
  time: number;
  x: number;
  y: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
  rotation?: number;
}

export interface GameSnapshot {
  phase: GamePhase;
  score: number;
  ghostScore: number;
  combo: number;
  maxCombo: number;
  timeLeft: number;
  lastJudgment: Judgment | null;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  missCount: number;
  timingSumMs: number;
  absTimingSumMs: number;
  timingCount: number;
  isClutch: boolean;
  burstEnergy: number;
  burstReady: boolean;
  burstActive: boolean;
  burstTimeLeft: number;
}
