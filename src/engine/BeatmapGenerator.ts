import { BEAT_DURATION, TRACK_DURATION } from '../audio/BeatSequencer';
import { DIFFICULTIES, type DifficultyId } from './difficulty';
import type { PulseNote } from './type';

export type FlowMode = 'clockwise' | 'dynamic';
export const FLOW_STORAGE_KEY = 'skycore-clutch-flow';

export function readStoredFlow(): FlowMode {
  try {
    const raw = window.localStorage.getItem(FLOW_STORAGE_KEY);
    if (raw === 'clockwise' || raw === 'dynamic') return raw;
  } catch (error) {
    console.error('Unable to read stored flow mode.', error);
  }
  return 'clockwise';
}

export function saveStoredFlow(flow: FlowMode): void {
  try {
    window.localStorage.setItem(FLOW_STORAGE_KEY, flow);
  } catch (error) {
    console.error('Unable to save flow selection.', error);
  }
}

const ANGLES = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]; // Right, Down, Left, Up
const LEAD_IN_BUFFER = 2;
const MID_START_BEAT = 40;
const RISER_START_BEAT = 92;
const CLUTCH_START = 45;
const FINALE_START_BEAT = 120;
const GAP_EPSILON_SEC = 1e-4;

/**
 * Minimum allowed time separation (ms) between ANY two consecutive notes across
 * all 4 lanes combined for single-button playability.
 */
export const MIN_GLOBAL_GAP_MS: Record<DifficultyId, number> = {
  rookie: 280,
  pro: 220,
  challenger: 180,
};

/**
 * Stricter global inter-note gap floors (ms) enforced across all 4 lanes combined
 * for FLOW: DYNAMIC so single-button players can read lane switches cleanly.
 */
export const DYNAMIC_MIN_GLOBAL_GAP_MS: Record<DifficultyId, number> = {
  rookie: 320,
  pro: 230,
  challenger: 200,
};

/** Minimum gap (ms) between two notes on DIFFERENT lanes in FLOW: DYNAMIC; faster pairs stay same-lane. */
export const DYNAMIC_MIN_LANE_SWITCH_GAP_MS: Record<DifficultyId, number> = {
  rookie: 360,
  pro: 320,
  challenger: 300,
};

/** Minimum gap (ms) required for a 180-degree opposite-lane jump in FLOW: DYNAMIC. */
export const DYNAMIC_MIN_OPPOSITE_GAP_MS = 380;

/**
 * Returns the enforced global minimum inter-note gap in seconds:
 * max(difficulty floor, half-beat) across all editions and difficulties.
 */
export function getMinGlobalNoteGapSec(
  beatDuration: number,
  difficulty: DifficultyId,
): number {
  return Math.max(MIN_GLOBAL_GAP_MS[difficulty] / 1000, beatDuration * 0.5);
}

/**
 * Guarantees chronological ordering and enforces the global inter-note gap across
 * all 4 lanes combined (preventing simultaneous chords and sub-threshold double-taps).
 */
function enforceGlobalNoteSpacing(notes: PulseNote[], minGlobalGapSec: number): PulseNote[] {
  const sorted = [...notes].sort((a, b) => a.hitTime - b.hitTime);
  const filtered: PulseNote[] = [];
  let lastHitTime = -Infinity;

  for (const note of sorted) {
    if (note.hitTime - lastHitTime < minGlobalGapSec - GAP_EPSILON_SEC) {
      continue;
    }
    filtered.push({ ...note, id: filtered.length + 1 });
    lastHitTime = note.hitTime;
  }

  return filtered;
}

export function getComboMultiplier(combo: number): number {
  if (combo >= 30) return 1.5;
  if (combo >= 15) return 1.25;
  return 1.0;
}

