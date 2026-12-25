import type { Judgment } from '../engine/type';
import type { ThemeId } from '../themes';

export type EnergyStage = 'warmup' | 'mid' | 'clutch';

const MASTER_VOLUME = 0.74;
const MUSIC_BUS_GAIN = 0.72;
// ~45% lower relative to music than Pass 2 so parries accentuate the beat without fatigue.
const SFX_BUS_GAIN = 0.48;

const BEAT_SEC = 60 / 128;
const OVERDRIVE_PHRASE_ROOTS = [57, 53, 60, 55]; // Am7, Fmaj7, Cmaj7, G7
const WINTER_PHRASE_ROOTS = [57, 55, 53, 52];    // Am, G, F, E (Carol of the Bells)

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bassFilter: BiquadFilterNode | null = null;
  private arpFilter: BiquadFilterNode | null = null;
  private leadFilter: BiquadFilterNode | null = null;
  private bellFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private startTime = 0;
  private muted = false;

  public init(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new Error('Web Audio is not supported in this browser.');

      this.ctx = new AudioCtx();

      // Safety limiter on master prevents summed peaks from clipping past -1 dBFS.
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

      // Music bus runs through a glue compressor; SFX bypasses it so kicks never duck parries.
      const musicGain = this.ctx.createGain();
      musicGain.gain.value = MUSIC_BUS_GAIN;
      const musicCompressor = this.ctx.createDynamicsCompressor();
      musicCompressor.threshold.value = -9;
      musicCompressor.knee.value = 12;
      musicCompressor.ratio.value = 3.6;
      musicCompressor.attack.value = 0.005;
      musicCompressor.release.value = 0.12;
      musicGain.connect(musicCompressor);
      musicCompressor.connect(masterGain);
      this.musicGain = musicGain;

      // Subtle stereo feedback delay / ambience send for synth arp, lead, and winter bells.
      const delaySend = this.ctx.createGain();
      delaySend.gain.value = 0.24;

      const delayL = this.ctx.createDelay(1.0);
      delayL.delayTime.value = BEAT_SEC * 0.75; // dotted-eighth at 128 BPM (351.5ms)
      const delayR = this.ctx.createDelay(1.0);
      delayR.delayTime.value = BEAT_SEC * 1.0;  // quarter at 128 BPM (468.75ms)

      const dampL = this.ctx.createBiquadFilter();
      dampL.type = 'lowpass';
      dampL.frequency.value = 2400;
      const dampR = this.ctx.createBiquadFilter();
      dampR.type = 'lowpass';
      dampR.frequency.value = 2200;

      const fbL = this.ctx.createGain();
      fbL.gain.value = 0.25;
      const fbR = this.ctx.createGain();
      fbR.gain.value = 0.25;

      const stereoMerger = this.ctx.createChannelMerger(2);
      const ambienceReturn = this.ctx.createGain();
      ambienceReturn.gain.value = 0.52;

      delaySend.connect(delayL);
      delaySend.connect(delayR);
      delayL.connect(dampL);
      delayR.connect(dampR);
      // Cross-feedback ping-pong keeps the stereo image wide without buildup.
      dampL.connect(fbL);
      fbL.connect(delayR);
      dampR.connect(fbR);
      fbR.connect(delayL);

      dampL.connect(stereoMerger, 0, 0);
      dampR.connect(stereoMerger, 0, 1);
      stereoMerger.connect(ambienceReturn);
      ambienceReturn.connect(musicGain);

      // Dedicated SFX bus with gentle high-shelf de-harshing so parries never fatigue ears.
      const sfxSoftener = this.ctx.createBiquadFilter();
      sfxSoftener.type = 'lowpass';
      sfxSoftener.frequency.value = 5400;
      sfxSoftener.Q.value = 0.5;
      sfxSoftener.connect(masterGain);

      const sfxGain = this.ctx.createGain();
      sfxGain.gain.value = SFX_BUS_GAIN;
      sfxGain.connect(sfxSoftener);
      this.sfxGain = sfxGain;

      // High-pass sub-40 Hz mud out of the bass bus before the compressor.
      const bassHighpass = this.ctx.createBiquadFilter();
      bassHighpass.type = 'highpass';
      bassHighpass.frequency.value = 40;
      bassHighpass.Q.value = 0.7;
      bassHighpass.connect(musicGain);

      this.bassFilter = this.ctx.createBiquadFilter();
      this.bassFilter.type = 'lowpass';
      this.bassFilter.frequency.value = 440;
      this.bassFilter.Q.value = 0.8;
      this.bassFilter.connect(bassHighpass);

      this.arpFilter = this.ctx.createBiquadFilter();
      this.arpFilter.type = 'lowpass';
      this.arpFilter.frequency.value = 1350;
      this.arpFilter.Q.value = 0.55;
      this.arpFilter.connect(musicGain);
      this.arpFilter.connect(delaySend);

      this.leadFilter = this.ctx.createBiquadFilter();
      this.leadFilter.type = 'lowpass';
      this.leadFilter.frequency.value = 4400;
      this.leadFilter.Q.value = 0.65;
      this.leadFilter.connect(musicGain);
      this.leadFilter.connect(delaySend);

      this.bellFilter = this.ctx.createBiquadFilter();
      this.bellFilter.type = 'lowpass';
      this.bellFilter.frequency.value = 5200;
      this.bellFilter.Q.value = 0.55;
      this.bellFilter.connect(musicGain);
      this.bellFilter.connect(delaySend);

      const noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const noiseData = noise.getChannelData(0);
      for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
      this.noiseBuffer = noise;
    }

    return this.ctx;
  }

  public async ensureRunning(): Promise<AudioContext> {
    const ctx = this.init();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx;
  }

  public getContext(): AudioContext | null {
    return this.ctx;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx || !this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_VOLUME, this.ctx.currentTime, 0.015);
  }

  public async startTrack(): Promise<number> {
    const ctx = await this.ensureRunning();
    this.startTime = ctx.currentTime + 0.05;
    return this.startTime;
  }

  /** AudioContext.currentTime is the single clock shared by the sequencer and gameplay. */
  public getTrackTime(): number {
    if (!this.ctx) return 0;
    return this.ctx.currentTime - this.startTime;
  }

  public setEnergyStage(stage: EnergyStage, when: number): void {
    if (!this.ctx || !this.bassFilter || !this.arpFilter || !this.leadFilter || !this.bellFilter) return;
    const targets = stage === 'clutch'
      ? { bass: 1120, arp: 3100, lead: 9600, bell: 7600, tc: 0.1 }
      : stage === 'mid'
        ? { bass: 680, arp: 2050, lead: 6600, bell: 6200, tc: 0.15 }
        : { bass: 440, arp: 1350, lead: 4400, bell: 4800, tc: 0.02 };

    this.bassFilter.frequency.cancelScheduledValues(when);
    this.arpFilter.frequency.cancelScheduledValues(when);
    this.leadFilter.frequency.cancelScheduledValues(when);
    this.bellFilter.frequency.cancelScheduledValues(when);
    this.bassFilter.frequency.setTargetAtTime(targets.bass, when, targets.tc);
    this.arpFilter.frequency.setTargetAtTime(targets.arp, when, targets.tc);
    this.leadFilter.frequency.setTargetAtTime(targets.lead, when, targets.tc);
    this.bellFilter.frequency.setTargetAtTime(targets.bell, when, targets.tc);
  }

  public setClutchMode(isClutch: boolean, when: number): void {
    this.setEnergyStage(isClutch ? 'clutch' : 'warmup', when);
  }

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
      gain.gain.linearRampToValueAtTime(0.16, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.24);

      overtoneGain.gain.setValueAtTime(0.0001, start);
      overtoneGain.gain.linearRampToValueAtTime(theme === 'winter' ? 0.06 : 0.04, start + 0.005);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.18);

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
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isClutch ? 172 : 150, when);
    osc.frequency.exponentialRampToValueAtTime(42, when + 0.145);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(isClutch ? 0.68 : 0.58, when + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.2);
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(when);
    osc.stop(when + 0.21);
  }

  public playHat(when: number, accent: boolean, isClutch = false): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    const highpass = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noiseBuffer;
    highpass.type = 'highpass';
    highpass.frequency.value = 7800;
    const volume = isClutch ? (accent ? 0.095 : 0.064) : accent ? 0.098 : 0.062;
    const duration = isClutch ? 0.038 : 0.056;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(volume, when + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);
    source.connect(highpass);
    highpass.connect(gain);
    gain.connect(this.musicGain);
    source.start(when);
    source.stop(when + duration + 0.01);
  }

  /** Filtered metallic sleigh-bell shimmer for the Winter Clutch arrangement. */
  public playSleighBell(when: number, accent: boolean, volume = 0.11): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    const highpass = this.ctx.createBiquadFilter();
    const shimmer = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    source.buffer = this.noiseBuffer;
    highpass.type = 'highpass';
    highpass.frequency.value = 5400;
    shimmer.type = 'bandpass';
    shimmer.frequency.value = accent ? 8600 : 7200;
    shimmer.Q.value = 2.6;

    const peak = volume * (accent ? 1.25 : 0.72);
    const duration = accent ? 0.11 : 0.065;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    source.connect(highpass);
    highpass.connect(shimmer);
    shimmer.connect(gain);
    gain.connect(this.musicGain);
    source.start(when);
    source.stop(when + duration + 0.015);
  }

  /** Punchy layered beat 2 & 4 snare/clap with crisp dual-flam crack and body punch. */
  public playClap(when: number, volume = 0.25): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;

    // Micro-flammed dual clap/snare noise crack for width and transient snap.
    for (const [layer, offset] of [0, 0.009].entries()) {
      const start = when + offset;
      const source = this.ctx.createBufferSource();
      const bandpass = this.ctx.createBiquadFilter();
      const presence = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      source.buffer = this.noiseBuffer;
      bandpass.type = 'bandpass';
      bandpass.frequency.value = layer === 0 ? 1750 : 2300;
      bandpass.Q.value = layer === 0 ? 0.9 : 1.15;

      presence.type = 'highshelf';
      presence.frequency.value = 3200;
      presence.gain.value = 3.5;

      const peak = volume * (layer === 0 ? 0.92 : 0.68);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.003);
      gain.gain.linearRampToValueAtTime(peak * 0.45, start + 0.024);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);

      source.connect(bandpass);
      bandpass.connect(presence);
      presence.connect(gain);
      gain.connect(this.musicGain);
      source.start(start);
      source.stop(start + 0.17);
    }

    // Punchy tonal snare body (215 Hz -> 115 Hz) gives beat 2 & 4 real chest impact.
    const body = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(215, when);
    body.frequency.exponentialRampToValueAtTime(114, when + 0.085);
    bodyGain.gain.setValueAtTime(0.0001, when);
    bodyGain.gain.linearRampToValueAtTime(volume * 0.68, when + 0.003);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, when + 0.115);
    body.connect(bodyGain);
    bodyGain.connect(this.musicGain);
    body.start(when);
    body.stop(when + 0.125);
  }

  public playRiser(when: number, duration: number): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    const bandpass = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    bandpass.type = 'bandpass';
    bandpass.Q.value = 2.2;
    bandpass.frequency.setValueAtTime(380, when);
    bandpass.frequency.exponentialRampToValueAtTime(4800, when + duration);

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.16, when + duration * 0.92);
    gain.gain.linearRampToValueAtTime(0.001, when + duration);

    source.connect(bandpass);
    bandpass.connect(gain);
    gain.connect(this.musicGain);
    source.start(when);
    source.stop(when + duration + 0.02);
  }

  public playBass(when: number, midiNote: number, duration: number, isClutch: boolean): void {
    if (!this.ctx || !this.bassFilter) return;
    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const frequency = midiToHz(midiNote);
    const peak = isClutch ? 0.19 : 0.165;
    const sustain = isClutch ? 0.135 : 0.11;
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(frequency, when);
    sub.type = 'sine';
    sub.frequency.setValueAtTime(frequency / 2, when);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.009);
    gain.gain.linearRampToValueAtTime(sustain, when + Math.min(duration * 0.45, 0.09));
    gain.gain.exponentialRampToValueAtTime(0.001, when + duration);
    osc.connect(gain);
    sub.connect(gain);
    gain.connect(this.bassFilter);
    osc.start(when);
    sub.start(when);
    osc.stop(when + duration + 0.02);
    sub.stop(when + duration + 0.02);
  }

  public playLead(
    when: number,
    midiNote: number,
    duration: number,
    isClutch: boolean,
    volume = 0.11,
  ): void {
    if (!this.ctx || !this.leadFilter) return;
    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const frequency = midiToHz(midiNote);
    const peak = volume * (isClutch ? 1.15 : 1);
    osc.type = isClutch ? 'square' : 'sawtooth';
    osc.frequency.setValueAtTime(frequency, when);
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(frequency * 2, when);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.008);
    gain.gain.linearRampToValueAtTime(volume * 0.72, when + Math.min(duration * 0.55, 0.1));
    gain.gain.exponentialRampToValueAtTime(0.001, when + duration);
    osc.connect(gain);
    overtone.connect(gain);
    gain.connect(this.leadFilter);
    osc.start(when);
    overtone.start(when);
    osc.stop(when + duration + 0.02);
    overtone.stop(when + duration + 0.02);
  }

  /** Crystalline electro-bell voice for the Carol of the Bells synthwave arrangement. */
  public playBell(
    when: number,
    midiNote: number,
    duration: number,
    volume = 0.095,
    bright = false,
  ): void {
    if (!this.ctx || !this.bellFilter) return;
    const freq = midiToHz(midiNote);
    const fundamental = this.ctx.createOscillator();
    const harmonic = this.ctx.createOscillator();
    const tine = this.ctx.createOscillator();
    const mainGain = this.ctx.createGain();
    const harmonicGain = this.ctx.createGain();
    const tineGain = this.ctx.createGain();

    fundamental.type = 'triangle';
    fundamental.frequency.setValueAtTime(freq, when);
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(freq * 2, when);
    tine.type = 'sine';
    tine.frequency.setValueAtTime(freq * 3, when);

    mainGain.gain.setValueAtTime(0.0001, when);
    mainGain.gain.linearRampToValueAtTime(volume, when + 0.005);
    mainGain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    harmonicGain.gain.setValueAtTime(0.0001, when);
    harmonicGain.gain.linearRampToValueAtTime(volume * (bright ? 0.5 : 0.34), when + 0.004);
    harmonicGain.gain.exponentialRampToValueAtTime(0.0008, when + duration * 0.65);

    tineGain.gain.setValueAtTime(0.0001, when);
    tineGain.gain.linearRampToValueAtTime(volume * (bright ? 0.2 : 0.1), when + 0.003);
    tineGain.gain.exponentialRampToValueAtTime(0.0008, when + Math.min(duration * 0.32, 0.11));

    fundamental.connect(mainGain);
    harmonic.connect(harmonicGain);
    tine.connect(tineGain);
    mainGain.connect(this.bellFilter);
    harmonicGain.connect(this.bellFilter);
    tineGain.connect(this.bellFilter);

    fundamental.start(when);
    harmonic.start(when);
    tine.start(when);
    fundamental.stop(when + duration + 0.02);
    harmonic.stop(when + duration * 0.7 + 0.02);
    tine.stop(when + Math.min(duration * 0.36, 0.13));
  }

  public playArp(when: number, midiNote: number, duration: number, volume: number): void {
    if (!this.ctx || !this.arpFilter) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToHz(midiNote), when);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(volume, when + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);
    osc.connect(gain);
    gain.connect(this.arpFilter);
    osc.start(when);
    osc.stop(when + duration + 0.01);
  }

  public playChord(when: number, midiNotes: number[], duration: number, isClutch: boolean): void {
    for (const note of midiNotes) this.playArp(when, note, duration, isClutch ? 0.019 : 0.025);
  }

  /** Resolving A-minor finale + shimmer tail at t = 60s so the track ends smoothly into RESULT. */
  public playFinishStinger(when: number, theme: ThemeId = 'overdrive'): void {
    if (!this.ctx || !this.musicGain) return;

    this.playKick(when, true);

    const finaleNotes = theme === 'winter' ? [45, 57, 60, 64, 69, 72] : [45, 57, 60, 64, 69];
    for (const [index, midiNote] of finaleNotes.entries()) {
      if (theme === 'winter' && index >= 3) {
        this.playBell(when + (index - 3) * 0.045, midiNote, 1.9, 0.08, true);
        continue;
      }
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      const freq = midiToHz(midiNote);

      osc.type = index === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, when);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3200, when);
      filter.frequency.exponentialRampToValueAtTime(650, when + 2.1);

      const peak = index === 0 ? 0.16 : 0.065;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(peak, when + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + 2.1);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      osc.start(when);
      osc.stop(when + 2.15);
    }

    if (theme === 'winter') {
      this.playSleighBell(when, true, 0.14);
      this.playSleighBell(when + 0.14, false, 0.09);
    }

    if (this.noiseBuffer) {
      const crash = this.ctx.createBufferSource();
      const highpass = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      crash.buffer = this.noiseBuffer;
      crash.loop = true;
      highpass.type = 'highpass';
      highpass.frequency.setValueAtTime(5200, when);
      highpass.frequency.exponentialRampToValueAtTime(2800, when + 1.8);

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(0.13, when + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + 1.8);

      crash.connect(highpass);
      highpass.connect(gain);
      gain.connect(this.musicGain);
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
    // Subtle micro-variation (+/- 5 cents) prevents repetitive "machine-gun" fatigue.
    const microDetune = (Math.random() - 0.5) * 10;
    const isPerfect = judgment === 'PERFECT';

    if (theme === 'winter') {
      // Soft crystalline ice-chime: clean sine + gentle harmonic glisten, low-passed smoothly.
      const chimeMidi = rootMidi + 12 + (isPerfect ? stepOffset : Math.min(stepOffset, 7));
      const baseHz = midiToHz(chimeMidi) * Math.pow(2, microDetune / 1200);

      const chimeFilter = this.ctx.createBiquadFilter();
      chimeFilter.type = 'lowpass';
      chimeFilter.frequency.value = isPerfect ? 3200 : 2500;
      chimeFilter.connect(this.sfxGain);

      const core = this.ctx.createOscillator();
      const coreGain = this.ctx.createGain();
      core.type = 'sine';
      core.frequency.setValueAtTime(baseHz, now);
      coreGain.gain.setValueAtTime(0.0001, now);
      coreGain.gain.linearRampToValueAtTime(isPerfect ? 0.16 : 0.12, now + 0.004);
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
      glintGain.gain.linearRampToValueAtTime(isPerfect ? 0.055 : 0.032, now + 0.003);
      glintGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);
      glint.connect(glintGain);
      glintGain.connect(chimeFilter);
      glint.start(now);
      glint.stop(now + 0.12);

      // Delicate frost crystal snap.
      if (this.noiseBuffer) {
        const frost = this.ctx.createBufferSource();
        const frostFilter = this.ctx.createBiquadFilter();
        const frostGain = this.ctx.createGain();
        frost.buffer = this.noiseBuffer;
        frostFilter.type = 'bandpass';
        frostFilter.frequency.setValueAtTime(3400, now);
        frostFilter.Q.value = 3.0;
        frostGain.gain.setValueAtTime(0.0001, now);
        frostGain.gain.linearRampToValueAtTime(isPerfect ? 0.055 : 0.035, now + 0.002);
        frostGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.035);
        frost.connect(frostFilter);
        frostFilter.connect(frostGain);
        frostGain.connect(this.sfxGain);
        frost.start(now);
        frost.stop(now + 0.04);
      }
      return;
    }

    // Overdrive: crisp, low-fatigue energy-slash / kinetic snap anchored to phrase chord root.
    const pluckMidi = rootMidi + (isPerfect ? 12 + (stepOffset === 12 ? 7 : stepOffset) : 7);
    const pluckHz = midiToHz(pluckMidi) * Math.pow(2, microDetune / 1200);

    // 1) Crisp filtered energy-slash noise transient (2500 Hz -> 1150 Hz).
    if (this.noiseBuffer) {
      const slash = this.ctx.createBufferSource();
      const slashFilter = this.ctx.createBiquadFilter();
      const slashGain = this.ctx.createGain();
      slash.buffer = this.noiseBuffer;
      slashFilter.type = 'bandpass';
      slashFilter.frequency.setValueAtTime(isPerfect ? 2550 : 2050, now);
      slashFilter.frequency.exponentialRampToValueAtTime(1150, now + 0.04);
      slashFilter.Q.value = 1.7;
      slashGain.gain.setValueAtTime(0.0001, now);
      slashGain.gain.linearRampToValueAtTime(isPerfect ? 0.14 : 0.095, now + 0.002);
      slashGain.gain.exponentialRampToValueAtTime(0.0008, now + (isPerfect ? 0.045 : 0.034));
      slash.connect(slashFilter);
      slashFilter.connect(slashGain);
      slashGain.connect(this.sfxGain);
      slash.start(now);
      slash.stop(now + 0.05);
    }

    // 2) Clean mid-register chord-root harmonic snap (never piercing).
    const toneFilter = this.ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.setValueAtTime(isPerfect ? 2600 : 1950, now);
    toneFilter.frequency.exponentialRampToValueAtTime(880, now + 0.1);
    toneFilter.connect(this.sfxGain);

    const osc = this.ctx.createOscillator();
    const toneGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pluckHz, now);
    osc.frequency.exponentialRampToValueAtTime(pluckHz * 1.015, now + 0.03);
    toneGain.gain.setValueAtTime(0.0001, now);
    toneGain.gain.linearRampToValueAtTime(isPerfect ? 0.16 : 0.12, now + 0.003);
    toneGain.gain.exponentialRampToValueAtTime(0.0008, now + (isPerfect ? 0.12 : 0.09));
    osc.connect(toneGain);
    toneGain.connect(toneFilter);
    osc.start(now);
    osc.stop(now + 0.13);

    // 3) Warm tactile low-mid punch on PERFECT parries.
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
