import type { AudioEngine, EnergyStage } from './AudioEngine';
import type { ThemeId } from '../themes';

export const BPM = 128;
export const OVERCLOCK_BPM = 148;
export const BEAT_DURATION = 60 / BPM;
export const TRACK_DURATION = 60;
const STEPS_PER_BEAT = 4;
const STEP_DURATION = BEAT_DURATION / STEPS_PER_BEAT;

// Calm ambient IDLE loop tempo (~88 BPM, 8th-note grid = 8 steps per 4/4 bar).
const IDLE_BPM = 88;
const IDLE_BEAT_DURATION = 60 / IDLE_BPM;
const IDLE_STEP_DURATION = IDLE_BEAT_DURATION / 2;

// Overdrive Synthwave (Am7 -> Fmaj7 -> Cmaj7 -> G7)
const OVERDRIVE_CHORDS = [
  [57, 60, 64, 67], // Am7
  [53, 57, 60, 64], // Fmaj7
  [60, 64, 67, 71], // Cmaj7
  [55, 59, 62, 65], // G7
];
const OVERDRIVE_BASS_ROOTS = [45, 41, 48, 43];
const OVERDRIVE_BASS_PATTERNS = [
  [0, 0, 0, 7, 0, 0, 10, 7],
  [0, 0, 0, 7, 0, 0, 9, 7],
  [0, 0, 0, 7, 0, 0, 9, 7],
  [0, 0, 0, 7, 0, 0, 10, 7],
];
const ARP_PATTERN = [0, 2, 1, 3, 2, 1, 3, 2];

// Winter Clutch: 100% Public Domain "Carol of the Bells" (Shchedryk, Mykola Leontovych, 1916)
// Arranged at 128 BPM in A minor over the classic descending minor progression (Am -> G -> F -> E).
const WINTER_CHORDS = [
  [57, 60, 64, 69], // Am
  [55, 59, 62, 67], // G
  [53, 57, 60, 65], // F
  [52, 56, 59, 64], // E
];
const WINTER_BASS_ROOTS = [45, 43, 41, 40]; // A2 -> G2 -> F2 -> E2
const WINTER_BASS_PATTERNS = [
  [0, 0, 7, 0, 12, 7, 0, 7],
  [0, 0, 7, 0, 12, 7, 0, 7],
  [0, 0, 7, 0, 12, 7, 0, 7],
  [0, 0, 7, 0, 12, 7, 4, 7],
];

// Iconic 4-note Carol of the Bells ostinato mapped cleanly to 4/4 (16 sixteenth-steps per bar):
// Beat 1: C5 (quarter), Beat 2: B4 (eighth), Beat 2.5: C5 (eighth), Beat 3: A4 (quarter).
const CAROL_OSTINATO_STEPS: Record<number, { midi: number; dur: number; accent: boolean }> = {
  0: { midi: 72, dur: 0.44, accent: true },  // C5
  4: { midi: 71, dur: 0.22, accent: false }, // B4
  6: { midi: 72, dur: 0.22, accent: true },  // C5
  8: { midi: 69, dur: 0.44, accent: true },  // A4
};

// Mid-game warm counter-melodies (bars cycling every 4 bars) echoing Shchedryk's upper voices.
const CAROL_MID_COUNTER: Array<Record<number, number>> = [
  { 0: 76, 4: 74, 6: 76, 8: 72, 12: 76 }, // E5 - D5 - E5 - C5 - E5
  { 0: 74, 4: 72, 6: 74, 8: 71, 12: 74 }, // D5 - C5 - D5 - B4 - D5
  { 0: 72, 4: 71, 6: 72, 8: 69, 12: 72 }, // C5 - B4 - C5 - A4 - C5
  { 0: 71, 4: 68, 6: 71, 8: 76, 12: 74 }, // B4 - G#4 - B4 - E5 - D5
];

// Warm mid-high register Winter Clutch motif (A4-G4-F4-E4 range, never shrill A5!).
const CAROL_CLUTCH_LEAD: Array<Record<number, number>> = [
  { 0: 72, 2: 71, 4: 72, 8: 69, 10: 72, 12: 74 }, // C5-B4-C5 | A4-C5-D5
  { 0: 71, 2: 69, 4: 71, 8: 67, 10: 71, 12: 72 }, // B4-A4-B4 | G4-B4-C5
  { 0: 69, 2: 67, 4: 69, 8: 65, 10: 69, 12: 71 }, // A4-G4-A4 | F4-A4-B4
  { 0: 68, 2: 67, 4: 68, 8: 64, 10: 68, 12: 71 }, // G#4-G4-G#4 | E4-G#4-B4
];

// Warm mid-register 8th/16th bell shimmer for Winter Clutch (C4–E5 max, zero piercing high octave).
const WINTER_CLUTCH_BELL_ARP = [
  [60, 64, 69, 64], // Am warm arpeggio
  [59, 62, 67, 62], // G warm arpeggio
  [57, 60, 65, 60], // F warm arpeggio
  [56, 59, 64, 59], // E warm arpeggio
];

// IDLE Winter music-box Carol of the Bells 8th-note motif (8 steps per bar).
const IDLE_WINTER_CHIMES: Array<Record<number, number>> = [
  { 0: 72, 2: 71, 3: 72, 4: 69, 6: 64 }, // Am: C5 - B4 C5 - A4 - E4
  { 0: 71, 2: 69, 3: 71, 4: 67, 6: 62 }, // G:  B4 - A4 B4 - G4 - D4
  { 0: 69, 2: 67, 3: 69, 4: 65, 6: 60 }, // F:  A4 - G4 A4 - F4 - C4
  { 0: 68, 2: 64, 3: 68, 4: 71, 6: 64 }, // E:  G#4 - E4 G#4 - B4 - E4
];