export function generateBeatmap(
  beatDuration: number = BEAT_DURATION,
  difficulty: DifficultyId = 'pro',
  flow: FlowMode = 'clockwise',
): PulseNote[] {
  const isDefaultTempo = Math.abs(beatDuration - BEAT_DURATION) < 0.0001;
  const minGlobalGapSec = getMinGlobalNoteGapSec(beatDuration, difficulty);
  const rawNotes = isDefaultTempo
    ? generateDefaultBeatmap(beatDuration, difficulty)
    : generateOverclockBeatmap(beatDuration, difficulty);
  const baseNotes = enforceGlobalNoteSpacing(rawNotes, minGlobalGapSec);
  // Hold notes exist ONLY in OVERCLOCK (non-default tempo). OVERDRIVE / WINTER stay 100% tap-only.
  const holdGapSec = Math.max(minGlobalGapSec, DYNAMIC_MIN_GLOBAL_GAP_MS[difficulty] / 1000);

  if (flow === 'dynamic') {
    // Space notes to DYNAMIC thresholds before motif assignment so 4-note motifs flow cleanly,
    // then run the mandatory global post-validation pass at the very end of the DYNAMIC pipeline.
    const spacedNotes = enforceDynamicGlobalInvariant(baseNotes, difficulty, false);
    const dynamicNotes = applyDynamicFlow(spacedNotes, beatDuration, difficulty);
    const finalDynamic = enforceDynamicGlobalInvariant(dynamicNotes, difficulty);
    return isDefaultTempo ? finalDynamic : applyOverclockHolds(finalDynamic, beatDuration, holdGapSec);
  }
  return isDefaultTempo ? baseNotes : applyOverclockHolds(baseNotes, beatDuration, holdGapSec);
}

/**
 * Mandatory global post-validation pass for FLOW: DYNAMIC (runs after Edition,
 * Difficulty, Clutch, and lane choreography).
 * - Stable sorts all notes by ascending `hitTime` (preserving generation order on ties).
 * - Strictly forbids simultaneous notes (`dt === 0`) on any lane.
 * - Enforces global minimum inter-note gap across all 4 lanes combined by dropping
 *   conflicting notes rather than shifting/clamping timestamps.
 */
function enforceDynamicGlobalInvariant(
  notes: PulseNote[],
  difficulty: DifficultyId,
  laneAware = true,
): PulseNote[] {
  const minGapMs = DYNAMIC_MIN_GLOBAL_GAP_MS[difficulty];
  const indexed = notes.map((note, order) => ({ note, order }));
  indexed.sort((a, b) => (a.note.hitTime - b.note.hitTime) || (a.order - b.order));

  const switchGapMs = DYNAMIC_MIN_LANE_SWITCH_GAP_MS[difficulty];
  const filtered: PulseNote[] = [];
  let lastHitTime = -Infinity;
  let fastRun = 0;

  for (const { note } of indexed) {
    let isFast = false;
    if (filtered.length > 0) {
      const prev = filtered[filtered.length - 1];
      const dtMs = (note.hitTime - lastHitTime) * 1000;
      if (dtMs <= 0 || dtMs < minGapMs - 1e-6) {
        continue;
      }
      if (!laneAware) {
        filtered.push({ ...note, id: filtered.length + 1 });
        lastHitTime = note.hitTime;
        continue;
      }
      const laneDiff = Math.abs(laneOf(note) - laneOf(prev));
      if (laneDiff !== 0 && dtMs < switchGapMs - 1e-6) continue;
      if (laneDiff === 2 && dtMs < DYNAMIC_MIN_OPPOSITE_GAP_MS - 1e-6) continue;
      isFast = dtMs < switchGapMs - 1e-6;
      if (isFast && fastRun >= 1) continue;
    }
    fastRun = isFast ? fastRun + 1 : 0;
    filtered.push({ ...note, id: filtered.length + 1 });
    lastHitTime = note.hitTime;
  }

  return filtered;
}

/** Hold targets (seconds): spread over 0-20s, 20-44s and the 45-60s Clutch x3 section. */
const OVERCLOCK_HOLD_TARGETS_SEC = [6, 12, 18, 24, 31, 38, 47, 51, 54.5];
const HOLD_MAX_END_SEC = 59.2;
const HOLD_MAX_DROPPED_NOTES = 3;

/**
 * Converts 6-10 on-beat OVERCLOCK notes into Hold notes (1 beat normally, 1.5 beats in Clutch).
 * Invariant: no other note may land in (hitTime, endTime + minGlobalGap]; conflicting notes are
 * dropped (candidates that would drop more than HOLD_MAX_DROPPED_NOTES are skipped).
 * Pure & deterministic; never touches the tap notes outside the hold windows.
 */
