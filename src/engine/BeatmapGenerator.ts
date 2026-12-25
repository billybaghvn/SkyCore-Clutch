import { BEAT_DURATION, TRACK_DURATION } from '../audio/BeatSequencer';
import type { PulseNote } from './type';

const ANGLES = [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]; // Right, Down, Left, Up
const LEAD_IN_BUFFER = 2;
const MID_START_BEAT = 40;
const RISER_START_BEAT = 92;
const CLUTCH_START = 45;
const CLUTCH_START_BEAT = Math.round(CLUTCH_START / BEAT_DURATION); // 96
const FINALE_START_BEAT = 120;
const NORMAL_APPROACH = 1.35;
const CLUTCH_APPROACH = 0.95;

export function getComboMultiplier(combo: number): number {
  if (combo >= 30) return 1.5;
  if (combo >= 15) return 1.25;
  return 1.0;
}

export function generateBeatmap(): PulseNote[] {
  const notes: PulseNote[] = [];
  let id = 1;
  let lane = 0;
  const firstBeat = Math.ceil((LEAD_IN_BUFFER + NORMAL_APPROACH) / BEAT_DURATION);

  const addNote = (beat: number, noteLane: number, approachTime: number, isDouble = false) => {
    const hitTime = beat * BEAT_DURATION;
    if (hitTime >= TRACK_DURATION) return;
    notes.push({
      id: id++,
      hitTime,
      angle: ANGLES[((noteLane % ANGLES.length) + ANGLES.length) % ANGLES.length],
      approachTime,
      resolved: false,
      isDouble,
    });
  };

  // Act 1 (Warm-up, beats 8..39): steady clockwise quarter notes locked 1:1 to the kick.
  for (let beat = firstBeat; beat < MID_START_BEAT; beat++) {
    addNote(beat, lane, NORMAL_APPROACH, false);
    lane = (lane + 1) % ANGLES.length;
  }

  // Act 2 (Mid-game, bars 10..22, ~18.75s..43.1s):
  // Alternates steady clockwise groove with clean, readable syncopated 2-note phrases
  // between 20s and 44s so mid-game stays engaging before Clutch hits.
  for (let barBeat = MID_START_BEAT; barBeat < RISER_START_BEAT; barBeat += 4) {
    const bar = Math.floor(barBeat / 4);

    if (bar >= 11 && bar % 4 === 1) {
      // Bars 11, 15, 19 (~20.6s, 28.1s, 35.6s): clean syncopated 2-note phrase (beat 1, rest, and-of-2 + 3, beat 4).
      addNote(barBeat, lane, NORMAL_APPROACH, false);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 1.5, lane, NORMAL_APPROACH, true);
      addNote(barBeat + 2.0, lane, NORMAL_APPROACH, true);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 3.0, lane, NORMAL_APPROACH, false);
      lane = (lane + 1) % ANGLES.length;
    } else if (bar % 4 === 3 || bar === 22) {
      // Bars 13, 17, 21, 22 (~24.4s, 31.9s, 39.4s, 41.25s): same-lane turnaround double-tap (beats 3 & 3.5, rest on 4).
      addNote(barBeat, lane, NORMAL_APPROACH, false);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 1, lane, NORMAL_APPROACH, false);
      lane = (lane + 1) % ANGLES.length;

      addNote(barBeat + 2, lane, NORMAL_APPROACH, true);
      addNote(barBeat + 2.5, lane, NORMAL_APPROACH, true);
      lane = (lane + 1) % ANGLES.length;
    } else {
      for (let offset = 0; offset < 4; offset++) {
        addNote(barBeat + offset, lane, NORMAL_APPROACH, false);
        lane = (lane + 1) % ANGLES.length;
      }
    }
  }

  // Pre-Clutch Riser (beats 92..94): clean clockwise quarter notes, beat 95 open before 45.0s drop.
  for (let beat = RISER_START_BEAT; beat < CLUTCH_START_BEAT - 1; beat++) {
    addNote(beat, lane, NORMAL_APPROACH, false);
    lane = (lane + 1) % ANGLES.length;
  }

  // Act 3 (Clutch Mode, beats 96..119): punchy clockwise gallop (TA-ta TA | TA-ta TA).
  for (let barBeat = CLUTCH_START_BEAT; barBeat < FINALE_START_BEAT; barBeat += 4) {
    addNote(barBeat, lane, CLUTCH_APPROACH, true);
    addNote(barBeat + 0.5, lane, CLUTCH_APPROACH, true);
    lane = (lane + 1) % ANGLES.length;

    addNote(barBeat + 1, lane, CLUTCH_APPROACH, false);
    lane = (lane + 1) % ANGLES.length;

    addNote(barBeat + 2, lane, CLUTCH_APPROACH, true);
    addNote(barBeat + 2.5, lane, CLUTCH_APPROACH, true);
    lane = (lane + 1) % ANGLES.length;

    addNote(barBeat + 3, lane, CLUTCH_APPROACH, false);
    lane = (lane + 1) % ANGLES.length;
  }

  // Final 2-bar Clutch sprint (beats 120..127.5): smooth clockwise 8th-note sweep.
  for (let eighth = 0; ; eighth++) {
    const beat = FINALE_START_BEAT + eighth / 2;
    if (beat * BEAT_DURATION >= TRACK_DURATION) break;
    addNote(beat, lane, CLUTCH_APPROACH, false);
    lane = (lane + 1) % ANGLES.length;
  }

  return notes;
}

export interface BenchmarkEvent {
  hitTime: number;
  score: number;
}

/** Balanced Pro Ghost target (~76% of theoretical max score: 40% Perfect, 60% Great). */
export function generateProBenchmark(notes: PulseNote[]): BenchmarkEvent[] {
  return notes.map((note, index) => {
    const comboMultiplier = getComboMultiplier(index + 1);
    const clutchMultiplier = note.hitTime >= CLUTCH_START ? 3 : 1;
    const base = index % 10 < 4 ? 300 : 180;
    return {
      hitTime: note.hitTime,
      score: Math.round(base * clutchMultiplier * comboMultiplier),
    };
  });
}
