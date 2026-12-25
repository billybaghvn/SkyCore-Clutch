import type { Judgment, PulseNote } from './type';

export interface ParryResult {
  note: PulseNote;
  judgment: Judgment;
  deltaMs: number;
  signedDeltaMs: number;
  baseScore: number;
}

export function evaluateParry(notes: PulseNote[], trackTime: number): ParryResult | null {
  let target: PulseNote | null = null;
  let absDelta = Infinity;
  let signedDelta = 0;

  for (const note of notes) {
    if (note.resolved) continue;
    const signedDeltaMs = (trackTime - note.hitTime) * 1000;
    if (signedDeltaMs < -160) break;
    if (signedDeltaMs <= 160) {
      target = note;
      absDelta = Math.abs(signedDeltaMs);
      signedDelta = signedDeltaMs;
      break;
    }
  }

  if (!target) return null;

  target.resolved = true;
  if (absDelta <= 45) {
    return { note: target, judgment: 'PERFECT', deltaMs: absDelta, signedDeltaMs: signedDelta, baseScore: 300 };
  }
  if (absDelta <= 95) {
    return { note: target, judgment: 'GREAT', deltaMs: absDelta, signedDeltaMs: signedDelta, baseScore: 180 };
  }
  if (absDelta <= 140) {
    return { note: target, judgment: 'GOOD', deltaMs: absDelta, signedDeltaMs: signedDelta, baseScore: 80 };
  }
  return { note: target, judgment: 'MISS', deltaMs: absDelta, signedDeltaMs: signedDelta, baseScore: 0 };
}

export function consumeMissedNotes(notes: PulseNote[], trackTime: number): PulseNote[] {
  const missed: PulseNote[] = [];
  for (const note of notes) {
    if (!note.resolved && (trackTime - note.hitTime) * 1000 > 140) {
      note.resolved = true;
      missed.push(note);
    }
  }
  return missed;
}