function applyOverclockHolds(
  notes: PulseNote[],
  beatDuration: number,
  minGlobalGapSec: number,
): PulseNote[] {
  let current = notes.map((note) => ({ ...note }));

  for (const target of OVERCLOCK_HOLD_TARGETS_SEC) {
    let best: { note: PulseNote; endTime: number; ms: number; drops: number } | null = null;
    for (const note of current) {
      if (note.type === 'hold' || Math.abs(note.hitTime - target) > 2.5) continue;
      const beat = note.hitTime / beatDuration;
      if (Math.abs(beat - Math.round(beat)) > 1e-3) continue;
      const beats = note.hitTime >= CLUTCH_START - GAP_EPSILON_SEC ? 1.5 : 1;
      const ms = Math.round(beatDuration * 1000 * beats);
      const endTime = note.hitTime + ms / 1000;
      if (endTime > HOLD_MAX_END_SEC) continue;
      let drops = 0;
      let blocked = false;
      for (const other of current) {
        if (other === note) continue;
        const inWindow = other.hitTime > note.hitTime && other.hitTime <= endTime + minGlobalGapSec;
        if (!inWindow) continue;
        if (other.type === 'hold') blocked = true;
        drops += 1;
      }
      // A candidate directly after an existing hold's window must also keep that gap.
      for (const other of current) {
        if (other.type === 'hold' && note.hitTime > other.hitTime && note.hitTime <= (other.endTime ?? 0) + minGlobalGapSec) {
          blocked = true;
        }
      }
      if (blocked || drops > HOLD_MAX_DROPPED_NOTES) continue;
      if (
        best === null ||
        drops < best.drops ||
        (drops === best.drops && Math.abs(note.hitTime - target) < Math.abs(best.note.hitTime - target))
      ) {
        best = { note, endTime, ms, drops };
      }
    }
    if (!best) continue;
    const chosen = best;
    current = current
      .filter(
        (other) =>
          other === chosen.note ||
          !(other.hitTime > chosen.note.hitTime && other.hitTime <= chosen.endTime + minGlobalGapSec),
      )
      .map((other) =>
        other === chosen.note
          ? {
              ...other,
              type: 'hold' as const,
              holdDurationMs: chosen.ms,
              endTime: chosen.endTime,
              holdState: 'idle' as const,
              holdProgress: 0,
              isDouble: false,
            }
          : other,
      );
  }

  return current
    .sort((a, b) => a.hitTime - b.hitTime)
    .map((note, index) => ({ ...note, id: index + 1 }));
}

/**
 * Returns the approach lead-time (seconds) scaled cleanly per BPM so the maximum
 * simultaneous approaching notes visually in flight stays clean (<= 3).
 */
export function getApproachTime(
  beatDuration: number,
  difficulty: DifficultyId,
  isClutch: boolean,
): number {
  const diff = DIFFICULTIES[difficulty];
  const base = isClutch ? diff.clutchApproach : diff.normalApproach;
  const tempoScale = Math.min(1, beatDuration / BEAT_DURATION);
  const scaled = isClutch ? Math.max(0.72, base * tempoScale) : base * tempoScale;
  return Number(scaled.toFixed(3));
}