// Overclock: 148 BPM liquid-cyber DnB / breakbeat in A minor.
// Cycle A: Am9 -> G6 -> Fmaj7(9) -> Dm9
const OVERCLOCK_CHORDS = [
  [57, 60, 64, 67, 71], // Am9
  [55, 59, 62, 64, 67], // G6
  [53, 57, 60, 64, 69], // Fmaj7(9)
  [50, 53, 57, 60, 64], // Dm9
];
// Cycle B (4-bar harmonic variation for 20s–44s Escalation & Clutch momentum):
// Am9 -> Cmaj7(9) -> Fmaj7(9) -> Em9 (lifts up in bar 2 & pulls back into Am9 on bar 4)
const OVERCLOCK_CHORDS_B = [
  [57, 60, 64, 67, 71], // Am9
  [60, 64, 67, 71, 74], // Cmaj7(9)
  [53, 57, 60, 64, 69], // Fmaj7(9)
  [52, 55, 59, 62, 67], // Em9
];
// Sub-bass notes locked strictly under ~90 Hz (41.2 Hz – 82.4 Hz).
const OVERCLOCK_SUB_BARS: Array<{ main: number; glide: number; tail?: number }> = [
  { main: 33, glide: 36 },           // A1 (55Hz) -> C2 (65Hz)
  { main: 31, glide: 35 },           // G1 (49Hz) -> B1 (62Hz)
  { main: 29, glide: 33 },           // F1 (44Hz) -> A1 (55Hz)
  { main: 38, glide: 36, tail: 35 }, // D2 (73Hz) -> C2 (65Hz) -> B1 (62Hz)
];
const OVERCLOCK_SUB_BARS_B: Array<{ main: number; glide: number; tail?: number }> = [
  { main: 33, glide: 31 },           // A1 -> G1
  { main: 36, glide: 38 },           // C2 -> D2 (harmonic lift!)
  { main: 29, glide: 31 },           // F1 -> G1
  { main: 28, glide: 31, tail: 35 }, // E1 (41Hz) -> G1 -> B1 (turnaround into Am)
];
// Reese mid-bass plays one octave above the sub with smooth portamento glides.
const OVERCLOCK_REESE_BARS: Array<{ main: number; glide: number; tail?: number }> = [
  { main: 45, glide: 48 },           // A2 -> C3
  { main: 43, glide: 47 },           // G2 -> B2
  { main: 41, glide: 45 },           // F2 -> A2
  { main: 50, glide: 48, tail: 47 }, // D3 -> C3 -> B2
];
const OVERCLOCK_REESE_BARS_B: Array<{ main: number; glide: number; tail?: number }> = [
  { main: 45, glide: 43 },           // A2 -> G2
  { main: 48, glide: 50 },           // C3 -> D3
  { main: 41, glide: 43 },           // F2 -> G2
  { main: 40, glide: 43, tail: 47 }, // E2 -> G2 -> B2
];
const OVERCLOCK_BASS_ROOTS = [45, 43, 41, 38]; // IDLE lobby bass roots (A2 -> G2 -> F2 -> D2)
// 16th-note humanized hi-hat velocity groove (never a stiff metronome).
const OVERCLOCK_HAT_VELOCITIES = [
  0.86, 0.34, 0.72, 0.42,
  0.94, 0.32, 0.68, 0.46,
  0.84, 0.35, 0.76, 0.4,
  0.95, 0.36, 0.72, 0.5,
];
// Phase 1 (Ignition) sparse melodic liquid motif (plays on even/odd phrases with air).
const OVERCLOCK_IGNITION_MOTIF: Array<Record<number, number>> = [
  { 0: 76, 6: 72, 10: 71 },          // E5 .. C5 .. B4
  { 0: 74, 6: 71, 10: 67 },          // D5 .. B4 .. G4
  { 0: 72, 6: 69, 10: 64 },          // C5 .. A4 .. E4
  { 0: 69, 6: 72, 10: 74 },          // A4 .. C5 .. D5
];
const OVERCLOCK_IGNITION_MOTIF_B: Array<Record<number, number>> = [
  { 0: 76, 6: 74, 10: 72 },          // E5 .. D5 .. C5
  { 0: 79, 6: 76, 10: 74 },          // G5 .. E5 .. D5 (soaring lift over Cmaj7)
  { 0: 76, 6: 72, 10: 69 },          // E5 .. C5 .. A4
  { 0: 74, 6: 71, 10: 76 },          // D5 .. B4 .. E5 (resolves back to Am9)
];
// Phase 2 (Escalation) secondary synth counter-arpeggio steps (Cycle A & B).
const OVERCLOCK_COUNTER_ARP: Array<Record<number, number>> = [
  { 2: 64, 5: 67, 8: 71, 11: 72, 14: 67 },
  { 2: 62, 5: 64, 8: 67, 11: 71, 14: 64 },
  { 2: 60, 5: 64, 8: 69, 11: 72, 14: 64 },
  { 2: 57, 5: 60, 8: 64, 11: 69, 14: 64 },
];
const OVERCLOCK_COUNTER_ARP_B: Array<Record<number, number>> = [
  { 2: 64, 5: 69, 8: 71, 11: 74, 14: 71 },
  { 2: 67, 5: 71, 8: 72, 11: 74, 14: 71 },
  { 2: 64, 5: 69, 8: 72, 11: 76, 14: 72 },
  { 2: 62, 5: 67, 8: 71, 11: 74, 14: 71 },
];
// Phase 3 (Clutch x3) warm, fuller band-limited synth lead melodies (Cycle A + answering Cycle B).
const OVERCLOCK_CLUTCH_LEAD: Array<Record<number, { from: number; to: number; dur: number }>> = [
  {
    0: { from: 71, to: 72, dur: 0.36 },  // B4 -> C5
    4: { from: 72, to: 76, dur: 0.44 },  // C5 -> E5
    10: { from: 76, to: 74, dur: 0.3 },  // E5 -> D5
    13: { from: 74, to: 72, dur: 0.28 }, // D5 -> C5
  },
  {
    0: { from: 72, to: 71, dur: 0.36 },  // C5 -> B4
    4: { from: 71, to: 74, dur: 0.44 },  // B4 -> D5
    10: { from: 74, to: 71, dur: 0.3 },  // D5 -> B4
    13: { from: 71, to: 67, dur: 0.28 }, // B4 -> G4
  },
  {
    0: { from: 67, to: 69, dur: 0.36 },  // G4 -> A4
    4: { from: 69, to: 72, dur: 0.44 },  // A4 -> C5
    10: { from: 72, to: 76, dur: 0.3 },  // C5 -> E5
    13: { from: 76, to: 72, dur: 0.28 }, // E5 -> C5
  },
  {
    0: { from: 72, to: 74, dur: 0.36 },  // C5 -> D5
    4: { from: 74, to: 72, dur: 0.36 },  // D5 -> C5
    8: { from: 72, to: 69, dur: 0.34 },  // C5 -> A4
    12: { from: 69, to: 71, dur: 0.38 }, // A4 -> B4 (resolves into Am9)
  },
];
const OVERCLOCK_CLUTCH_LEAD_B: Array<Record<number, { from: number; to: number; dur: number }>> = [
  {
    0: { from: 72, to: 76, dur: 0.38 },  // C5 -> E5
    5: { from: 76, to: 74, dur: 0.34 },  // E5 -> D5
    10: { from: 74, to: 72, dur: 0.3 },  // D5 -> C5
    13: { from: 72, to: 74, dur: 0.28 }, // C5 -> D5
  },
  {
    0: { from: 74, to: 76, dur: 0.36 },  // D5 -> E5
    4: { from: 76, to: 79, dur: 0.46 },  // E5 -> G5 (euphoric Clutch peak over Cmaj7!)
    10: { from: 79, to: 76, dur: 0.3 },  // G5 -> E5
    13: { from: 76, to: 74, dur: 0.28 }, // E5 -> D5
  },
  {
    0: { from: 74, to: 72, dur: 0.36 },  // D5 -> C5
    4: { from: 72, to: 76, dur: 0.44 },  // C5 -> E5
    10: { from: 76, to: 74, dur: 0.3 },  // E5 -> D5
    13: { from: 74, to: 72, dur: 0.28 }, // D5 -> C5
  },
  {
    0: { from: 72, to: 71, dur: 0.36 },  // C5 -> B4
    4: { from: 71, to: 74, dur: 0.36 },  // B4 -> D5
    8: { from: 74, to: 76, dur: 0.34 },  // D5 -> E5
    12: { from: 76, to: 71, dur: 0.36 }, // E5 -> B4 (smooth pull into Am9)
  },
];

