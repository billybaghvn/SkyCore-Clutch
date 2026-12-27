import type { HoldOutcome, Judgment, PulseNote } from './type';

export const PERFECT_WINDOW_MS = 45;
export const GREAT_WINDOW_MS = 95;
export const GOOD_WINDOW_MS = 140;

export interface ParryResult {
  note: PulseNote;
  judgment: Judgment;
  deltaMs: number;
  signedDeltaMs: number;
  baseScore: number;
}

/**
 * Evaluates a single-button parry press against chronologically sorted notes.
 * Always targets the earliest unresolved note currently inside |dt| <= GOOD_WINDOW_MS,
 * immediately consumes it (`resolved = true`), and never prematurely marks an upcoming
 * note outside GOOD_WINDOW_MS as MISS (misses are resolved only when a note passes
 * the late miss threshold via `consumeMissedNotes`).
 */
export function evaluateParry(
  notes: PulseNote[],
  trackTime: number,
  perfectWindowBonusMs = 0,
): ParryResult | null {
  let target: PulseNote | null = null;
  let absDelta = Infinity;
  let signedDelta = 0;

  for (const note of notes) {
    if (note.resolved) continue;
    const signedDeltaMs = (trackTime - note.hitTime) * 1000;
    if (signedDeltaMs > GOOD_WINDOW_MS) continue;
    if (signedDeltaMs < -GOOD_WINDOW_MS) break;

    target = note;
    absDelta = Math.abs(signedDeltaMs);
    signedDelta = signedDeltaMs;
    break;
  }

  if (!target) return null;

  target.resolved = true;
  if (target.type === 'hold') {
    target.holdState = 'holding';
    target.holdProgress = 0;
  }
  if (absDelta <= PERFECT_WINDOW_MS + perfectWindowBonusMs) {
    return { note: target, judgment: 'PERFECT', deltaMs: absDelta, signedDeltaMs: signedDelta, baseScore: 300 };
  }
  if (absDelta <= GREAT_WINDOW_MS) {
    return { note: target, judgment: 'GREAT', deltaMs: absDelta, signedDeltaMs: signedDelta, baseScore: 180 };
  }
  return { note: target, judgment: 'GOOD', deltaMs: absDelta, signedDeltaMs: signedDelta, baseScore: 80 };
}

export function consumeMissedNotes(notes: PulseNote[], trackTime: number): PulseNote[] {
  const missed: PulseNote[] = [];
  for (const note of notes) {
    if (!note.resolved && (trackTime - note.hitTime) * 1000 > GOOD_WINDOW_MS) {
      note.resolved = true;
      if (note.type === 'hold') {
        note.holdState = 'broken';
        note.holdProgress = 0;
      }
      missed.push(note);
    }
  }
  return missed;
}


// ---------------------------------------------------------------------------
// Hold / Charge notes
// ---------------------------------------------------------------------------

/** Releasing with at most this many ms left on the hold counts as a completion. */
export const HOLD_END_WINDOW_MS = 140;
/** Releasing with at least this progress counts as a completion. */
export const HOLD_COMPLETE_PROGRESS = 0.8;
/** Holding past endTime + this grace auto-completes as PERFECT. */
export const HOLD_AUTO_COMPLETE_GRACE_MS = 50;
/** Remaining ms (<=) at release that still counts as PERFECT rather than GOOD. */
export const HOLD_PERFECT_REMAINING_MS = 60;

export interface HoldReleaseResult {
  outcome: HoldOutcome;
  /** Judgment for scoring; null when the hold was broken. */
  judgment: 'PERFECT' | 'GOOD' | null;
  baseScore: number;
  remainingMs: number;
  progress: number;
}

export function getHoldProgress(note: PulseNote, trackTime: number): number {
  const durationSec = (note.holdDurationMs ?? 0) / 1000;
  if (durationSec <= 0) return 1;
  return Math.max(0, Math.min(1, (trackTime - note.hitTime) / durationSec));
}

/** Evaluates a manual release of an actively held note. Does not mutate the note. */
export function evaluateHoldRelease(note: PulseNote, trackTime: number): HoldReleaseResult {
  const endTime = note.endTime ?? note.hitTime;
  const remainingMs = (endTime - trackTime) * 1000;
  const progress = getHoldProgress(note, trackTime);
  if (remainingMs <= HOLD_END_WINDOW_MS || progress >= HOLD_COMPLETE_PROGRESS) {
    if (remainingMs <= HOLD_PERFECT_REMAINING_MS) {
      return { outcome: 'perfect', judgment: 'PERFECT', baseScore: 200, remainingMs, progress };
    }
    return { outcome: 'good', judgment: 'GOOD', baseScore: 100, remainingMs, progress };
  }
  return { outcome: 'early_release', judgment: null, baseScore: 0, remainingMs, progress };
}

/** True once an active hold has been held past endTime + grace (auto PERFECT). */
export function isHoldAutoComplete(note: PulseNote, trackTime: number): boolean {
  return trackTime >= (note.endTime ?? note.hitTime) + HOLD_AUTO_COMPLETE_GRACE_MS / 1000;
}