function generateDefaultBeatmap(
  beatDuration: number,
  difficulty: DifficultyId,
): PulseNote[] {
  const normalApproach = getApproachTime(beatDuration, difficulty, false);
  const clutchApproach = getApproachTime(beatDuration, difficulty, true);

  const midStartBeat = MID_START_BEAT;
  const riserStartBeat = RISER_START_BEAT;
  const clutchStartBeat = Math.round(CLUTCH_START / beatDuration);
  const finaleStartBeat = FINALE_START_BEAT;

  const notes: PulseNote[] = [];
  let id = 1;
  let lane = 0;
  let lastGlobalHitTime = -Infinity;
  const firstBeat = Math.ceil((LEAD_IN_BUFFER + normalApproach) / beatDuration);
  const minGlobalGap = getMinGlobalNoteGapSec(beatDuration, difficulty);

  const addNote = (beat: number, noteLane: number, approachTime: number, isDouble = false) => {
    const hitTime = beat * beatDuration;
    if (hitTime >= TRACK_DURATION) return;
    if (hitTime - lastGlobalHitTime < minGlobalGap - GAP_EPSILON_SEC) return;
    notes.push({
      id: id++,
      hitTime,
      angle: ANGLES[((noteLane % ANGLES.length) + ANGLES.length) % ANGLES.length],
      approachTime,
      resolved: false,
      isDouble,
    });
    lastGlobalHitTime = hitTime;
  };

  // Act 1 (Warm-up): steady clockwise quarter notes locked 1:1 to the kick.
  for (let beat = firstBeat; beat < midStartBeat; beat++) {
    addNote(beat, lane, normalApproach, false);
    if (difficulty === 'challenger' && beat >= firstBeat + 8 && beat % 8 === 7) {
      addNote(beat + 0.5, lane, normalApproach, true);
    }
    lane = (lane + 1) % ANGLES.length;
  }

  // Act 2 (Mid-game): alternates steady clockwise groove with syncopated 2-note phrases.
  for (let barBeat = midStartBeat; barBeat < riserStartBeat; barBeat += 4) {
    const bar = Math.floor(barBeat / 4);

    if (difficulty !== 'rookie' && bar >= 11 && bar % 4 === 1) {
      // Clean syncopated 2-note phrase (beat 1, rest, and-of-2 + 3, beat 4).
      addNote(barBeat, lane, normalApproach, false);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 1.5, lane, normalApproach, true);
      addNote(barBeat + 2.0, lane, normalApproach, true);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 3.0, lane, normalApproach, false);
      if (difficulty === 'challenger') {
        addNote(barBeat + 3.5, lane, normalApproach, true);
      }
      lane = (lane + 1) % ANGLES.length;
    } else if (difficulty !== 'rookie' && (bar % 4 === 3 || bar === 22)) {
      // Same-lane turnaround double-tap (beats 3 & 3.5, rest on 4).
      addNote(barBeat, lane, normalApproach, false);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 1, lane, normalApproach, false);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 2, lane, normalApproach, true);
      addNote(barBeat + 2.5, lane, normalApproach, true);
      lane = (lane + 1) % ANGLES.length;
    } else if (difficulty === 'rookie') {
      for (let offset = 0; offset < 4; offset++) {
        // Keep Rookie relaxed: skip beat 4 on alternating bars in mid-game.
        if (bar % 2 === 1 && offset === 3) continue;
        addNote(barBeat + offset, lane, normalApproach, false);
        lane = (lane + 1) % ANGLES.length;
      }
    } else {
      for (let offset = 0; offset < 4; offset++) {
        addNote(barBeat + offset, lane, normalApproach, false);
        if (difficulty === 'challenger' && bar % 2 === 0 && offset === 2) {
          addNote(barBeat + offset + 0.5, lane, normalApproach, true);
        }
        lane = (lane + 1) % ANGLES.length;
      }
    }
  }

  // Pre-Clutch Riser: clean clockwise quarter notes, final beat open before 45.0s drop.
  for (let beat = riserStartBeat; beat < clutchStartBeat - 1; beat++) {
    addNote(beat, lane, normalApproach, false);
    lane = (lane + 1) % ANGLES.length;
  }

  // Act 3 (Clutch Mode): punchy clockwise gallop (TA-ta TA | TA-ta TA) with >= 1-beat breathing gaps.
  for (let barBeat = clutchStartBeat; barBeat < finaleStartBeat; barBeat += 4) {
    const clutchBar = Math.floor((barBeat - clutchStartBeat) / 4);

    if (difficulty === 'rookie') {
      // Steady quarter-note pulse in Rookie Clutch (>= 468.75ms, well above 280ms floor).
      addNote(barBeat, lane, clutchApproach, false);
      lane = (lane + 1) % ANGLES.length;
      addNote(barBeat + 1, lane, clutchApproach, false);
      lane = (lane + 1) % ANGLES.length;
      addNote(barBeat + 2, lane, clutchApproach, false);
      lane = (lane + 1) % ANGLES.length;
      addNote(barBeat + 3, lane, clutchApproach, false);
      lane = (lane + 1) % ANGLES.length;
      continue;
    }

    if (difficulty === 'challenger' && clutchBar % 2 === 1) {
      // Odd Challenger Clutch bar: 2-note burst -> 1.0-beat breath -> 3-note burst -> 1.5-beat breath.
      addNote(barBeat, lane, clutchApproach, true);
      addNote(barBeat + 0.5, lane, clutchApproach, true);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 1.5, lane, clutchApproach, true);
      addNote(barBeat + 2, lane, clutchApproach, true);
      addNote(barBeat + 2.5, lane, clutchApproach, true);
      lane = (lane + 1) % ANGLES.length;
      continue;
    }

    addNote(barBeat, lane, clutchApproach, true);
    addNote(barBeat + 0.5, lane, clutchApproach, true);
    lane = (lane + 1) % ANGLES.length;

    addNote(barBeat + 1, lane, clutchApproach, false);
    lane = (lane + 1) % ANGLES.length;

    addNote(barBeat + 2, lane, clutchApproach, true);
    addNote(barBeat + 2.5, lane, clutchApproach, true);
    lane = (lane + 1) % ANGLES.length;

    addNote(barBeat + 3, lane, clutchApproach, false);
    lane = (lane + 1) % ANGLES.length;
  }

  // Final 2-bar Clutch sprint: musical burst-and-breath sweep.
  const finaleOffsets =
    difficulty === 'rookie'
      ? [0, 1, 2, 3, 4, 5, 6, 7]
      : difficulty === 'pro'
        ? [0, 0.5, 1, 2, 2.5, 3, 4, 5, 6, 6.5, 7]
        : [0, 0.5, 1, 2, 2.5, 3, 4, 4.5, 5, 6, 6.5, 7];
  for (let idx = 0; idx < finaleOffsets.length; idx++) {
    const offset = finaleOffsets[idx];
    const beat = finaleStartBeat + offset;
    if (beat * beatDuration >= TRACK_DURATION) break;
    const prevGap = idx > 0 ? offset - finaleOffsets[idx - 1] : Infinity;
    const nextGap = idx < finaleOffsets.length - 1 ? finaleOffsets[idx + 1] - offset : Infinity;
    const inBurst = prevGap <= 0.5 + GAP_EPSILON_SEC || nextGap <= 0.5 + GAP_EPSILON_SEC;
    addNote(beat, lane, clutchApproach, inBurst);
    lane = (lane + 1) % ANGLES.length;
  }

  return notes;
}

