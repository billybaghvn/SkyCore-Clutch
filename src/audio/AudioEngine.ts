import type { Judgment } from '../engine/type';
import type { ThemeId } from '../themes';

export type EnergyStage = 'warmup' | 'mid' | 'clutch';

const MASTER_VOLUME = 0.74;
const MUSIC_BUS_GAIN = 0.72;
// ~45% lower relative to music than Pass 2 so parries accentuate the beat without fatigue.
const SFX_BUS_GAIN = 0.48;
// IDLE ambient BGM sits gently at ~38% of gameplay BGM volume for fatigue-free booth presence.
const IDLE_BUS_TARGET_GAIN = 0.38;

const BEAT_SEC = 60 / 128;
const IDLE_BEAT_SEC = 60 / 88;
const OVERDRIVE_PHRASE_ROOTS = [57, 53, 60, 55]; // Am7, Fmaj7, Cmaj7, G7
const WINTER_PHRASE_ROOTS = [57, 55, 53, 52];    // Am, G, F, E (Carol of the Bells)

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface GameplayBusChain {
  root: GainNode;
  bassFilter: BiquadFilterNode;
  arpFilter: BiquadFilterNode;
  leadFilter: BiquadFilterNode;
  bellFilter: BiquadFilterNode;
  padFilter: BiquadFilterNode;
  delaySend: GainNode;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private gameplay: GameplayBusChain | null = null;

  // Dual-edition IDLE BGM buses for seamless 350ms theme crossfades.
  private idleOverdriveGain: GainNode | null = null;
  private idleOverdriveArpFilter: BiquadFilterNode | null = null;
  private idleOverdriveDelaySend: GainNode | null = null;
  private idleWinterGain: GainNode | null = null;
  private idleWinterDelaySend: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private startTime = 0;
  private muted = false;

  public init(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new Error('Web Audio is not supported in this browser.');

      this.ctx = new AudioCtx();

      // Safety brickwall limiter on final output prevents any summed peak from clipping.
      const masterLimiter = this.ctx.createDynamicsCompressor();
      masterLimiter.threshold.value = -2;
      masterLimiter.knee.value = 4;
      masterLimiter.ratio.value = 12;
      masterLimiter.attack.value = 0.002;
      masterLimiter.release.value = 0.08;

      const masterGain = this.ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : MASTER_VOLUME;
      masterGain.connect(masterLimiter);
      masterLimiter.connect(this.ctx.destination);
      this.masterGain = masterGain;

      // Warm Master Music Chain:
      // musicGain -> highshelf (-5 dB @ 3200 Hz) -> glue compressor (-12 dB, 4:1, 5ms/150ms) -> masterGain
      const musicCompressor = this.ctx.createDynamicsCompressor();
      musicCompressor.threshold.value = -12;
      musicCompressor.knee.value = 10;
      musicCompressor.ratio.value = 4;
      musicCompressor.attack.value = 0.005;
      musicCompressor.release.value = 0.15;
      musicCompressor.connect(masterGain);

      const musicHighShelf = this.ctx.createBiquadFilter();
      musicHighShelf.type = 'highshelf';
      musicHighShelf.frequency.value = 3200;
      musicHighShelf.gain.value = -5.0;
      musicHighShelf.connect(musicCompressor);

      const musicGain = this.ctx.createGain();
      musicGain.gain.value = MUSIC_BUS_GAIN;
      musicGain.connect(musicHighShelf);
      this.musicGain = musicGain;

      // Build gameplay instrument chain (can be cleanly rebuilt on restart/menu to avoid ghost notes).
      this.gameplay = this.createGameplayChain(this.ctx, musicGain);

      // Build dedicated dual-edition IDLE BGM buses feeding into musicGain.
      this.setupIdleBuses(this.ctx, musicGain);

      // Dedicated SFX bus with gentle softening lowpass so parries stay crisp without fatigue.
      const sfxSoftener = this.ctx.createBiquadFilter();
      sfxSoftener.type = 'lowpass';
      sfxSoftener.frequency.value = 4800;
      sfxSoftener.Q.value = 0.5;
      sfxSoftener.connect(masterGain);

      const sfxGain = this.ctx.createGain();
      sfxGain.gain.value = SFX_BUS_GAIN;
      sfxGain.connect(sfxSoftener);
      this.sfxGain = sfxGain;

      const noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const noiseData = noise.getChannelData(0);
      for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
      this.noiseBuffer = noise;
    }

    return this.ctx;
  }

  private createGameplayChain(ctx: AudioContext, destination: AudioNode): GameplayBusChain {
    const root = ctx.createGain();
    root.gain.value = 1.0;
    root.connect(destination);

    // Subtle damped stereo ping-pong delay for arp, winter bells, and pads.
    const delaySend = ctx.createGain();
    delaySend.gain.value = 0.22;

    const delayL = ctx.createDelay(1.0);
    delayL.delayTime.value = BEAT_SEC * 0.75; // dotted-eighth at 128 BPM
    const delayR = ctx.createDelay(1.0);
    delayR.delayTime.value = BEAT_SEC * 1.0;  // quarter at 128 BPM

    const dampL = ctx.createBiquadFilter();
    dampL.type = 'lowpass';
    dampL.frequency.value = 1850;
    dampL.Q.value = 0.6;
    const dampR = ctx.createBiquadFilter();
    dampR.type = 'lowpass';
    dampR.frequency.value = 1700;
    dampR.Q.value = 0.6;

    const fbL = ctx.createGain();
    fbL.gain.value = 0.24;
    const fbR = ctx.createGain();
    fbR.gain.value = 0.24;

    const stereoMerger = ctx.createChannelMerger(2);
    const ambienceReturn = ctx.createGain();
    ambienceReturn.gain.value = 0.46;

    delaySend.connect(delayL);
    delaySend.connect(delayR);
    delayL.connect(dampL);
    delayR.connect(dampR);
    dampL.connect(fbL);
    fbL.connect(delayR);
    dampR.connect(fbR);
    fbR.connect(delayL);

    dampL.connect(stereoMerger, 0, 0);
    dampR.connect(stereoMerger, 0, 1);
    stereoMerger.connect(ambienceReturn);
    ambienceReturn.connect(root);

    // High-pass sub-36 Hz rumble out of bass bus while keeping rich 45–90 Hz sub punch.
    const bassHighpass = ctx.createBiquadFilter();
    bassHighpass.type = 'highpass';
    bassHighpass.frequency.value = 36;
    bassHighpass.Q.value = 0.7;
    bassHighpass.connect(root);

    const bassFilter = ctx.createBiquadFilter();
    bassFilter.type = 'lowpass';
    bassFilter.frequency.value = 460;
    bassFilter.Q.value = 0.75;
    bassFilter.connect(bassHighpass);

    const arpFilter = ctx.createBiquadFilter();
    arpFilter.type = 'lowpass';
    arpFilter.frequency.value = 1200;
    arpFilter.Q.value = 0.7;
    arpFilter.connect(root);
    arpFilter.connect(delaySend);

    const leadFilter = ctx.createBiquadFilter();
    leadFilter.type = 'lowpass';
    leadFilter.frequency.value = 1750;
    leadFilter.Q.value = 0.85;
    leadFilter.connect(root);
    leadFilter.connect(delaySend);

    const bellFilter = ctx.createBiquadFilter();
    bellFilter.type = 'lowpass';
    bellFilter.frequency.value = 2100;
    bellFilter.Q.value = 0.7;
    bellFilter.connect(root);
    bellFilter.connect(delaySend);

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 1150;
    padFilter.Q.value = 0.55;
    padFilter.connect(root);
    padFilter.connect(delaySend);

    return { root, bassFilter, arpFilter, leadFilter, bellFilter, padFilter, delaySend };
  }

  private setupIdleBuses(ctx: AudioContext, destination: AudioNode): void {
    // --- Overdrive IDLE Bus (deep Cloud9 lobby synthwave, heavily low-passed) ---
    const idleOverdriveGain = ctx.createGain();
    idleOverdriveGain.gain.value = 0;

    const idleOverdriveTone = ctx.createBiquadFilter();
    idleOverdriveTone.type = 'lowpass';
    idleOverdriveTone.frequency.value = 1150;
    idleOverdriveTone.Q.value = 0.55;
    idleOverdriveGain.connect(idleOverdriveTone);
    idleOverdriveTone.connect(destination);

    const idleOverdriveArpFilter = ctx.createBiquadFilter();
    idleOverdriveArpFilter.type = 'lowpass';
    idleOverdriveArpFilter.frequency.value = 920;
    idleOverdriveArpFilter.Q.value = 0.7;
    idleOverdriveArpFilter.connect(idleOverdriveGain);

    const odDelaySend = ctx.createGain();
    odDelaySend.gain.value = 0.34;
    const odDelayL = ctx.createDelay(1.2);
    odDelayL.delayTime.value = IDLE_BEAT_SEC * 0.75;
    const odDelayR = ctx.createDelay(1.2);
    odDelayR.delayTime.value = IDLE_BEAT_SEC * 1.125;
    const odDampL = ctx.createBiquadFilter();
    odDampL.type = 'lowpass';
    odDampL.frequency.value = 950;
    const odDampR = ctx.createBiquadFilter();
    odDampR.type = 'lowpass';
    odDampR.frequency.value = 880;
    const odFbL = ctx.createGain();
    odFbL.gain.value = 0.3;
    const odFbR = ctx.createGain();
    odFbR.gain.value = 0.3;
    const odMerger = ctx.createChannelMerger(2);
    const odReturn = ctx.createGain();
    odReturn.gain.value = 0.55;

    odDelaySend.connect(odDelayL);
    odDelaySend.connect(odDelayR);
    odDelayL.connect(odDampL);
    odDelayR.connect(odDampR);
    odDampL.connect(odFbL);
    odFbL.connect(odDelayR);
    odDampR.connect(odFbR);
    odFbR.connect(odDelayL);
    odDampL.connect(odMerger, 0, 0);
    odDampR.connect(odMerger, 0, 1);
    odMerger.connect(odReturn);
    odReturn.connect(idleOverdriveGain);

    this.idleOverdriveGain = idleOverdriveGain;
    this.idleOverdriveArpFilter = idleOverdriveArpFilter;
    this.idleOverdriveDelaySend = odDelaySend;

    // --- Winter IDLE Bus (cozy music-box / warm EP holiday ambient, zero harshness) ---
    const idleWinterGain = ctx.createGain();
    idleWinterGain.gain.value = 0;

    const idleWinterTone = ctx.createBiquadFilter();
    idleWinterTone.type = 'lowpass';
    idleWinterTone.frequency.value = 2050;
    idleWinterTone.Q.value = 0.5;
    idleWinterGain.connect(idleWinterTone);
    idleWinterTone.connect(destination);

    const wDelaySend = ctx.createGain();
    wDelaySend.gain.value = 0.4;
    const wDelayL = ctx.createDelay(1.2);
    wDelayL.delayTime.value = IDLE_BEAT_SEC * 0.5;
    const wDelayR = ctx.createDelay(1.2);
    wDelayR.delayTime.value = IDLE_BEAT_SEC * 0.75;
    const wDampL = ctx.createBiquadFilter();
    wDampL.type = 'lowpass';
    wDampL.frequency.value = 1650;
    const wDampR = ctx.createBiquadFilter();
    wDampR.type = 'lowpass';
    wDampR.frequency.value = 1500;
    const wFbL = ctx.createGain();
    wFbL.gain.value = 0.34;
    const wFbR = ctx.createGain();
    wFbR.gain.value = 0.34;
    const wMerger = ctx.createChannelMerger(2);
    const wReturn = ctx.createGain();
    wReturn.gain.value = 0.62;

    wDelaySend.connect(wDelayL);
    wDelaySend.connect(wDelayR);
    wDelayL.connect(wDampL);
    wDelayR.connect(wDampR);
    wDampL.connect(wFbL);
    wFbL.connect(wDelayR);
    wDampR.connect(wFbR);
    wFbR.connect(wDelayL);
    wDampL.connect(wMerger, 0, 0);
    wDampR.connect(wMerger, 0, 1);
    wMerger.connect(wReturn);
    wReturn.connect(idleWinterGain);

    this.idleWinterGain = idleWinterGain;
    this.idleWinterDelaySend = wDelaySend;
  }

  /** Cleanly detaches any in-flight gameplay notes/delay tails and installs a fresh gameplay bus. */
  public resetGameplayBus(): void {
    if (!this.ctx || !this.musicGain) return;
    if (this.gameplay) {
      const oldRoot = this.gameplay.root;
      try {
        oldRoot.gain.cancelScheduledValues(this.ctx.currentTime);
        oldRoot.gain.setValueAtTime(0, this.ctx.currentTime);
        oldRoot.disconnect();
      } catch {
        // Ignore already-disconnected node
      }
    }
    this.gameplay = this.createGameplayChain(this.ctx, this.musicGain);
  }

  public async ensureRunning(): Promise<AudioContext> {
    const ctx = this.init();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.syncMasterMuteImmediate();
    return ctx;
  }

  /** Non-throwing resume attempt for autoplay-permitted contexts (e.g. on mount). */
  public async tryResume(): Promise<boolean> {
    try {
      const ctx = this.init();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      this.syncMasterMuteImmediate();
      return ctx.state === 'running';
    } catch {
      return false;
    }
  }

  public getContext(): AudioContext | null {
    return this.ctx;
  }

  private syncMasterMuteImmediate(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : MASTER_VOLUME;
    this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx || !this.masterGain) return;
    const target = muted ? 0 : MASTER_VOLUME;
    if (this.ctx.state === 'running') {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    } else {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
    }
  }

  /** Freeze AudioContext clock and all scheduled gameplay audio at the exact millisecond. */
  public async suspendGameplay(): Promise<void> {
    if (!this.ctx) return;
    if (this.ctx.state === 'running') {
      await this.ctx.suspend();
    }
  }

  /** Resume AudioContext clock from the exact suspended millisecond with mute state synced. */
  public async resumeGameplay(): Promise<void> {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.syncMasterMuteImmediate();
  }

  /** Cleanly stops paused/active gameplay audio and ensures AudioContext is running for menu/restart. */
  public async abortGameplayAndResume(): Promise<void> {
    const ctx = this.init();
    this.resetGameplayBus();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.syncMasterMuteImmediate();
  }

  /** Smoothly crossfade IDLE BGM buses (300-400ms on theme switch, 400ms fade-in, 150ms fade-out). */
  public setIdleMix(activeTheme: ThemeId | null, fadeSec = 0.35): void {
    if (!this.ctx || !this.idleOverdriveGain || !this.idleWinterGain) return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.02, fadeSec);
    const odTarget = activeTheme === 'overdrive' ? IDLE_BUS_TARGET_GAIN : 0;
    const wTarget = activeTheme === 'winter' ? IDLE_BUS_TARGET_GAIN : 0;

    const odParam = this.idleOverdriveGain.gain;
    odParam.cancelScheduledValues(now);
    odParam.setValueAtTime(odParam.value, now);
    odParam.linearRampToValueAtTime(odTarget, now + dur);

    const wParam = this.idleWinterGain.gain;
    wParam.cancelScheduledValues(now);
    wParam.setValueAtTime(wParam.value, now);
    wParam.linearRampToValueAtTime(wTarget, now + dur);
  }

  public async startTrack(): Promise<number> {
    const ctx = await this.ensureRunning();
    this.resetGameplayBus();
    this.startTime = ctx.currentTime + 0.05;
    return this.startTime;
  }

  /** AudioContext.currentTime is the single clock shared by the sequencer and gameplay. */
  public getTrackTime(): number {
    if (!this.ctx) return 0;
    return this.ctx.currentTime - this.startTime;
  }

  public setEnergyStage(stage: EnergyStage, when: number): void {
    if (!this.ctx || !this.gameplay) return;
    const { bassFilter, arpFilter, leadFilter, bellFilter, padFilter } = this.gameplay;
    // Warm capped cutoffs (1600–2400 Hz max on lead/arp/bell) eliminate Clutch x3 ear fatigue.
    const targets = stage === 'clutch'
      ? { bass: 960, arp: 1850, lead: 2250, bell: 2350, pad: 1550, tc: 0.12 }
      : stage === 'mid'
        ? { bass: 680, arp: 1550, lead: 2000, bell: 2200, pad: 1250, tc: 0.15 }
        : { bass: 460, arp: 1200, lead: 1750, bell: 2050, pad: 1050, tc: 0.02 };

    bassFilter.frequency.cancelScheduledValues(when);
    arpFilter.frequency.cancelScheduledValues(when);
    leadFilter.frequency.cancelScheduledValues(when);
    bellFilter.frequency.cancelScheduledValues(when);
    padFilter.frequency.cancelScheduledValues(when);

    bassFilter.frequency.setTargetAtTime(targets.bass, when, targets.tc);
    arpFilter.frequency.setTargetAtTime(targets.arp, when, targets.tc);
    leadFilter.frequency.setTargetAtTime(targets.lead, when, targets.tc);
    bellFilter.frequency.setTargetAtTime(targets.bell, when, targets.tc);
    padFilter.frequency.setTargetAtTime(targets.pad, when, targets.tc);
  }

  public setClutchMode(isClutch: boolean, when: number): void {
    this.setEnergyStage(isClutch ? 'clutch' : 'warmup', when);
  }

  // =========================================================================
  // IDLE AMBIENT SYNTH VOICES (Low-fatigue, warm, stereo-delayed)
  // =========================================================================

  public playIdleOverdrivePad(when: number, midiNotes: number[], duration: number): void {
    if (!this.ctx || !this.idleOverdriveGain) return;
    for (const midiNote of midiNotes) {
      const freq = midiToHz(midiNote);
      const oscA = this.ctx.createOscillator();
      const oscB = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      oscA.type = 'triangle';
      oscA.frequency.setValueAtTime(freq, when);
      oscB.type = 'sawtooth';
      oscB.frequency.setValueAtTime(freq * 1.0035, when);

      const sawTrim = this.ctx.createGain();
      sawTrim.gain.value = 0.28;

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(0.055, when + Math.min(0.45, duration * 0.25));
      gain.gain.setValueAtTime(0.052, when + duration * 0.68);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

      oscA.connect(gain);
      oscB.connect(sawTrim);
      sawTrim.connect(gain);
      gain.connect(this.idleOverdriveGain);

      oscA.start(when);
      oscB.start(when);
      oscA.stop(when + duration + 0.05);
      oscB.stop(when + duration + 0.05);
    }
  }

  public playIdleOverdriveSub(when: number, midiNote: number, duration: number): void {
    if (!this.ctx || !this.idleOverdriveGain) return;
    const freq = midiToHz(midiNote);
    const sub = this.ctx.createOscillator();
    const warm = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const warmTrim = this.ctx.createGain();

    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, when);
    warm.type = 'triangle';
    warm.frequency.setValueAtTime(freq * 2, when);
    warmTrim.gain.value = 0.24;

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.18, when + 0.05);
    gain.gain.linearRampToValueAtTime(0.12, when + duration * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    sub.connect(gain);
    warm.connect(warmTrim);
    warmTrim.connect(gain);
    gain.connect(this.idleOverdriveGain);

    sub.start(when);
    warm.start(when);
    sub.stop(when + duration + 0.04);
    warm.stop(when + duration + 0.04);
  }

  public playIdleOverdriveArp(when: number, midiNote: number, duration: number, volume = 0.065): void {
    if (!this.ctx || !this.idleOverdriveArpFilter || !this.idleOverdriveDelaySend) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToHz(midiNote), when);

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(volume, when + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    osc.connect(gain);
    gain.connect(this.idleOverdriveArpFilter);
    gain.connect(this.idleOverdriveDelaySend);

    osc.start(when);
    osc.stop(when + duration + 0.03);
  }

  public playIdleWinterPad(when: number, midiNotes: number[], duration: number): void {
    if (!this.ctx || !this.idleWinterGain) return;
    for (const midiNote of midiNotes) {
      const freq = midiToHz(midiNote);
      const osc = this.ctx.createOscillator();
      const air = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const airTrim = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, when);
      air.type = 'triangle';
      air.frequency.setValueAtTime(freq * 1.002, when);
      airTrim.gain.value = 0.22;

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(0.052, when + Math.min(0.55, duration * 0.28));
      gain.gain.setValueAtTime(0.046, when + duration * 0.72);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

      osc.connect(gain);
      air.connect(airTrim);
      airTrim.connect(gain);
      gain.connect(this.idleWinterGain);

      osc.start(when);
      air.start(when);
      osc.stop(when + duration + 0.05);
      air.stop(when + duration + 0.05);
    }
  }

  /** Cozy music-box / warm electric-piano chime for Winter IDLE BGM (zero harshness). */
  public playIdleWinterChime(when: number, midiNote: number, duration: number, volume = 0.085): void {
    if (!this.ctx || !this.idleWinterGain || !this.idleWinterDelaySend) return;
    const freq = midiToHz(midiNote);
    const body = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    const overtoneGain = this.ctx.createGain();

    body.type = 'sine';
    body.frequency.setValueAtTime(freq, when);
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, when);

    bodyGain.gain.setValueAtTime(0.0001, when);
    bodyGain.gain.linearRampToValueAtTime(volume, when + 0.01);
    bodyGain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    overtoneGain.gain.setValueAtTime(0.0001, when);
    overtoneGain.gain.linearRampToValueAtTime(volume * 0.18, when + 0.008);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0008, when + duration * 0.45);

    body.connect(bodyGain);
    overtone.connect(overtoneGain);
    bodyGain.connect(this.idleWinterGain);
    bodyGain.connect(this.idleWinterDelaySend);
    overtoneGain.connect(this.idleWinterGain);

    body.start(when);
    overtone.start(when);
    body.stop(when + duration + 0.03);
    overtone.stop(when + duration * 0.5 + 0.03);
  }

  // =========================================================================
  // GAMEPLAY SYNTH VOICES (Warm, punchy, de-harshed across all 3 acts)
  // =========================================================================

  /** Clean A-minor triad cue routed to SFX bus so it blends smoothly into Bar 0. */
  public playStartCue(when: number, theme: ThemeId = 'overdrive'): void {
    if (!this.ctx || !this.sfxGain) return;
    const notes = theme === 'winter' ? [72, 71, 72, 69] : [69, 72, 76];
    const spacing = theme === 'winter' ? 0.068 : 0.075;
    for (const [index, midiNote] of notes.entries()) {
      const start = when + index * spacing;
      const frequency = midiToHz(midiNote);

      const osc = this.ctx.createOscillator();
      const overtone = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const overtoneGain = this.ctx.createGain();

      osc.type = theme === 'winter' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(frequency, start);
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(frequency * 2, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.15, start + 0.007);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.24);

      overtoneGain.gain.setValueAtTime(0.0001, start);
      overtoneGain.gain.linearRampToValueAtTime(theme === 'winter' ? 0.045 : 0.032, start + 0.006);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.17);

      osc.connect(gain);
      overtone.connect(overtoneGain);
      gain.connect(this.sfxGain);
      overtoneGain.connect(this.sfxGain);

      osc.start(start);
      overtone.start(start);
      osc.stop(start + 0.26);
      overtone.stop(start + 0.2);
    }
  }

  public playKick(when: number, isClutch: boolean): void {
    if (!this.ctx || !this.gameplay) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isClutch ? 164 : 148, when);
    osc.frequency.exponentialRampToValueAtTime(42, when + 0.145);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(isClutch ? 0.76 : 0.6, when + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.21);
    osc.connect(gain);
    gain.connect(this.gameplay.root);
    osc.start(when);
    osc.stop(when + 0.22);

    // Extra warm low-mid chest click during Clutch x3 drives energy without treble harshness.
    if (isClutch) {
      const punch = this.ctx.createOscillator();
      const punchGain = this.ctx.createGain();
      punch.type = 'triangle';
      punch.frequency.setValueAtTime(195, when);
      punch.frequency.exponentialRampToValueAtTime(84, when + 0.055);
      punchGain.gain.setValueAtTime(0.0001, when);
      punchGain.gain.linearRampToValueAtTime(0.22, when + 0.004);
      punchGain.gain.exponentialRampToValueAtTime(0.001, when + 0.065);
      punch.connect(punchGain);
      punchGain.connect(this.gameplay.root);
      punch.start(when);
      punch.stop(when + 0.075);
    }
  }

  public playHat(when: number, accent: boolean, isClutch = false): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    const bandpass = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noiseBuffer;
    bandpass.type = 'bandpass';
    bandpass.frequency.value = isClutch ? 6400 : 7200;
    bandpass.Q.value = 1.2;
    const volume = isClutch ? (accent ? 0.062 : 0.038) : accent ? 0.08 : 0.05;
    const duration = isClutch ? 0.036 : 0.05;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(volume, when + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);
    source.connect(bandpass);
    bandpass.connect(gain);
    gain.connect(this.gameplay.root);
    source.start(when);
    source.stop(when + duration + 0.01);
  }

  /** Silky, tucked-in festive sleigh-bell shimmer for the Winter Clutch arrangement. */
  public playSleighBell(when: number, accent: boolean, volume = 0.07): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    const highpass = this.ctx.createBiquadFilter();
    const shimmer = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    source.buffer = this.noiseBuffer;
    highpass.type = 'highpass';
    highpass.frequency.value = 4200;
    shimmer.type = 'bandpass';
    shimmer.frequency.value = accent ? 6200 : 5400;
    shimmer.Q.value = 2.0;

    const peak = volume * (accent ? 1.15 : 0.7);
    const duration = accent ? 0.095 : 0.058;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    source.connect(highpass);
    highpass.connect(shimmer);
    shimmer.connect(gain);
    gain.connect(this.gameplay.root);
    source.start(when);
    source.stop(when + duration + 0.015);
  }

  /** Punchy layered beat 2 & 4 snare/clap with warm low-mid chest body and de-harshed snap. */
  public playClap(when: number, volume = 0.25): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;

    for (const [layer, offset] of [0, 0.009].entries()) {
      const start = when + offset;
      const source = this.ctx.createBufferSource();
      const bandpass = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      source.buffer = this.noiseBuffer;
      bandpass.type = 'bandpass';
      bandpass.frequency.value = layer === 0 ? 1550 : 2050;
      bandpass.Q.value = layer === 0 ? 0.9 : 1.1;

      const peak = volume * (layer === 0 ? 0.78 : 0.56);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.005);
      gain.gain.linearRampToValueAtTime(peak * 0.42, start + 0.024);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.145);

      source.connect(bandpass);
      bandpass.connect(gain);
      gain.connect(this.gameplay.root);
      source.start(start);
      source.stop(start + 0.16);
    }

    // Punchy low-mid snare body (205 Hz -> 108 Hz) carries beat 2 & 4 authority.
    const body = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(205, when);
    body.frequency.exponentialRampToValueAtTime(108, when + 0.09);
    bodyGain.gain.setValueAtTime(0.0001, when);
    bodyGain.gain.linearRampToValueAtTime(volume * 0.85, when + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, when + 0.125);
    body.connect(bodyGain);
    bodyGain.connect(this.gameplay.root);
    body.start(when);
    body.stop(when + 0.135);
  }

  public playRiser(when: number, duration: number): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    const bandpass = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    bandpass.type = 'bandpass';
    bandpass.Q.value = 1.9;
    bandpass.frequency.setValueAtTime(360, when);
    bandpass.frequency.exponentialRampToValueAtTime(2900, when + duration);

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.14, when + duration * 0.92);
    gain.gain.linearRampToValueAtTime(0.001, when + duration);

    source.connect(bandpass);
    bandpass.connect(gain);
    gain.connect(this.gameplay.root);
    source.start(when);
    source.stop(when + duration + 0.02);
  }

  public playBass(when: number, midiNote: number, duration: number, isClutch: boolean): void {
    if (!this.ctx || !this.gameplay) return;
    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    const subGain = this.ctx.createGain();
    const frequency = midiToHz(midiNote);

    const bodyPeak = isClutch ? 0.21 : 0.165;
    const bodySustain = isClutch ? 0.145 : 0.11;
    const subPeak = isClutch ? 0.26 : 0.17;
    const subSustain = isClutch ? 0.19 : 0.12;

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(frequency, when);
    sub.type = 'sine';
    sub.frequency.setValueAtTime(frequency / 2, when);

    oscGain.gain.setValueAtTime(0.0001, when);
    oscGain.gain.linearRampToValueAtTime(bodyPeak, when + 0.007);
    oscGain.gain.linearRampToValueAtTime(bodySustain, when + Math.min(duration * 0.45, 0.09));
    oscGain.gain.exponentialRampToValueAtTime(0.001, when + duration);

    subGain.gain.setValueAtTime(0.0001, when);
    subGain.gain.linearRampToValueAtTime(subPeak, when + 0.007);
    subGain.gain.linearRampToValueAtTime(subSustain, when + Math.min(duration * 0.5, 0.1));
    subGain.gain.exponentialRampToValueAtTime(0.001, when + duration);

    osc.connect(oscGain);
    sub.connect(subGain);
    oscGain.connect(this.gameplay.bassFilter);
    subGain.connect(this.gameplay.bassFilter);

    osc.start(when);
    sub.start(when);
    osc.stop(when + duration + 0.02);
    sub.stop(when + duration + 0.02);
  }

  /** Warm filtered synth lead: detuned triangle + filtered sawtooth blend (never raw square highs). */
  public playLead(
    when: number,
    midiNote: number,
    duration: number,
    isClutch: boolean,
    volume = 0.1,
  ): void {
    if (!this.ctx || !this.gameplay) return;
    const core = this.ctx.createOscillator();
    const warmSaw = this.ctx.createOscillator();
    const sawTrim = this.ctx.createGain();
    const voiceFilter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const frequency = midiToHz(midiNote);
    const peak = volume * (isClutch ? 1.05 : 0.96);

    core.type = 'triangle';
    core.frequency.setValueAtTime(frequency, when);
    warmSaw.type = 'sawtooth';
    warmSaw.frequency.setValueAtTime(frequency * 1.003, when);
    sawTrim.gain.value = isClutch ? 0.42 : 0.34;

    voiceFilter.type = 'lowpass';
    voiceFilter.frequency.setValueAtTime(isClutch ? 2150 : 1850, when);
    voiceFilter.frequency.exponentialRampToValueAtTime(1100, when + Math.max(duration, 0.12));
    voiceFilter.Q.value = 0.9;

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.007);
    gain.gain.linearRampToValueAtTime(peak * 0.68, when + Math.min(duration * 0.55, 0.09));
    gain.gain.exponentialRampToValueAtTime(0.001, when + duration);

    core.connect(voiceFilter);
    warmSaw.connect(sawTrim);
    sawTrim.connect(voiceFilter);
    voiceFilter.connect(gain);
    gain.connect(this.gameplay.leadFilter);

    core.start(when);
    warmSaw.start(when);
    core.stop(when + duration + 0.025);
    warmSaw.stop(when + duration + 0.025);
  }

  /** Warm crystalline electro-bell voice (soft triangle + subtle harmonic + optional filtered saw warmth). */
  public playBell(
    when: number,
    midiNote: number,
    duration: number,
    volume = 0.088,
    warmLayer = false,
  ): void {
    if (!this.ctx || !this.gameplay) return;
    const freq = midiToHz(midiNote);
    const fundamental = this.ctx.createOscillator();
    const harmonic = this.ctx.createOscillator();
    const voiceFilter = this.ctx.createBiquadFilter();
    const mainGain = this.ctx.createGain();
    const harmonicGain = this.ctx.createGain();

    fundamental.type = 'triangle';
    fundamental.frequency.setValueAtTime(freq, when);
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(freq * 2, when);

    voiceFilter.type = 'lowpass';
    voiceFilter.frequency.setValueAtTime(warmLayer ? 2200 : 2000, when);
    voiceFilter.Q.value = 0.75;

    mainGain.gain.setValueAtTime(0.0001, when);
    mainGain.gain.linearRampToValueAtTime(volume, when + 0.007);
    mainGain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    harmonicGain.gain.setValueAtTime(0.0001, when);
    harmonicGain.gain.linearRampToValueAtTime(volume * (warmLayer ? 0.24 : 0.2), when + 0.006);
    harmonicGain.gain.exponentialRampToValueAtTime(0.0008, when + duration * 0.58);

    fundamental.connect(mainGain);
    harmonic.connect(harmonicGain);
    mainGain.connect(voiceFilter);
    harmonicGain.connect(voiceFilter);

    if (warmLayer) {
      // Soft filtered-saw body blends into the bell for warm Winter Clutch presence.
      const saw = this.ctx.createOscillator();
      const sawGain = this.ctx.createGain();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(freq * 0.997, when);
      sawGain.gain.setValueAtTime(0.0001, when);
      sawGain.gain.linearRampToValueAtTime(volume * 0.26, when + 0.008);
      sawGain.gain.exponentialRampToValueAtTime(0.0008, when + duration * 0.75);
      saw.connect(sawGain);
      sawGain.connect(voiceFilter);
      saw.start(when);
      saw.stop(when + duration * 0.8 + 0.02);
    }

    voiceFilter.connect(this.gameplay.bellFilter);

    fundamental.start(when);
    harmonic.start(when);
    fundamental.stop(when + duration + 0.025);
    harmonic.stop(when + duration * 0.65 + 0.025);
  }

  public playArp(when: number, midiNote: number, duration: number, volume: number): void {
    if (!this.ctx || !this.gameplay) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToHz(midiNote), when);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(volume, when + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);
    osc.connect(gain);
    gain.connect(this.gameplay.arpFilter);
    osc.start(when);
    osc.stop(when + duration + 0.015);
  }

  /** Warm wide synthwave / winter chord pad that swells smoothly in Clutch x3. */
  public playChord(when: number, midiNotes: number[], duration: number, isClutch: boolean): void {
    if (!this.ctx || !this.gameplay) return;
    const perNotePeak = isClutch ? 0.036 : 0.024;
    for (const [idx, note] of midiNotes.entries()) {
      const freq = midiToHz(note);
      const oscA = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      oscA.type = 'triangle';
      oscA.frequency.setValueAtTime(freq * (idx % 2 === 0 ? 1.0025 : 0.9975), when);

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(perNotePeak, when + (isClutch ? 0.06 : 0.045));
      gain.gain.setValueAtTime(perNotePeak * 0.8, when + duration * 0.62);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

      oscA.connect(gain);
      if (isClutch) {
        const oscB = this.ctx.createOscillator();
        const sawTrim = this.ctx.createGain();
        oscB.type = 'sawtooth';
        oscB.frequency.setValueAtTime(freq * (idx % 2 === 0 ? 0.996 : 1.004), when);
        sawTrim.gain.value = 0.24;
        oscB.connect(sawTrim);
        sawTrim.connect(gain);
        oscB.start(when);
        oscB.stop(when + duration + 0.03);
      }

      gain.connect(this.gameplay.padFilter);
      oscA.start(when);
      oscA.stop(when + duration + 0.03);
    }
  }

  /** Resolving A-minor finale + shimmer tail at t = 60s so the track ends smoothly into RESULT. */
  public playFinishStinger(when: number, theme: ThemeId = 'overdrive'): void {
    if (!this.ctx || !this.gameplay) return;

    this.playKick(when, true);

    const finaleNotes = theme === 'winter' ? [45, 57, 60, 64, 69, 72] : [45, 57, 60, 64, 69];
    for (const [index, midiNote] of finaleNotes.entries()) {
      if (theme === 'winter' && index >= 3) {
        this.playBell(when + (index - 3) * 0.045, midiNote, 1.9, 0.072, true);
        continue;
      }
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      const freq = midiToHz(midiNote);

      osc.type = index === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, when);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, when);
      filter.frequency.exponentialRampToValueAtTime(620, when + 2.1);

      const peak = index === 0 ? 0.16 : 0.062;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(peak, when + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + 2.1);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.gameplay.root);
      osc.start(when);
      osc.stop(when + 2.15);
    }

    if (theme === 'winter') {
      this.playSleighBell(when, true, 0.08);
      this.playSleighBell(when + 0.14, false, 0.055);
    }

    if (this.noiseBuffer) {
      const crash = this.ctx.createBufferSource();
      const bandpass = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      crash.buffer = this.noiseBuffer;
      crash.loop = true;
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(3800, when);
      bandpass.frequency.exponentialRampToValueAtTime(1900, when + 1.8);
      bandpass.Q.value = 0.8;

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(0.095, when + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + 1.8);

      crash.connect(bandpass);
      bandpass.connect(gain);
      gain.connect(this.gameplay.root);
      crash.start(when);
      crash.stop(when + 1.85);
    }
  }

  /**
   * Low-fatigue parry SFX synced to the current 4-bar chord root (never clamps to a shrill tone):
   * - Overdrive: tight kinetic energy-slash / snap + chord-root warm pluck
   * - Winter: soft crystalline ice-chime cycling cleanly across the Carol of the Bells roots
   */
  public playParrySfx(
    judgment: Judgment,
    combo: number,
    theme: ThemeId = 'overdrive',
    trackTime = 0,
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    if (judgment === 'MISS') {
      const crunch = this.ctx.createOscillator();
      const crunchFilter = this.ctx.createBiquadFilter();
      const crunchGain = this.ctx.createGain();
      crunch.type = 'sawtooth';
      crunch.frequency.setValueAtTime(290, now);
      crunch.frequency.exponentialRampToValueAtTime(145, now + 0.14);
      crunchFilter.type = 'bandpass';
      crunchFilter.frequency.setValueAtTime(520, now);
      crunchFilter.Q.value = 1.3;
      crunchGain.gain.setValueAtTime(0.0001, now);
      crunchGain.gain.linearRampToValueAtTime(0.26, now + 0.003);
      crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      crunch.connect(crunchFilter);
      crunchFilter.connect(crunchGain);
      crunchGain.connect(this.sfxGain);
      crunch.start(now);
      crunch.stop(now + 0.16);

      if (this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        const noiseFilter = this.ctx.createBiquadFilter();
        const noiseGain = this.ctx.createGain();
        noise.buffer = this.noiseBuffer;
        noiseFilter.type = 'bandpass';
        noiseFilter.frequency.setValueAtTime(680, now);
        noiseFilter.Q.value = 1.6;
        noiseGain.gain.setValueAtTime(0.0001, now);
        noiseGain.gain.linearRampToValueAtTime(0.15, now + 0.003);
        noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        noise.connect(noiseFilter);
        noiseFilter.connect(noiseGain);
        noiseGain.connect(this.sfxGain);
        noise.start(now);
        noise.stop(now + 0.1);
      }
      return;
    }

    if (judgment === 'GOOD') {
      const body = this.ctx.createOscillator();
      const bodyGain = this.ctx.createGain();
      body.type = 'sine';
      body.frequency.setValueAtTime(theme === 'winter' ? 440 : 392, now);
      body.frequency.exponentialRampToValueAtTime(theme === 'winter' ? 415 : 355, now + 0.065);
      bodyGain.gain.setValueAtTime(0.0001, now);
      bodyGain.gain.linearRampToValueAtTime(0.11, now + 0.003);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      body.connect(bodyGain);
      bodyGain.connect(this.sfxGain);
      body.start(now);
      body.stop(now + 0.085);

      if (this.noiseBuffer) {
        const tick = this.ctx.createBufferSource();
        const tickFilter = this.ctx.createBiquadFilter();
        const tickGain = this.ctx.createGain();
        tick.buffer = this.noiseBuffer;
        tickFilter.type = 'bandpass';
        tickFilter.frequency.value = 1150;
        tickFilter.Q.value = 2.0;
        tickGain.gain.setValueAtTime(0.0001, now);
        tickGain.gain.linearRampToValueAtTime(0.06, now + 0.002);
        tickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
        tick.connect(tickFilter);
        tickFilter.connect(tickGain);
        tickGain.connect(this.sfxGain);
        tick.start(now);
        tick.stop(now + 0.032);
      }
      return;
    }

    // Cycle cleanly across the active 4-bar phrase root + gentle triad step (no pitch clamp!).
    const barIndex = Math.floor(Math.max(0, trackTime) / (BEAT_SEC * 4));
    const chordIdx = ((barIndex % 4) + 4) % 4;
    const roots = theme === 'winter' ? WINTER_PHRASE_ROOTS : OVERDRIVE_PHRASE_ROOTS;
    const rootMidi = roots[chordIdx];
    const cycleOffsets = [0, 7, 12, 7];
    const stepOffset = cycleOffsets[Math.max(0, combo) % cycleOffsets.length];
    const microDetune = (Math.random() - 0.5) * 10;
    const isPerfect = judgment === 'PERFECT';

    if (theme === 'winter') {
      const chimeMidi = rootMidi + 12 + (isPerfect ? stepOffset : Math.min(stepOffset, 7));
      const baseHz = midiToHz(chimeMidi) * Math.pow(2, microDetune / 1200);

      const chimeFilter = this.ctx.createBiquadFilter();
      chimeFilter.type = 'lowpass';
      chimeFilter.frequency.value = isPerfect ? 2600 : 2100;
      chimeFilter.connect(this.sfxGain);

      const core = this.ctx.createOscillator();
      const coreGain = this.ctx.createGain();
      core.type = 'sine';
      core.frequency.setValueAtTime(baseHz, now);
      coreGain.gain.setValueAtTime(0.0001, now);
      coreGain.gain.linearRampToValueAtTime(isPerfect ? 0.15 : 0.11, now + 0.005);
      coreGain.gain.exponentialRampToValueAtTime(0.0008, now + (isPerfect ? 0.17 : 0.12));
      core.connect(coreGain);
      coreGain.connect(chimeFilter);
      core.start(now);
      core.stop(now + 0.18);

      const glint = this.ctx.createOscillator();
      const glintGain = this.ctx.createGain();
      glint.type = 'sine';
      glint.frequency.setValueAtTime(baseHz * 2, now);
      glintGain.gain.setValueAtTime(0.0001, now);
      glintGain.gain.linearRampToValueAtTime(isPerfect ? 0.042 : 0.025, now + 0.004);
      glintGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.1);
      glint.connect(glintGain);
      glintGain.connect(chimeFilter);
      glint.start(now);
      glint.stop(now + 0.11);

      if (this.noiseBuffer) {
        const frost = this.ctx.createBufferSource();
        const frostFilter = this.ctx.createBiquadFilter();
        const frostGain = this.ctx.createGain();
        frost.buffer = this.noiseBuffer;
        frostFilter.type = 'bandpass';
        frostFilter.frequency.setValueAtTime(2900, now);
        frostFilter.Q.value = 2.6;
        frostGain.gain.setValueAtTime(0.0001, now);
        frostGain.gain.linearRampToValueAtTime(isPerfect ? 0.042 : 0.028, now + 0.003);
        frostGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.035);
        frost.connect(frostFilter);
        frostFilter.connect(frostGain);
        frostGain.connect(this.sfxGain);
        frost.start(now);
        frost.stop(now + 0.04);
      }
      return;
    }

    const pluckMidi = rootMidi + (isPerfect ? 12 + (stepOffset === 12 ? 7 : stepOffset) : 7);
    const pluckHz = midiToHz(pluckMidi) * Math.pow(2, microDetune / 1200);

    if (this.noiseBuffer) {
      const slash = this.ctx.createBufferSource();
      const slashFilter = this.ctx.createBiquadFilter();
      const slashGain = this.ctx.createGain();
      slash.buffer = this.noiseBuffer;
      slashFilter.type = 'bandpass';
      slashFilter.frequency.setValueAtTime(isPerfect ? 2350 : 1900, now);
      slashFilter.frequency.exponentialRampToValueAtTime(1050, now + 0.04);
      slashFilter.Q.value = 1.6;
      slashGain.gain.setValueAtTime(0.0001, now);
      slashGain.gain.linearRampToValueAtTime(isPerfect ? 0.13 : 0.088, now + 0.003);
      slashGain.gain.exponentialRampToValueAtTime(0.0008, now + (isPerfect ? 0.045 : 0.034));
      slash.connect(slashFilter);
      slashFilter.connect(slashGain);
      slashGain.connect(this.sfxGain);
      slash.start(now);
      slash.stop(now + 0.05);
    }

    const toneFilter = this.ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.setValueAtTime(isPerfect ? 2350 : 1850, now);
    toneFilter.frequency.exponentialRampToValueAtTime(840, now + 0.1);
    toneFilter.connect(this.sfxGain);

    const osc = this.ctx.createOscillator();
    const toneGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pluckHz, now);
    osc.frequency.exponentialRampToValueAtTime(pluckHz * 1.015, now + 0.03);
    toneGain.gain.setValueAtTime(0.0001, now);
    toneGain.gain.linearRampToValueAtTime(isPerfect ? 0.15 : 0.115, now + 0.004);
    toneGain.gain.exponentialRampToValueAtTime(0.0008, now + (isPerfect ? 0.12 : 0.09));
    osc.connect(toneGain);
    toneGain.connect(toneFilter);
    osc.start(now);
    osc.stop(now + 0.13);

    if (isPerfect) {
      const thump = this.ctx.createOscillator();
      const thumpGain = this.ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(140, now);
      thump.frequency.exponentialRampToValueAtTime(64, now + 0.065);
      thumpGain.gain.setValueAtTime(0.0001, now);
      thumpGain.gain.linearRampToValueAtTime(0.14, now + 0.003);
      thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.075);
      thump.connect(thumpGain);
      thumpGain.connect(this.sfxGain);
      thump.start(now);
      thump.stop(now + 0.085);
    }
  }
}
