import type { AudioEngine, EnergyStage } from './AudioEngine';
import type { ThemeId } from '../themes';

export const BPM = 128;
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

const RISER_START_STEP = 92 * STEPS_PER_BEAT; // 43.125s (bar 23 -> bar 24 drop)
const PRE_DROP_KICK_SKIP_STEP = 95 * STEPS_PER_BEAT;
const RISER_CLAP_STEPS = new Set([368, 372, 376, 378, 380, 382]);
const CLUTCH_GALLOP_STEPS = new Set([0, 2, 4, 8, 10, 12]);
const FINALE_START_STEP = 120 * STEPS_PER_BEAT;

export class BeatSequencer {
  private readonly audio: AudioEngine;
  private theme: ThemeId = 'overdrive';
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
  }

  /** Called from requestAnimationFrame and a 25 ms timer; audio events are scheduled against AudioContext time. */
  public update(): void {
    if (!this.active) return;
    const ctx = this.audio.getContext();
    if (!ctx || ctx.state !== 'running') return;

    const lookAhead = 0.2;
    while (this.trackStartCtxTime + this.nextStepIndex * STEP_DURATION < ctx.currentTime + lookAhead) {
      const step = this.nextStepIndex;
      const trackTime = step * STEP_DURATION;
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
}