/**
 * Dedicated 148 BPM (OVERCLOCK) beatmap generator.
 * Enforces strict same-lane temporal & visual separation (scaled by approach speed so
 * note circles and double-tap rings never overlap on any lane at 1280x720 or 1920x1080)
 * while aligning patterns to the 3-phase liquid-cyber DnB arrangement.
 */
function generateOverclockBeatmap(
  beatDuration: number,
  difficulty: DifficultyId,
): PulseNote[] {
  const normalApproach = getApproachTime(beatDuration, difficulty, false);
  const clutchApproach = getApproachTime(beatDuration, difficulty, true);

  // Aligned to exact 148 BPM musical milestones in BeatSequencer:
  // bar 12 (beat 48 = 19.46s) Escalation, bar 27 (beat 108 = 43.78s) Build-Up,
  // beat 111 (exact 45.00s) Clutch x3 Drop, beat 139 (56.35s) Finale Sprint.
  const escalationStartBeat = 48;
  const buildStartBeat = 108;
  const clutchStartBeat = Math.round(CLUTCH_START / beatDuration); // 111 at 148 BPM
  const finaleStartBeat = clutchStartBeat + 28; // 7 bars of Clutch groove before finale

  const notes: PulseNote[] = [];
  const lastLaneHitTime = [-Infinity, -Infinity, -Infinity, -Infinity];
  let lastGlobalHitTime = -Infinity;
  let id = 1;
  let lane = 0;

  const firstBeat = Math.ceil((LEAD_IN_BUFFER + normalApproach) / beatDuration);
  const minGlobalGap = getMinGlobalNoteGapSec(beatDuration, difficulty);

  const addFairNote = (beat: number, approachTime: number, isDouble = false) => {
    const hitTime = beat * beatDuration;
    if (hitTime >= TRACK_DURATION - 0.14) return;
    if (hitTime - lastGlobalHitTime < minGlobalGap - GAP_EPSILON_SEC) return;

    // Guarantee consecutive notes on the same lane stay >= 1.25 beats AND >= 38% of lane travel apart
    // (~58px–90px center-to-center at 720p, well above the ~38px outer ring diameter).
    const minSameLaneGap = Math.max(beatDuration * 1.25, approachTime * 0.38);

    let chosenLane = -1;
    for (let probe = 0; probe < ANGLES.length; probe++) {
      const candidate = (lane + probe) % ANGLES.length;
      if (hitTime - lastLaneHitTime[candidate] >= minSameLaneGap) {
        chosenLane = candidate;
        break;
      }
    }
    if (chosenLane === -1) return;

    notes.push({
      id: id++,
      hitTime,
      angle: ANGLES[chosenLane],
      approachTime,
      resolved: false,
      isDouble,
    });
    lastLaneHitTime[chosenLane] = hitTime;
    lastGlobalHitTime = hitTime;
    lane = (chosenLane + 1) % ANGLES.length;
  };

  // Phase 1 (Ignition, 0s–19.46s): steady clockwise pulse with clean 2-step accents on Challenger.
  for (let beat = firstBeat; beat < escalationStartBeat; beat++) {
    const bar = Math.floor(beat / 4);
    const beatInBar = beat % 4;
    if (difficulty === 'rookie' && bar >= 4 && bar % 2 === 1 && beatInBar === 3) {
      continue;
    }
    addFairNote(beat, normalApproach, false);
    if (difficulty === 'challenger' && bar >= 4 && bar % 2 === 1 && beatInBar === 2) {
      addFairNote(beat + 0.5, normalApproach, true);
    }
  }

  // Phase 2 (Escalation, 19.46s–43.78s): 2-step DnB groove (1, 2, & of 3, 4) with clean lane rotation.
  for (let barBeat = escalationStartBeat; barBeat < buildStartBeat; barBeat += 4) {
    const bar = Math.floor((barBeat - escalationStartBeat) / 4);

    if (difficulty === 'rookie') {
      for (let offset = 0; offset < 4; offset++) {
        if (bar % 2 === 1 && offset === 3) continue;
        addFairNote(barBeat + offset, normalApproach, false);
      }
      continue;
    }

    if (bar % 4 === 1) {
      // Classic 2-step DnB syncopation (lanes rotate on every hit).
      // On PRO at 148 BPM, use 0.75-beat (~304ms) dotted-eighth syncopation to stay >= 220ms.
      addFairNote(barBeat, normalApproach, false);
      addFairNote(barBeat + 1, normalApproach, false);
      if (difficulty === 'challenger') {
        addFairNote(barBeat + 2, normalApproach, true);
        addFairNote(barBeat + 2.5, normalApproach, true);
        addFairNote(barBeat + 3, normalApproach, true);
      } else {
        addFairNote(barBeat + 2.25, normalApproach, true);
        addFairNote(barBeat + 3, normalApproach, true);
      }
    } else if (bar % 4 === 3) {
      // Turnaround groove leading into next 4-bar phrase.
      addFairNote(barBeat, normalApproach, false);
      addFairNote(barBeat + 1, normalApproach, false);
      if (difficulty === 'challenger') {
        addFairNote(barBeat + 2, normalApproach, true);
        addFairNote(barBeat + 2.5, normalApproach, true);
        addFairNote(barBeat + 3.5, normalApproach, false);
      } else {
        addFairNote(barBeat + 2, normalApproach, true);
        addFairNote(barBeat + 2.75, normalApproach, true);
      }
    } else {
      for (let offset = 0; offset < 4; offset++) {
        addFairNote(barBeat + offset, normalApproach, false);
        if (difficulty === 'challenger' && bar % 2 === 0 && offset === 2) {
          addFairNote(barBeat + 2.5, normalApproach, true);
        }
      }
    }
  }

  // Clean Build-Up (43.78s–45.00s): 2 telegraph quarters + open breath before 45.0s drop.
  addFairNote(buildStartBeat, normalApproach, false);
  addFairNote(buildStartBeat + 1, normalApproach, false);

  // Phase 3 (Clutch x3 Drop, 45.00s–56.35s): energetic breakbeat phrases, rotating lanes every note.
  for (let barBeat = clutchStartBeat; barBeat < finaleStartBeat; barBeat += 4) {
    const clutchBar = Math.floor((barBeat - clutchStartBeat) / 4);

    if (difficulty === 'rookie') {
      // Rookie Clutch at 148 BPM: 0.75-beat (~304ms) & quarter-note (~405ms) spacing (>= 280ms).
      addFairNote(barBeat, clutchApproach, false);
      addFairNote(barBeat + 1, clutchApproach, false);
      if (clutchBar % 2 === 0) {
        addFairNote(barBeat + 2.25, clutchApproach, true);
        addFairNote(barBeat + 3, clutchApproach, true);
      } else {
        addFairNote(barBeat + 2, clutchApproach, false);
        addFairNote(barBeat + 3, clutchApproach, false);
      }
      continue;
    }

    if (difficulty === 'pro') {
      if (clutchBar % 2 === 0) {
        // Punchy DnB syncopation locked to 16th grid with >= 0.75-beat (~304ms >= 220ms) gaps.
        addFairNote(barBeat, clutchApproach, true);
        addFairNote(barBeat + 0.75, clutchApproach, true);
        addFairNote(barBeat + 1.5, clutchApproach, false);
        addFairNote(barBeat + 2.5, clutchApproach, true);
        addFairNote(barBeat + 3.25, clutchApproach, true);
      } else {
        // Driving 2-step answer with >= 0.75-beat (~304ms >= 220ms) gaps.
        addFairNote(barBeat, clutchApproach, false);
        addFairNote(barBeat + 1, clutchApproach, false);
        addFairNote(barBeat + 1.75, clutchApproach, true);
        addFairNote(barBeat + 2.5, clutchApproach, true);
        addFairNote(barBeat + 3.25, clutchApproach, false);
      }
      continue;
    }

    // Challenger: high-energy breakbeat syncopation, 100% readable & FC-able
    if (clutchBar % 2 === 0) {
      addFairNote(barBeat, clutchApproach, true);
      addFairNote(barBeat + 0.5, clutchApproach, true);
      addFairNote(barBeat + 1, clutchApproach, false);
      addFairNote(barBeat + 2, clutchApproach, true);
      addFairNote(barBeat + 2.5, clutchApproach, true);
      addFairNote(barBeat + 3, clutchApproach, false);
    } else {
      addFairNote(barBeat, clutchApproach, true);
      addFairNote(barBeat + 0.5, clutchApproach, true);
      addFairNote(barBeat + 1.5, clutchApproach, false);
      addFairNote(barBeat + 2, clutchApproach, true);
      addFairNote(barBeat + 2.5, clutchApproach, true);
    }
  }

  // Final Sprint (56.35s–59.86s): musical burst-and-breath sweep without overlapping notes.
  if (difficulty === 'rookie') {
    for (let idx = 0; ; idx++) {
      const beat = finaleStartBeat + idx;
      if (beat * beatDuration >= TRACK_DURATION - 0.25) break;
      addFairNote(beat, clutchApproach, false);
    }
  } else if (difficulty === 'pro') {
    const proSprintOffsets = [0, 0.75, 1.5, 2.25, 3, 3.75, 4.5, 5.25, 6, 6.75, 7.5];
    for (const offset of proSprintOffsets) {
      addFairNote(finaleStartBeat + offset, clutchApproach, offset % 1 !== 0);
    }
  } else {
    const challengerSprintOffsets = [0, 0.5, 1, 2, 2.5, 3, 4, 4.5, 5, 6, 6.5, 7];
    for (let idx = 0; idx < challengerSprintOffsets.length; idx++) {
      const offset = challengerSprintOffsets[idx];
      const beat = finaleStartBeat + offset;
      if (beat * beatDuration >= TRACK_DURATION - 0.35) break;
      const prevGap = idx > 0 ? offset - challengerSprintOffsets[idx - 1] : Infinity;
      const nextGap = idx < challengerSprintOffsets.length - 1 ? challengerSprintOffsets[idx + 1] - offset : Infinity;
      const inBurst = prevGap <= 0.5 + GAP_EPSILON_SEC || nextGap <= 0.5 + GAP_EPSILON_SEC;
      addFairNote(beat, clutchApproach, inBurst);
    }
  }

  return notes;
}

