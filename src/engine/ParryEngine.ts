import type { Judgment, PulseNote } from './type';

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
export function evaluateParry(notes: PulseNote[], trackTime: number): ParryResult | null {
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
  if (absDelta <= PERFECT_WINDOW_MS) {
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
      missed.push(note);
    }
  }
  return missed;
}