// Exact 148 BPM milestone steps:
// step 192 = bar 12 = 19.459s (Phase 2 Escalation)
// step 428 = 43.378s          (Clean 1-bar / 16-step Build-Up across 43.38s–45.00s)
// step 444 = exact 45.000s    (Phase 3 Clutch x3 Drop with Impact Crash & Sub Drop!)
const OVERCLOCK_ESCALATION_STEP = 192;
const OVERCLOCK_BUILD_START_STEP = 428;
const OVERCLOCK_CLUTCH_STEP = 444;

const RISER_START_STEP = 92 * STEPS_PER_BEAT; // 43.125s (bar 23 -> bar 24 drop)
const PRE_DROP_KICK_SKIP_STEP = 95 * STEPS_PER_BEAT;
const RISER_CLAP_STEPS = new Set([368, 372, 376, 378, 380, 382]);
const CLUTCH_GALLOP_STEPS = new Set([0, 2, 4, 8, 10, 12]);
const FINALE_START_STEP = 120 * STEPS_PER_BEAT;

export class BeatSequencer {
  private readonly audio: AudioEngine;
  private theme: ThemeId = 'overdrive';
  private beatDuration = BEAT_DURATION;
  private stepDuration = STEP_DURATION;
  private nextStepIndex = 0;
  private trackStartCtxTime = 0;
  private stage: EnergyStage = 'warmup';
  private riserTriggered = false;
  private active = false;
  private timerId: number | null = null;

  // Dedicated IDLE ambient BGM scheduler state.
  private idleActive = false;
  private idleTheme: ThemeId = 'overdrive';
  private idleStartCtxTime = 0;
  private idleNextStep = 0;
  private idleTimerId: number | null = null;

  constructor(audio: AudioEngine) {
    this.audio = audio;
  }

  // =========================================================================
  // GAMEPLAY SEQUENCER (128 BPM locked to AudioContext.currentTime)
  // =========================================================================

  public start(trackStartCtxTime: number, theme: ThemeId = 'overdrive'): void {
    this.stop();
    this.theme = theme;
    const activeBpm = theme === 'overclock' ? OVERCLOCK_BPM : BPM;
    this.beatDuration = 60 / activeBpm;
    this.stepDuration = this.beatDuration / STEPS_PER_BEAT;
    this.trackStartCtxTime = trackStartCtxTime;
    this.nextStepIndex = 0;
    this.stage = 'warmup';
    this.riserTriggered = false;
    this.active = true;
    this.audio.setEnergyStage('warmup', trackStartCtxTime);
    this.update();
    this.timerId = window.setInterval(() => {
      this.update();
    }, 25);
  }