function laneOf(note: PulseNote): number {
  return Math.round(note.angle / (Math.PI / 2)) % ANGLES.length;
}

/** Deterministic 32-bit hash (Mulberry32 step) — zero Math.random() nondeterminism. */
function hashSeed(input: number): number {
  let t = (input + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0);
}

// Structured 4-note absolute-lane rhythmic motifs (0=Right, 1=Bottom, 2=Left, 3=Top).
// Phrases switch strictly on 8-beat (normal) or 4-beat (Clutch) boundaries.
const DYNAMIC_MOTIFS: ReadonlyArray<readonly number[]> = [
  [3, 0, 1, 2], // Clean Clockwise sweep (4 notes)
  [3, 2, 1, 0], // Clean Counter-Clockwise sweep (4 notes)
  [2, 0, 2, 0], // Clean Horizontal ping-pong (Left <-> Right)
  [3, 1, 3, 1], // Clean Vertical ping-pong (Top <-> Bottom)
  [3, 0, 3, 0], // Simple 2-step back-and-forth (Top -> Right -> Top -> Right)
];

/**
 * Deterministic phrase-based lane choreographer for DYNAMIC mode.
 * Assigns readable 4-note rhythmic motifs switching cleanly only on 8-beat (2-bar)
 * boundaries during normal play and 4-beat (1-bar) boundaries during Clutch.
 */
