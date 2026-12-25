import type { AudioEngine, EnergyStage } from './AudioEngine';
import type { ThemeId } from '../themes';

export const BPM = 128;
export const BEAT_DURATION = 60 / BPM;
export const TRACK_DURATION = 60;
const STEPS_PER_BEAT = 4;
const STEP_DURATION = BEAT_DURATION / STEPS_PER_BEAT;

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
// Beat 1: C5 (quarter), Beat 2: B4 (eighth), Beat 2.5: C5 (eighth), Beat 3: A4 (quarter), Beat 4: subtle pickup/echo.
const CAROL_OSTINATO_STEPS: Record<number, { midi: number; dur: number; accent: boolean }> = {
  0: { midi: 72, dur: 0.44, accent: true },  // C5
  4: { midi: 71, dur: 0.22, accent: false }, // B4
  6: { midi: 72, dur: 0.22, accent: true },  // C5
  8: { midi: 69, dur: 0.44, accent: true },  // A4
};

// Mid-game soaring counter-melodies (bars cycling every 4 bars) echoing Shchedryk's upper voices.
const CAROL_MID_COUNTER: Array<Record<number, number>> = [
  { 0: 76, 4: 74, 6: 76, 8: 72, 12: 76 }, // E5 - D5 - E5 - C5 - E5
  { 0: 74, 4: 72, 6: 74, 8: 71, 12: 74 }, // D5 - C5 - D5 - B4 - D5
  { 0: 72, 4: 71, 6: 72, 8: 69, 12: 72 }, // C5 - B4 - C5 - A4 - C5
  { 0: 71, 4: 68, 6: 71, 8: 76, 12: 74 }, // B4 - G#4 - B4 - E5 - D5
];

// Winter Clutch Overdrive festive climax lead (high-register bell-synth cascade).
const CAROL_CLUTCH_LEAD: Array<Record<number, number>> = [
  { 0: 81, 2: 81, 4: 81, 8: 79, 10: 77, 12: 76 }, // A5-A5-A5 | G5-F5-E5
  { 0: 79, 2: 79, 4: 79, 8: 77, 10: 76, 12: 74 }, // G5-G5-G5 | F5-E5-D5
  { 0: 77, 2: 77, 4: 77, 8: 76, 10: 74, 12: 72 }, // F5-F5-F5 | E5-D5-C5
  { 0: 76, 2: 74, 4: 76, 8: 71, 10: 74, 12: 76 }, // E5-D5-E5 | B4-D5-E5
];