  /** Pause lookahead scheduling without resetting song position (pairs with AudioContext.suspend). */
  public pause(): void {
    this.active = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  /** Resume lookahead scheduling from the exact paused step (pairs with AudioContext.resume). */
  public resume(): void {
    if (this.active) return;
    this.active = true;
    this.update();
    this.timerId = window.setInterval(() => {
      this.update();
    }, 25);
  }

  public stop(): void {
    this.active = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.nextStepIndex = 0;
    this.trackStartCtxTime = 0;
    this.stage = 'warmup';
    this.riserTriggered = false;
  }

  /** Called from requestAnimationFrame and a 25 ms timer; audio events are scheduled against AudioContext time. */
  public update(): void {
    if (!this.active) return;
    const ctx = this.audio.getContext();
    if (!ctx || ctx.state !== 'running') return;

    const lookAhead = 0.2;
    while (this.trackStartCtxTime + this.nextStepIndex * this.stepDuration < ctx.currentTime + lookAhead) {
      const step = this.nextStepIndex;
      const trackTime = step * this.stepDuration;
      if (trackTime >= TRACK_DURATION) {
        const finaleWhen = this.trackStartCtxTime + TRACK_DURATION;
        if (finaleWhen >= ctx.currentTime - 0.1) {
          this.audio.playFinishStinger(finaleWhen, this.theme);
        }
        this.stop();
        break;
      }

      const when = this.trackStartCtxTime + trackTime;
      if (when < ctx.currentTime - 0.05) {
        this.nextStepIndex++;
        continue;
      }

      const nextStage: EnergyStage = trackTime >= 45 ? 'clutch' : trackTime >= 18 ? 'mid' : 'warmup';
      if (nextStage !== this.stage) {
        this.stage = nextStage;
        this.audio.setEnergyStage(nextStage, when);
      }

      if (this.theme === 'winter') {
        this.scheduleWinterStep(step, when, nextStage);
      } else if (this.theme === 'overclock') {
        this.scheduleOverclockStep(step, when, nextStage);
      } else {
        this.scheduleOverdriveStep(step, when, nextStage);
      }

      this.nextStepIndex++;
    }
  }

  // =========================================================================
  // DUAL-EDITION IDLE AMBIENT BGM SEQUENCER
  // =========================================================================

  public startIdle(theme: ThemeId, fadeSec = 0.4): void {
    const ctx = this.audio.getContext();
    if (!ctx || ctx.state !== 'running') return;

    this.idleTheme = theme;
    if (!this.idleActive) {
      this.idleActive = true;
      this.idleStartCtxTime = ctx.currentTime + 0.03;
      this.idleNextStep = 0;
      this.audio.setIdleMix(theme, fadeSec);
      this.updateIdle();
      this.idleTimerId = window.setInterval(() => {
        this.updateIdle();
      }, 60);
    } else {
      this.switchIdleTheme(theme, fadeSec);
    }
  }

  public switchIdleTheme(theme: ThemeId, fadeSec = 0.35): void {
    const ctx = this.audio.getContext();
    this.idleTheme = theme;
    if (!ctx || ctx.state !== 'running') return;

    if (!this.idleActive) {
      this.startIdle(theme, fadeSec);
      return;
    }

    // Immediate smooth 350ms crossfade + fresh bar downbeat on the incoming theme's bus.
    this.audio.setIdleMix(theme, fadeSec);
    const now = ctx.currentTime + 0.02;
    this.idleStartCtxTime = now;
    this.idleNextStep = 0;
    this.updateIdle();
  }

  public stopIdle(fadeSec = 0.15): void {
    this.idleActive = false;
    if (this.idleTimerId !== null) {
      window.clearInterval(this.idleTimerId);
      this.idleTimerId = null;
    }
    this.audio.setIdleMix(null, fadeSec);
  }

  public isIdleRunning(): boolean {
    return this.idleActive;
  }

  private updateIdle(): void {
    if (!this.idleActive) return;
    const ctx = this.audio.getContext();
    if (!ctx || ctx.state !== 'running') return;

    const lookAhead = 0.28;
    while (this.idleStartCtxTime + this.idleNextStep * IDLE_STEP_DURATION < ctx.currentTime + lookAhead) {
      const step = this.idleNextStep;
      const when = this.idleStartCtxTime + step * IDLE_STEP_DURATION;
      if (when < ctx.currentTime - 0.05) {
        this.idleNextStep++;
        continue;
      }

      if (this.idleTheme === 'winter') {
        this.scheduleIdleWinterStep(step, when);
      } else if (this.idleTheme === 'overclock') {
        this.scheduleIdleOverclockStep(step, when);
      } else {
        this.scheduleIdleOverdriveStep(step, when);
      }

      this.idleNextStep++;
    }
  }

  private scheduleIdleOverdriveStep(step: number, when: number): void {
    const stepInBar = step % 8;
    const bar = Math.floor(step / 8);
    const chordIndex = bar % OVERDRIVE_CHORDS.length;
    const chord = OVERDRIVE_CHORDS[chordIndex];
    const barDur = IDLE_BEAT_DURATION * 4;

    // Lush Esports lobby synthwave pad on every bar downbeat.
    if (stepInBar === 0) {
      this.audio.playIdleOverdrivePad(when, chord, barDur * 1.04);
    }

    // Slow, warm pulsing sub-bass on beats 1 and 3.
    if (stepInBar === 0 || stepInBar === 4) {
      const rootMidi = OVERDRIVE_BASS_ROOTS[chordIndex] - 12; // deep sub octave
      this.audio.playIdleOverdriveSub(when, rootMidi + (stepInBar === 4 ? 7 : 0), IDLE_BEAT_DURATION * 1.8);
    }

    // Heavily low-passed soft lobby arp on gentle 8th pattern.
    const arpNote = chord[ARP_PATTERN[stepInBar % ARP_PATTERN.length]];
    const octaveLift = stepInBar === 2 || stepInBar === 6 ? 12 : 0;
    this.audio.playIdleOverdriveArp(
      when,
      arpNote + octaveLift,
      IDLE_STEP_DURATION * 1.35,
      stepInBar % 2 === 0 ? 0.055 : 0.036,
    );
  }

  private scheduleIdleWinterStep(step: number, when: number): void {
    const stepInBar = step % 8;
    const bar = Math.floor(step / 8);
    const chordIndex = bar % WINTER_CHORDS.length;
    const chord = WINTER_CHORDS[chordIndex];
    const barDur = IDLE_BEAT_DURATION * 4;

    // Subtle frosted winter air pad on every bar downbeat.
    if (stepInBar === 0) {
      this.audio.playIdleWinterPad(when, [chord[0] - 12, chord[0], chord[1], chord[2]], barDur * 1.06);
    }

    // Cozy music-box / warm EP Carol of the Bells progression.
    const chimeMidi = IDLE_WINTER_CHIMES[chordIndex][stepInBar];
    if (chimeMidi !== undefined) {
      const dur = stepInBar === 2 || stepInBar === 3 ? IDLE_STEP_DURATION * 1.45 : IDLE_BEAT_DURATION * 1.35;
      const vol = stepInBar === 0 ? 0.088 : 0.068;
      this.audio.playIdleWinterChime(when, chimeMidi, dur, vol);
    }

    // Gentle low-octave music-box resonance on beat 3.5 for cozy depth.
    if (stepInBar === 7) {
      this.audio.playIdleWinterChime(when, chord[0], IDLE_BEAT_DURATION * 1.1, 0.042);
    }
  }

  private scheduleIdleOverclockStep(step: number, when: number): void {
    const stepInBar = step % 8;
    const bar = Math.floor(step / 8);
    const chordIndex = bar % OVERCLOCK_CHORDS.length;
    const chord = OVERCLOCK_CHORDS[chordIndex];
    const barDur = IDLE_BEAT_DURATION * 4;

    if (stepInBar === 0) {
      this.audio.playIdleOverclockPad(when, chord, barDur * 1.03);
    }

    if (stepInBar === 0 || stepInBar === 5) {
      const rootMidi = OVERCLOCK_BASS_ROOTS[chordIndex] - 12;
      this.audio.playIdleOverclockSub(when, rootMidi + (stepInBar === 5 ? 7 : 0), IDLE_BEAT_DURATION * 1.5);
    }

    const arpNote = chord[ARP_PATTERN[(stepInBar + bar) % ARP_PATTERN.length]];
    const lift = stepInBar === 3 || stepInBar === 6 ? 12 : 0;
    this.audio.playIdleOverclockArp(
      when,
      arpNote + lift,
      IDLE_STEP_DURATION * 1.25,
      stepInBar % 2 === 0 ? 0.048 : 0.032,
    );
  }

  // =========================================================================
  // OVERDRIVE GAMEPLAY ARRANGEMENT
  // =========================================================================

  private scheduleOverdriveStep(step: number, when: number, nextStage: EnergyStage): void {
    const isClutch = nextStage === 'clutch';
    const beat = Math.floor(step / STEPS_PER_BEAT);
    const beatInBar = beat % 4;
    const bar = Math.floor(beat / 4);
    const chordIndex = bar % OVERDRIVE_CHORDS.length;
    const chord = OVERDRIVE_CHORDS[chordIndex];
    const bassPattern = OVERDRIVE_BASS_PATTERNS[chordIndex];
    const stepInBar = step % 16;
    const eighth = Math.floor(stepInBar / 2);

    // Pre-Clutch riser sweep (beats 92..95.9).
    if (!this.riserTriggered && step === RISER_START_STEP) {
      this.riserTriggered = true;
      this.audio.playRiser(when, BEAT_DURATION * 4);
    }

    // Kick drum locked to every quarter note (skip beat 95 for pre-drop breath).
    if (step % STEPS_PER_BEAT === 0 && step !== PRE_DROP_KICK_SKIP_STEP) {
      this.audio.playKick(when, isClutch);
    }

    // Mid-game syncopated 2-note phrase cues.
    const isMidSyncoPhrase =
      nextStage === 'mid' &&
      step < RISER_START_STEP &&
      bar >= 11 &&
      bar % 4 === 1 &&
      (stepInBar === 6 || stepInBar === 8);
    const isMidTurnaroundDouble =
      nextStage === 'mid' &&
      step < RISER_START_STEP &&
      ((bar % 4 === 3 && (stepInBar === 8 || stepInBar === 10)) ||
        (bar === 22 && (stepInBar === 8 || stepInBar === 10)));

    if (RISER_CLAP_STEPS.has(step)) {
      const intensity = 0.18 + ((step - RISER_START_STEP) / 14) * 0.14;
      this.audio.playClap(when, intensity);
    } else if (isMidTurnaroundDouble || isMidSyncoPhrase) {
      this.audio.playClap(when, 0.27);
    } else if (nextStage !== 'warmup' && step % STEPS_PER_BEAT === 0 && (beatInBar === 1 || beatInBar === 3)) {
      this.audio.playClap(when, isClutch ? 0.3 : 0.25);
    }

    // Hi-hat groove (tamed in Clutch so it adds forward motion without treble sting).
    if (nextStage === 'warmup' || nextStage === 'mid') {
      if (step % STEPS_PER_BEAT === 2) this.audio.playHat(when, true, false);
    } else if (step >= FINALE_START_STEP) {
      this.audio.playHat(when, step % STEPS_PER_BEAT === 2, true);
    } else if (step % 2 === 0) {
      this.audio.playHat(when, step % STEPS_PER_BEAT === 2, true);
    }

    // Driving synthwave bass + warm filtered arp (kept in warm mid register during Clutch).
    if (nextStage === 'warmup') {
      if (step % STEPS_PER_BEAT === 0) {
        this.audio.playBass(when, OVERDRIVE_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.34, false);
        this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.22, 0.04);
      }
    } else if (nextStage === 'mid') {
      if (step % STEPS_PER_BEAT === 0) {
        this.audio.playBass(when, OVERDRIVE_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.26, false);
        this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.19, 0.048);
      } else if (step % STEPS_PER_BEAT === 2) {
        this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.12, 0.024);
      }
    } else if (step % 2 === 0) {
      this.audio.playBass(when, OVERDRIVE_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.2, true);
      this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.13, 0.036);
    }

    // Mid-game melodic accents aligned with syncopated phrases & strong quarters.
    if (isMidTurnaroundDouble || isMidSyncoPhrase) {
      this.audio.playLead(when, chord[stepInBar === 6 ? 1 : 2] + 12, 0.14, false, 0.072);
    } else if (nextStage === 'mid' && bar % 2 === 1 && (stepInBar === 0 || stepInBar === 8)) {
      const counterNote = chord[stepInBar === 0 ? 0 : 2] + 12;
      this.audio.playLead(when, counterNote, 0.24, false, 0.055);
    }

    // Clutch Lead mirrors exact gallop / finale rhythm in warm mid-high register (no shrill highs).
    if (isClutch) {
      if (step >= FINALE_START_STEP && step % 2 === 0) {
        const leadNote = chord[(eighth + bar) % chord.length] + 7;
        this.audio.playLead(when, leadNote, 0.14, true, 0.074);
      } else if (step < FINALE_START_STEP && CLUTCH_GALLOP_STEPS.has(stepInBar)) {
        const leadNote = chord[(beat + bar) % chord.length] + 7;
        this.audio.playLead(when, leadNote, 0.16, true, 0.078);
      }
    }

    // Wider synthwave chord pad drives Clutch intensity alongside the bass.
    if (stepInBar === 0) {
      this.audio.playChord(when, isClutch ? chord : chord.slice(0, 3), 1.75, isClutch);
    }
  }

  // =========================================================================
  // WINTER CLUTCH (CAROL OF THE BELLS) GAMEPLAY ARRANGEMENT
  // =========================================================================

  private scheduleWinterStep(step: number, when: number, nextStage: EnergyStage): void {
    const isClutch = nextStage === 'clutch';
    const beat = Math.floor(step / STEPS_PER_BEAT);
    const beatInBar = beat % 4;
    const bar = Math.floor(beat / 4);
    const chordIndex = bar % WINTER_CHORDS.length;
    const chord = WINTER_CHORDS[chordIndex];
    const bassPattern = WINTER_BASS_PATTERNS[chordIndex];
    const stepInBar = step % 16;
    const eighth = Math.floor(stepInBar / 2);

    // Pre-Clutch riser sweep + warm rising bell scale (bar 23).
    if (!this.riserTriggered && step === RISER_START_STEP) {
      this.riserTriggered = true;
      this.audio.playRiser(when, BEAT_DURATION * 4);
    }
    if (step >= RISER_START_STEP && step < 96 * STEPS_PER_BEAT && step % 2 === 0) {
      const riserNotes = [64, 65, 67, 68, 69, 71, 72, 74];
      const idx = Math.min(riserNotes.length - 1, Math.floor((step - RISER_START_STEP) / 2));
      this.audio.playBell(when, riserNotes[idx], 0.22, 0.072, true);
    }

    // Punchy low-mid four-on-the-floor kick (skip beat 95 for pre-drop breath).
    if (step % STEPS_PER_BEAT === 0 && step !== PRE_DROP_KICK_SKIP_STEP) {
      this.audio.playKick(when, isClutch);
    }

    // Snare/clap + subtle tucked sleigh-bell accents.
    const isMidSyncoPhrase =
      nextStage === 'mid' &&
      step < RISER_START_STEP &&
      bar >= 11 &&
      bar % 4 === 1 &&
      (stepInBar === 6 || stepInBar === 8);
    const isMidTurnaroundDouble =
      nextStage === 'mid' &&
      step < RISER_START_STEP &&
      ((bar % 4 === 3 && (stepInBar === 8 || stepInBar === 10)) ||
        (bar === 22 && (stepInBar === 8 || stepInBar === 10)));

    if (RISER_CLAP_STEPS.has(step)) {
      const intensity = 0.17 + ((step - RISER_START_STEP) / 14) * 0.13;
      this.audio.playClap(when, intensity);
      this.audio.playSleighBell(when, true, 0.065);
    } else if (isMidSyncoPhrase || isMidTurnaroundDouble) {
      this.audio.playClap(when, 0.25);
      this.audio.playSleighBell(when, true, 0.065);
    } else if (nextStage !== 'warmup' && step % STEPS_PER_BEAT === 0 && (beatInBar === 1 || beatInBar === 3)) {
      this.audio.playClap(when, isClutch ? 0.31 : 0.24);
    }

    // Sleigh-bell shimmer kept tucked low in the mix so it glimmers without piercing.
    if (nextStage === 'warmup') {
      if (step % STEPS_PER_BEAT === 2) {
        this.audio.playSleighBell(when, false, 0.055);
      }
    } else if (nextStage === 'mid') {
      if (step % STEPS_PER_BEAT === 2) {
        this.audio.playSleighBell(when, true, 0.062);
        this.audio.playHat(when, false, false);
      } else if (step % STEPS_PER_BEAT === 0 && (beatInBar === 1 || beatInBar === 3)) {
        this.audio.playSleighBell(when, true, 0.055);
      }
    } else {
      // Winter Clutch: tight low-profile hats + festive sleigh-bell shimmer tucked gently under the groove.
      if (step % 2 === 0) {
        this.audio.playHat(when, step % STEPS_PER_BEAT === 2, true);
      }
      if (step % STEPS_PER_BEAT === 2) {
        this.audio.playSleighBell(when, true, 0.052);
      }
    }

    // Deep sub-driven minor bassline (Am -> G -> F -> E) carries Clutch hype.
    if (nextStage === 'warmup') {
      if (step % STEPS_PER_BEAT === 0) {
        this.audio.playBass(when, WINTER_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.36, false);
      }
    } else if (nextStage === 'mid') {
      if (step % STEPS_PER_BEAT === 0) {
        this.audio.playBass(when, WINTER_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.26, false);
      } else if (step % STEPS_PER_BEAT === 2) {
        this.audio.playBass(when, WINTER_BASS_ROOTS[chordIndex] + 12, 0.14, false);
      }
    } else if (step % 2 === 0) {
      this.audio.playBass(when, WINTER_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.21, true);
    }

    // Signature 4-note Carol of the Bells ostinato (C5 - B4 - C5 - A4) anchored in every bar.
    const ostinato = CAROL_OSTINATO_STEPS[stepInBar];
    if (ostinato && step < RISER_START_STEP) {
      const vol = nextStage === 'warmup' ? 0.082 : 0.088;
      this.audio.playBell(when, ostinato.midi, ostinato.dur, vol, ostinato.accent && nextStage !== 'warmup');
    } else if (stepInBar === 12 && step < RISER_START_STEP) {
      const tailNote = bar % 2 === 0 ? 64 : 69;
      this.audio.playBell(when, tailNote, 0.26, 0.048, false);
    }

    // Mid-game warm counter-melody + syncopated accent bells.
    if (nextStage === 'mid' && step < RISER_START_STEP) {
      const counterNote = CAROL_MID_COUNTER[chordIndex][stepInBar];
      if (counterNote !== undefined && bar >= 10) {
        this.audio.playLead(when, counterNote - 12, stepInBar === 4 || stepInBar === 6 ? 0.18 : 0.3, false, 0.062);
      }
      if (isMidSyncoPhrase || isMidTurnaroundDouble) {
        this.audio.playBell(when, 72 + (stepInBar === 8 ? 2 : 0), 0.18, 0.068, true);
      }
    }

    // Winter Clutch x3 (45–60s): warm mid-high bell/triangle+filtered-saw motif (NO shrill high-octave square!).
    if (isClutch) {
      // Warm mid-register 8th-note bell motion with stereo delay depth.
      if (step % 2 === 0) {
        const bellPool = WINTER_CLUTCH_BELL_ARP[chordIndex];
        const bellNote = bellPool[eighth % bellPool.length];
        this.audio.playBell(when, bellNote, 0.16, stepInBar % 4 === 0 ? 0.064 : 0.044, true);
      }

      // Warm bell+filtered-saw Carol of the Bells motif locked to the Clutch gallop & finale sprint.
      if (step >= FINALE_START_STEP && step % 2 === 0) {
        const finaleRun = [72, 71, 72, 69, 71, 69, 68, 72];
        const leadNote = finaleRun[(eighth + bar * 2) % finaleRun.length];
        this.audio.playBell(when, leadNote, 0.18, 0.078, true);
      } else if (step < FINALE_START_STEP && CLUTCH_GALLOP_STEPS.has(stepInBar)) {
        const clutchLead = CAROL_CLUTCH_LEAD[chordIndex][stepInBar];
        if (clutchLead !== undefined) {
          this.audio.playBell(when, clutchLead, 0.2, 0.082, true);
        }
      }
    }

    // Warm wide frosted chord pad on every bar downbeat.
    if (stepInBar === 0) {
      this.audio.playChord(when, isClutch ? chord : chord.slice(0, 3), 1.75, isClutch);
    }
  }

  // =========================================================================
  // OVERCLOCK (148 BPM LIQUID-CYBER DNB / BREAKBEAT) GAMEPLAY ARRANGEMENT
  // =========================================================================

  private scheduleOverclockStep(step: number, when: number, _nextStage: EnergyStage): void {
    const stepDur = this.stepDuration;
    const trackTime = step * stepDur;
    const remainingToEnd = Math.max(0.05, TRACK_DURATION - trackTime);
    const isClutch = step >= OVERCLOCK_CLUTCH_STEP;
    const isBuild = step >= OVERCLOCK_BUILD_START_STEP && step < OVERCLOCK_CLUTCH_STEP;
    const isEscalation = step >= OVERCLOCK_ESCALATION_STEP && step < OVERCLOCK_BUILD_START_STEP;

    // Align Clutch drop cleanly to bar downbeat (step 444 = exact 45.000s -> stepInBar = 0).
    const localStep = isClutch ? step - OVERCLOCK_CLUTCH_STEP : step;
    const stepInBar = localStep % 16;
    const bar = Math.floor(localStep / 16);
    const chordIndex = bar % OVERCLOCK_CHORDS.length;
    const phraseIndex = Math.floor(bar / 4);
    const useCycleB = (isEscalation || isClutch) && phraseIndex % 2 === 1;
    const prevBar = Math.max(0, bar - 1);
    const prevChordIndex = prevBar % OVERCLOCK_CHORDS.length;
    const prevUseCycleB = (isEscalation || isClutch) && Math.floor(prevBar / 4) % 2 === 1;

    const activeChords = useCycleB ? OVERCLOCK_CHORDS_B : OVERCLOCK_CHORDS;
    const activeSubBars = useCycleB ? OVERCLOCK_SUB_BARS_B : OVERCLOCK_SUB_BARS;
    const prevSubBars = prevUseCycleB ? OVERCLOCK_SUB_BARS_B : OVERCLOCK_SUB_BARS;
    const activeReeseBars = useCycleB ? OVERCLOCK_REESE_BARS_B : OVERCLOCK_REESE_BARS;
    const prevReeseBars = prevUseCycleB ? OVERCLOCK_REESE_BARS_B : OVERCLOCK_REESE_BARS;

    const chord = activeChords[chordIndex];
    const subBar = activeSubBars[chordIndex];
    const prevSubBar = prevSubBars[prevChordIndex];
    const reeseBar = activeReeseBars[chordIndex];
    const prevReeseBar = prevReeseBars[prevChordIndex];
    const barDur = this.beatDuration * 4;

    // --- Clean 1-Bar Build-Up (43.38s – 45.00s, 16 steps leading directly into 45.0s drop) ---
    if (isBuild) {
      const buildOffset = step - OVERCLOCK_BUILD_START_STEP; // 0..15
      const buildFrac = buildOffset / 15;

      if (!this.riserTriggered) {
        this.riserTriggered = true;
        this.audio.playOverclockBuildSweep(when, 16 * stepDur, 1.0);
        this.audio.setOverclockFilterProfile(1380, 1460, when, 0.55);
        this.audio.playOverclockPad(when, OVERCLOCK_CHORDS[0], 16 * stepDur, 1.12);
      }

      // Kick anchors beat 1 of the build bar, then pulls out completely so the 45.0s sub drop hits hard.
      if (buildOffset === 0) {
        this.audio.playOverclockKick(when, 0.94, false);
      }

      // Classic 1-bar accelerating DnB snare roll: quarters -> 8ths -> tightening 16th roll into 45.0s.
      const isBuildSnare =
        buildOffset === 0 ||
        buildOffset === 4 ||
        buildOffset === 6 ||
        buildOffset === 8 ||
        buildOffset === 10 ||
        buildOffset >= 11;
      if (isBuildSnare) {
        const vel = 0.58 + buildFrac * 0.44;
        const pitchMul = 0.94 + buildFrac * 0.3;
        this.audio.playOverclockSnare(when, vel, false, pitchMul);
      }
      return;
    }

    // --- Real Impact Crash + Deep Sub-Bass Drop right at 45.000s (step 444) ---
    if (step === OVERCLOCK_CLUTCH_STEP) {
      this.audio.playOverclockImpactCrash(when);
      this.audio.setOverclockFilterProfile(1240, 1180, when, 0.08);
    } else if (step === 0) {
      // Phase 1 (Ignition) warm deep initial filter curve
      this.audio.setOverclockFilterProfile(370, 780, when, 0.02);
    } else if (isEscalation && stepInBar === 0) {
      // Phase 2 (Escalation): gradually open Reese bass & pad filters across 20s–43.4s
      const escFrac = Math.min(
        1,
        (step - OVERCLOCK_ESCALATION_STEP) / (OVERCLOCK_BUILD_START_STEP - OVERCLOCK_ESCALATION_STEP),
      );
      const reeseCutoff = 480 + escFrac * 720; // 480 Hz -> 1200 Hz
      const padCutoff = 840 + escFrac * 380;   // 840 Hz -> 1220 Hz
      this.audio.setOverclockFilterProfile(reeseCutoff, padCutoff, when, 0.18);
    }

    // 4-bar snare turnarounds and richer 8-bar percussion fills across Escalation & Clutch.
    const isFillBar = (isEscalation || isClutch) && bar % 4 === 3;
    const isMajorFillBar = isEscalation && bar % 8 === 7;
    const isLateEscalation = isEscalation && bar >= 20;

    // Subtle 4-step mini riser breath on every 8th-bar turnaround in Escalation
    if (isMajorFillBar && stepInBar === 12) {
      this.audio.playOverclockBuildSweep(when, 4 * stepDur, 0.42);
    }

    // --- 1) True 2-Step / Syncopated DnB Kick ---
    const isMainKick = stepInBar === 0 || stepInBar === 10;
    const isClutchPickupKick = isClutch && bar % 2 === 1 && stepInBar === 6;
    const isFillKick = isFillBar && !isMajorFillBar && stepInBar === 14;
    if (isMainKick && remainingToEnd > 0.12) {
      this.audio.playOverclockKick(when, stepInBar === 0 ? 1.0 : 0.9, isClutch);
    } else if (isClutchPickupKick && remainingToEnd > 0.15) {
      this.audio.playOverclockKick(when, 0.72, true);
    } else if (isFillKick && remainingToEnd > 0.15) {
      this.audio.playOverclockKick(when, 0.68, isClutch);
    }

    // --- 2) Crisp Layered Breakbeat Snares (Beats 2 & 4) + Rolling Ghost Snares + 4/8-Bar Fills ---
    if (isMajorFillBar && stepInBar >= 10) {
      // Richer 8-bar percussion/snare turnaround fill (tom-rim cadence + tight snare push)
      if (stepInBar === 10) {
        this.audio.playOverclockPercAccent(when, 290, 0.82);
      } else if (stepInBar === 11) {
        this.audio.playOverclockPercAccent(when, 235, 0.78);
      } else if (stepInBar === 12) {
        this.audio.playOverclockSnare(when, 0.95, false, 1.0);
      } else if (stepInBar === 13) {
        this.audio.playOverclockPercAccent(when, 195, 0.85);
      } else if (stepInBar === 14) {
        this.audio.playOverclockSnare(when, 0.82, true, 1.06);
      } else if (stepInBar === 15) {
        this.audio.playOverclockSnare(when, 0.96, false, 1.1);
      }
    } else if (isFillBar && stepInBar >= 11) {
      // Crisp 4-bar breakbeat turnaround fill
      if (stepInBar === 11) {
        this.audio.playOverclockSnare(when, 0.72, true, 1.02);
      } else if (stepInBar === 12) {
        this.audio.playOverclockSnare(when, isClutch ? 1.0 : 0.92, false, 1.0);
      } else if (stepInBar === 13) {
        this.audio.playOverclockPercAccent(when, 245, 0.76);
      } else if (stepInBar === 15 && remainingToEnd > 0.12) {
        this.audio.playOverclockSnare(when, 0.9, false, 1.08);
      }
    } else if (stepInBar === 4 || stepInBar === 12) {
      const snareVel = isClutch ? 1.02 : isEscalation ? 0.94 : 0.84;
      this.audio.playOverclockSnare(when, snareVel, false, 1.0);
    } else if (stepInBar === 7 || stepInBar === 9) {
      // Authentic low-velocity DnB ghost snares create rolling breakbeat shuffle
      const ghostVel = isClutch ? 0.95 : isEscalation ? 0.82 : 0.66;
      this.audio.playOverclockSnare(when, ghostVel, true, stepInBar === 9 ? 1.05 : 0.98);
    } else if ((isEscalation || isClutch) && bar % 2 === 1 && stepInBar === 15 && remainingToEnd > 0.12) {
      this.audio.playOverclockSnare(when, isClutch ? 0.86 : 0.7, true, 1.06);
    }

    // --- 3) 16th-Note Filtered Hi-Hat Groove with Velocity Accents + Escalation Top-Hats ---
    const hatVel = OVERCLOCK_HAT_VELOCITIES[stepInBar];
    const hatScale = isClutch ? 0.92 : isLateEscalation ? 0.9 : isEscalation ? 0.84 : 0.74;
    const isOpenHat = (isEscalation || isClutch) && stepInBar === 14 && !isFillBar;
    this.audio.playOverclockHat(when, hatVel * hatScale, isOpenHat, false);

    // Crisp percussive top-hats layer enters in Escalation (20s–43.4s) & drives Clutch (45s–60s).
    if ((isEscalation || isClutch) && (stepInBar === 2 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14)) {
      this.audio.playOverclockHat(when, isClutch ? 0.86 : isLateEscalation ? 0.8 : 0.7, false, true);
    }

    // --- 4) Deep Sub-Bass (< 90 Hz) + Smoothly Gliding Reese Mid-Bass (tapered cleanly into 60.0s) ---
    if (stepInBar === 0) {
      const prevSubNote = prevSubBar.tail ?? prevSubBar.glide;
      const prevReeseNote = prevReeseBar.tail ?? prevReeseBar.glide;
      const segDur = Math.min(stepDur * 9.8, remainingToEnd + 0.03);
      if (remainingToEnd > 0.18) {
        this.audio.playOverclockSub(when, bar === 0 ? subBar.main : prevSubNote, subBar.main, segDur, isClutch ? 1.02 : 0.94);
        this.audio.playOverclockReese(
          when,
          bar === 0 ? reeseBar.main : prevReeseNote,
          reeseBar.main,
          segDur,
          isClutch ? 1.02 : isEscalation ? 0.94 : 0.76,
        );
      }
    } else if (stepInBar === 10 && remainingToEnd > 0.2) {
      const segSteps = subBar.tail !== undefined ? 3.8 : 5.8;
      const segDur = Math.min(stepDur * segSteps, remainingToEnd + 0.03);
      this.audio.playOverclockSub(when, subBar.main, subBar.glide, segDur, isClutch ? 0.98 : 0.88);
      this.audio.playOverclockReese(
        when,
        reeseBar.main,
        reeseBar.glide,
        segDur,
        isClutch ? 0.98 : isEscalation ? 0.9 : 0.72,
      );
    } else if (stepInBar === 14 && subBar.tail !== undefined && reeseBar.tail !== undefined && remainingToEnd > 0.18) {
      const segDur = Math.min(stepDur * 1.9, remainingToEnd + 0.02);
      this.audio.playOverclockSub(when, subBar.glide, subBar.tail, segDur, isClutch ? 0.94 : 0.82);
      this.audio.playOverclockReese(when, reeseBar.glide, reeseBar.tail, segDur, isClutch ? 0.9 : 0.78);
    }

    // --- 5) Atmospheric Dark Stereo Pad Bed (Sidechain-Ducked on Kick & Snare) ---
    if (stepInBar === 0 && remainingToEnd > 0.25) {
      const padNotes = isClutch ? chord : chord.slice(0, 4);
      const padIntensity = isClutch ? 1.08 : isLateEscalation ? 1.0 : isEscalation ? 0.94 : 0.84;
      const padDur = Math.min(barDur * 1.04, remainingToEnd + 0.06);
      this.audio.playOverclockPad(when, padNotes, padDur, padIntensity);
    }

    // --- 6) Phase-Specific Melodic Layers ---
    if (!isEscalation && !isClutch) {
      // Phase 1 (Ignition, 0s–19.46s): sparse atmospheric liquid motif on alternating bars
      if (bar >= 2 && bar % 2 === 0) {
        const motifMidi = OVERCLOCK_IGNITION_MOTIF[chordIndex][stepInBar];
        if (motifMidi !== undefined) {
          this.audio.playOverclockPluck(when, motifMidi, stepDur * 3.2, 0.056);
        }
      }
    } else if (isEscalation) {
      // Phase 2 (Escalation, 19.46s–43.38s): evolving Cycle A/B counter-arpeggio + melodic motif answers
      const counterPool = useCycleB ? OVERCLOCK_COUNTER_ARP_B : OVERCLOCK_COUNTER_ARP;
      const counterMidi = counterPool[chordIndex][stepInBar];
      if (counterMidi !== undefined) {
        this.audio.playOverclockPluck(
          when,
          counterMidi,
          stepDur * 2.1,
          isLateEscalation ? 0.056 : 0.05,
        );
      }
      if (bar % 2 === 1) {
        const motifPool = useCycleB ? OVERCLOCK_IGNITION_MOTIF_B : OVERCLOCK_IGNITION_MOTIF;
        const motifMidi = motifPool[chordIndex][stepInBar];
        if (motifMidi !== undefined) {
          this.audio.playOverclockPluck(when, motifMidi, stepDur * 2.8, 0.06);
        }
      }
      // Late Escalation momentum accent: subtle warm octave shimmer on the & of beat 4
      if (isLateEscalation && bar % 2 === 0 && stepInBar === 14) {
        this.audio.playOverclockPluck(when, chord[2] + 12, stepDur * 2.4, 0.044);
      }
    } else {
      // Phase 3 (Clutch x3 Drop, 45s–60s): warm, fuller band-limited poly-lead (no thin/buzzy counter-arp!)
      if (remainingToEnd >= 0.25) {
        const leadPool = useCycleB ? OVERCLOCK_CLUTCH_LEAD_B : OVERCLOCK_CLUTCH_LEAD;
        const leadEvent = leadPool[chordIndex][stepInBar];
        if (leadEvent) {
          const leadDur = Math.min(leadEvent.dur, remainingToEnd - 0.04);
          if (leadDur > 0.08) {
            this.audio.playOverclockLead(when, leadEvent.from, leadEvent.to, leadDur, 0.086);
          }
        }
      }
    }
  }
}