function applyDynamicFlow(
  notes: PulseNote[],
  beatDuration: number,
  difficulty: DifficultyId,
): PulseNote[] {
  const difficultySalt = difficulty === 'rookie' ? 17 : difficulty === 'pro' ? 53 : 97;
  const tempoSalt = Math.round(60 / beatDuration) * 31 + difficultySalt;
  const clutchStartBeat = Math.round(CLUTCH_START / beatDuration);

  let currentLane = 0;
  let currentPhrase = -1;
  let activeMotifIdx = 0;
  let motifOffset = 0;
  let stepInPhrase = 0;

  const switchGapMs = DYNAMIC_MIN_LANE_SWITCH_GAP_MS[difficulty];
  const result: PulseNote[] = [];
  let lastKeptHit = -Infinity;
  let fastRun = 0;

  notes.forEach((note, idx) => {
    const beat = Math.round((note.hitTime / beatDuration) * 8) / 8;
    const isClutch = note.hitTime >= CLUTCH_START - GAP_EPSILON_SEC;
    const phraseId = isClutch
      ? 100 + Math.floor(Math.max(0, beat - clutchStartBeat) / 4)
      : Math.floor(beat / 8);

    if (phraseId !== currentPhrase) {
      const h = hashSeed(phraseId * 131 + tempoSalt);
      if (currentPhrase === -1) {
        // Start dynamically (CCW / horizontal / vertical / 2-step) so DYNAMIC feels distinct immediately.
        activeMotifIdx = 1 + (h % (DYNAMIC_MOTIFS.length - 1));
      } else {
        // Never repeat the exact same motif on consecutive phrase boundaries.
        activeMotifIdx = (activeMotifIdx + 1 + (h % (DYNAMIC_MOTIFS.length - 1))) % DYNAMIC_MOTIFS.length;
      }
      currentPhrase = phraseId;
      stepInPhrase = 0;

      const nextMotif = DYNAMIC_MOTIFS[activeMotifIdx];
      if (idx === 0) {
        motifOffset = 0;
      } else if (new Set(nextMotif).size === 4) {
        // 4-lane sweep: continue seamlessly from the current lane in sweep order.
        motifOffset = (nextMotif.indexOf(currentLane) + 1) % nextMotif.length;
      } else {
        // 2-lane ping-pong: never double-hit the same lane on a phrase transition.
        motifOffset = nextMotif[0] === currentLane ? 1 : 0;
      }
    }

    const dtMs = (note.hitTime - lastKeptHit) * 1000;
    const isFast = result.length > 0 && dtMs < switchGapMs - 1e-6;
    let chosenLane: number;
    if (isFast) {
      // Fast pair: force same-lane double-tap; cap at 2 consecutive fast notes.
      if (fastRun >= 1) return;
      chosenLane = currentLane;
      fastRun += 1;
    } else {
      const motif = DYNAMIC_MOTIFS[activeMotifIdx];
      chosenLane = motif[(motifOffset + stepInPhrase) % motif.length];
      stepInPhrase += 1;
      fastRun = 0;
      if (
        result.length > 0 &&
        dtMs < DYNAMIC_MIN_OPPOSITE_GAP_MS - 1e-6 &&
        Math.abs(chosenLane - currentLane) === 2
      ) {
        // Never jump 180 degrees on a quick pair: step to the adjacent 90-degree lane.
        chosenLane = (currentLane + 1) % ANGLES.length;
      }
    }
    currentLane = chosenLane;
    lastKeptHit = note.hitTime;

    // Keep double-tap visual ring accurate if a sub-threshold partner note was dropped.
    const prevGap = idx > 0 ? note.hitTime - notes[idx - 1].hitTime : Infinity;
    const nextGap = idx < notes.length - 1 ? notes[idx + 1].hitTime - note.hitTime : Infinity;
    const keepDouble = Boolean(note.isDouble) && Math.min(prevGap, nextGap) <= beatDuration * 0.85;

    result.push({
      ...note,
      angle: ANGLES[chosenLane],
      isDouble: keepDouble,
    });
  });

  return result;
}

export interface BenchmarkEvent {
  hitTime: number;
  score: number;
}

/** Balanced Pro Ghost target (~76% of theoretical max score: 40% Perfect, 60% Great). */
export function generateProBenchmark(notes: PulseNote[], difficultyMultiplier = 1): BenchmarkEvent[] {
  return notes.map((note, index) => {
    const comboMultiplier = getComboMultiplier(index + 1);
    const clutchMultiplier = note.hitTime >= CLUTCH_START ? 3 : 1;
    const base = index % 10 < 4 ? 300 : 180;
    return {
      hitTime: note.hitTime,
      score: Math.round(base * clutchMultiplier * comboMultiplier * difficultyMultiplier),
    };
  });
}