const WINTER_CLUTCH_16TH_BELLS = [
  [72, 76, 81, 76], // Am sparkle
  [71, 74, 79, 74], // G sparkle
  [69, 72, 77, 72], // F sparkle
  [68, 71, 76, 71], // E sparkle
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

  constructor(audio: AudioEngine) {
    this.audio = audio;
  }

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
    if (!ctx) return;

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

    // Mid-game syncopated 2-note phrase cues (bars 11, 15, 19 at steps 6 & 8; bars 13, 17, 21, 22 at steps 8 & 10).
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
      this.audio.playClap(when, isClutch ? 0.29 : 0.25);
    }

    // Hi-hat groove.
    if (nextStage === 'warmup' || nextStage === 'mid') {
      if (step % STEPS_PER_BEAT === 2) this.audio.playHat(when, true, false);
    } else if (step >= FINALE_START_STEP) {
      this.audio.playHat(when, step % STEPS_PER_BEAT === 2, true);
    } else if (step % 2 === 0) {
      this.audio.playHat(when, step % STEPS_PER_BEAT === 2, true);
    }

    // Bass & stereo-delayed arp.
    if (nextStage === 'warmup') {
      if (step % STEPS_PER_BEAT === 0) {
        this.audio.playBass(when, OVERDRIVE_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.34, false);
        this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.22, 0.04);
      }
    } else if (nextStage === 'mid') {
      if (step % STEPS_PER_BEAT === 0) {
        this.audio.playBass(when, OVERDRIVE_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.26, false);
        this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.19, 0.05);
      } else if (step % STEPS_PER_BEAT === 2) {
        this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.12, 0.025);
      }
    } else if (step % 2 === 0) {
      this.audio.playBass(when, OVERDRIVE_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.19, true);
      this.audio.playArp(when, chord[ARP_PATTERN[eighth]], 0.13, 0.045);
    }

    // Mid-game melodic accents aligned with syncopated phrases & strong quarters.
    if (isMidTurnaroundDouble || isMidSyncoPhrase) {
      this.audio.playLead(when, chord[stepInBar === 6 ? 1 : 2] + 12, 0.14, false, 0.08);
    } else if (nextStage === 'mid' && bar % 2 === 1 && (stepInBar === 0 || stepInBar === 8)) {
      const counterNote = chord[stepInBar === 0 ? 0 : 2] + 12;
      this.audio.playLead(when, counterNote, 0.24, false, 0.058);
    }

    // Clutch Lead mirrors the exact note rhythm (gallop bars 24..29, 8th sprint bars 30..31).
    if (isClutch) {
      if (step >= FINALE_START_STEP && step % 2 === 0) {
        const leadNote = chord[(eighth + bar) % chord.length] + 12;
        this.audio.playLead(when, leadNote, 0.14, true, 0.08);
      } else if (step < FINALE_START_STEP && CLUTCH_GALLOP_STEPS.has(stepInBar)) {
        const leadNote = chord[(beat + bar) % chord.length] + 12;
        this.audio.playLead(when, leadNote, 0.15, true, 0.084);
      }
    }

    if (stepInBar === 0) {
      this.audio.playChord(when, chord.slice(0, 3), 1.65, isClutch);
    }
  }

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

    // Pre-Clutch riser sweep + rising bell scale (bar 23).
    if (!this.riserTriggered && step === RISER_START_STEP) {
      this.riserTriggered = true;
      this.audio.playRiser(when, BEAT_DURATION * 4);
    }
    if (step >= RISER_START_STEP && step < 96 * STEPS_PER_BEAT && step % 2 === 0) {
      const riserNotes = [69, 71, 72, 74, 76, 77, 80, 81];
      const idx = Math.min(riserNotes.length - 1, Math.floor((step - RISER_START_STEP) / 2));
      this.audio.playBell(when, riserNotes[idx], 0.2, 0.075, true);
    }

    // Punchy four-on-the-floor kick (skip beat 95 for pre-drop breath).
    if (step % STEPS_PER_BEAT === 0 && step !== PRE_DROP_KICK_SKIP_STEP) {
      this.audio.playKick(when, isClutch);
    }

    // Snare/clap + sleigh-bell percussion accents.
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
      this.audio.playSleighBell(when, true, 0.12);
    } else if (isMidSyncoPhrase || isMidTurnaroundDouble) {
      this.audio.playClap(when, 0.25);
      this.audio.playSleighBell(when, true, 0.12);
    } else if (nextStage !== 'warmup' && step % STEPS_PER_BEAT === 0 && (beatInBar === 1 || beatInBar === 3)) {
      this.audio.playClap(when, isClutch ? 0.28 : 0.23);
    }

    // Sleigh-bell filtered noise accents + crisp hats escalating smoothly across acts.
    if (nextStage === 'warmup') {
      if (step % STEPS_PER_BEAT === 2) {
        this.audio.playSleighBell(when, false, 0.085);
      }
    } else if (nextStage === 'mid') {
      if (step % STEPS_PER_BEAT === 2) {
        this.audio.playSleighBell(when, true, 0.105);
        this.audio.playHat(when, false, false);
      } else if (step % STEPS_PER_BEAT === 0 && (beatInBar === 1 || beatInBar === 3)) {
        this.audio.playSleighBell(when, true, 0.09);
      }
    } else {
      // Winter Clutch: driving 16th-note hats + festive sleigh-bell sparkle on every offbeat!
      this.audio.playHat(when, step % STEPS_PER_BEAT === 2, true);
      if (step % 2 === 0) {
        this.audio.playSleighBell(when, step % STEPS_PER_BEAT === 2, 0.11);
      }
    }

    // Warm minor bassline (Am -> G -> F -> E).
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
      this.audio.playBass(when, WINTER_BASS_ROOTS[chordIndex] + bassPattern[eighth], 0.19, true);
    }

    // Signature 4-note Carol of the Bells ostinato (C5 - B4 - C5 - A4) anchored in every bar.
    const ostinato = CAROL_OSTINATO_STEPS[stepInBar];
    if (ostinato && step < RISER_START_STEP) {
      const vol = nextStage === 'warmup' ? 0.085 : 0.095;
      this.audio.playBell(when, ostinato.midi, ostinato.dur, vol, ostinato.accent && nextStage !== 'warmup');
    } else if (stepInBar === 12 && step < RISER_START_STEP) {
      // Gentle bar-4 pulse (E5 in odd bars, A4 in even) keeps 4/4 momentum glued to the beatmap.
      const tailNote = bar % 2 === 0 ? 64 : 69;
      this.audio.playBell(when, tailNote, 0.26, 0.048, false);
    }

    // Mid-game soaring counter-melody + syncopated accent lead.
    if (nextStage === 'mid' && step < RISER_START_STEP) {
      const counterNote = CAROL_MID_COUNTER[chordIndex][stepInBar];
      if (counterNote !== undefined && bar >= 10) {
        this.audio.playLead(when, counterNote, stepInBar === 4 || stepInBar === 6 ? 0.18 : 0.3, false, 0.058);
      }
      if (isMidSyncoPhrase || isMidTurnaroundDouble) {
        this.audio.playBell(when, 76 + (stepInBar === 8 ? 5 : 0), 0.18, 0.075, true);
      }
    }

    // Winter Clutch Overdrive (45–60s): 16th-note crystalline bells + bright festive synth lead!
    if (isClutch) {
      // 16th-note sparkling bells driving the holiday overdrive texture.
      const bellPool = WINTER_CLUTCH_16TH_BELLS[chordIndex];
      const bellNote = bellPool[stepInBar % bellPool.length];
      this.audio.playBell(when, bellNote, 0.11, stepInBar % 4 === 0 ? 0.068 : 0.042, true);

      // Bright festive synth lead locking 1:1 with the Clutch gallop & finale sprint.
      if (step >= FINALE_START_STEP && step % 2 === 0) {
        const finaleRun = [81, 79, 77, 76, 74, 72, 71, 76];
        const leadNote = finaleRun[(eighth + bar * 2) % finaleRun.length];
        this.audio.playLead(when, leadNote, 0.15, true, 0.088);
      } else if (step < FINALE_START_STEP && CLUTCH_GALLOP_STEPS.has(stepInBar)) {
        const clutchLead = CAROL_CLUTCH_LEAD[chordIndex][stepInBar];
        if (clutchLead !== undefined) {
          this.audio.playLead(when, clutchLead, 0.16, true, 0.09);
        }
      }
    }

    // Warm frosted chord pad on every bar downbeat.
    if (stepInBar === 0) {
      this.audio.playChord(when, chord.slice(0, 3), 1.65, isClutch);
    }
  }
}
