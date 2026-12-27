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
const OVERCLOCK_BEAT_SEC = 60 / 148;
const IDLE_BEAT_SEC = 60 / 88;
const OVERDRIVE_PHRASE_ROOTS = [57, 53, 60, 55]; // Am7, Fmaj7, Cmaj7, G7
const WINTER_PHRASE_ROOTS = [57, 55, 53, 52];    // Am, G, F, E (Carol of the Bells)
const OVERCLOCK_PHRASE_ROOTS = [57, 55, 53, 50]; // Am, G, F, Dm (148 BPM liquid-cyber DnB)

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface HoldChain {
  oscs: OscillatorNode[];
  sawLevel: GainNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

interface GameplayBusChain {
  root: GainNode;
  bassFilter: BiquadFilterNode;
  arpFilter: BiquadFilterNode;
  leadFilter: BiquadFilterNode;
  bellFilter: BiquadFilterNode;
  padFilter: BiquadFilterNode;
  delaySend: GainNode;
  // Dedicated 148 BPM Overclock liquid-cyber DnB buses (isolated from Overdrive & Winter)
  overclockSubBus: GainNode;
  overclockReeseFilter: BiquadFilterNode;
  overclockPadFilter: BiquadFilterNode;
  overclockPadDuck: GainNode;
  overclockLeadFilter: BiquadFilterNode;
  overclockDelaySend: GainNode;
  // Tracked internal nodes & gain nodes so resetGameplayBus() can break feedback loops cleanly.
  gainNodes: GainNode[];
  internalNodes: AudioNode[];
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private musicHighShelf: BiquadFilterNode | null = null;
  private musicCompressor: DynamicsCompressorNode | null = null;
  private sfxGain: GainNode | null = null;
  private sfxSoftener: BiquadFilterNode | null = null;
  private gameplay: GameplayBusChain | null = null;
  private stoppingHoldChains: Set<HoldChain> = new Set();
  // Active Overclock-only voice nodes so Pause -> IDLE/RESTART can hard-stop & disconnect every one.
  private overclockActiveSources: Set<AudioScheduledSourceNode> = new Set();
  private overclockActiveNodes: Set<AudioNode> = new Set();

  // Dual-edition IDLE BGM buses for seamless 350ms theme crossfades.
  private idleOverdriveGain: GainNode | null = null;
  private idleOverdriveArpFilter: BiquadFilterNode | null = null;
  private idleOverdriveDelaySend: GainNode | null = null;
  private idleWinterGain: GainNode | null = null;
  private idleWinterDelaySend: GainNode | null = null;
  private idleOverclockGain: GainNode | null = null;
  private idleOverclockArpFilter: BiquadFilterNode | null = null;
  private idleOverclockDelaySend: GainNode | null = null;
  private idleInternalNodes: AudioNode[] = [];

  private noiseBuffer: AudioBuffer | null = null;
  private startTime = 0;
  private muted = false;

  public init(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) throw new Error('Web Audio is not supported in this browser.');

      this.ctx = new AudioCtx();
      this.buildAudioGraph(this.ctx, this.muted ? 0 : MASTER_VOLUME, 1.0);

      const noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const noiseData = noise.getChannelData(0);
      for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
      this.noiseBuffer = noise;
    }

    return this.ctx;
  }

  /** Build the complete output graph (safe to call fresh after hard-disconnecting paused state). */
  private buildAudioGraph(
    ctx: AudioContext,
    initialMasterGain: number,
    initialGameplayGain: number,
  ): void {
    // Safety brickwall limiter on final output prevents any summed peak from clipping.
    const masterLimiter = ctx.createDynamicsCompressor();
    masterLimiter.threshold.value = -2;
    masterLimiter.knee.value = 4;
    masterLimiter.ratio.value = 12;
    masterLimiter.attack.value = 0.002;
    masterLimiter.release.value = 0.08;
    masterLimiter.connect(ctx.destination);
    this.masterLimiter = masterLimiter;

    const masterGain = ctx.createGain();
    masterGain.gain.value = initialMasterGain;
    masterGain.connect(masterLimiter);
    this.masterGain = masterGain;

    // Warm Master Music Chain:
    // musicGain -> highshelf (-5 dB @ 3200 Hz) -> glue compressor (-12 dB, 4:1, 5ms/150ms) -> masterGain
    const musicCompressor = ctx.createDynamicsCompressor();
    musicCompressor.threshold.value = -12;
    musicCompressor.knee.value = 10;
    musicCompressor.ratio.value = 4;
    musicCompressor.attack.value = 0.005;
    musicCompressor.release.value = 0.15;
    musicCompressor.connect(masterGain);
    this.musicCompressor = musicCompressor;

    const musicHighShelf = ctx.createBiquadFilter();
    musicHighShelf.type = 'highshelf';
    musicHighShelf.frequency.value = 3200;
    musicHighShelf.gain.value = -5.0;
    musicHighShelf.connect(musicCompressor);
    this.musicHighShelf = musicHighShelf;

    const musicGain = ctx.createGain();
    musicGain.gain.value = MUSIC_BUS_GAIN;
    musicGain.connect(musicHighShelf);
    this.musicGain = musicGain;

    // Build gameplay instrument chain (can be cleanly rebuilt on restart/menu to avoid ghost notes).
    this.gameplay = this.createGameplayChain(ctx, musicGain, initialGameplayGain);

    // Build dedicated dual-edition IDLE BGM buses feeding into musicGain.
    this.setupIdleBuses(ctx, musicGain);

    // Dedicated SFX bus with gentle softening lowpass so parries stay crisp without fatigue.
    this.createSfxChain(ctx, masterGain);
  }

  private createGameplayChain(
    ctx: AudioContext,
    destination: AudioNode,
    initialGain = 1.0,
  ): GameplayBusChain {
    const root = ctx.createGain();
    root.gain.value = initialGain;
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

    // --- Dedicated 148 BPM Overclock Liquid-Cyber DnB Sub-Chain ---
    // 148 BPM-synced damped stereo ping-pong delay for Overclock pads, arps & leads.
    const overclockDelaySend = ctx.createGain();
    overclockDelaySend.gain.value = 0.28;

    const ocDelayL = ctx.createDelay(1.0);
    ocDelayL.delayTime.value = OVERCLOCK_BEAT_SEC * 0.75; // dotted-eighth at 148 BPM
    const ocDelayR = ctx.createDelay(1.0);
    ocDelayR.delayTime.value = OVERCLOCK_BEAT_SEC * 1.0;  // quarter at 148 BPM

    const ocDampL = ctx.createBiquadFilter();
    ocDampL.type = 'lowpass';
    ocDampL.frequency.value = 1750;
    ocDampL.Q.value = 0.6;
    const ocDampR = ctx.createBiquadFilter();
    ocDampR.type = 'lowpass';
    ocDampR.frequency.value = 1550;
    ocDampR.Q.value = 0.6;

    const ocFbL = ctx.createGain();
    ocFbL.gain.value = 0.28;
    const ocFbR = ctx.createGain();
    ocFbR.gain.value = 0.28;

    const ocMerger = ctx.createChannelMerger(2);
    const ocReturn = ctx.createGain();
    ocReturn.gain.value = 0.48;

    overclockDelaySend.connect(ocDelayL);
    overclockDelaySend.connect(ocDelayR);
    ocDelayL.connect(ocDampL);
    ocDelayR.connect(ocDampR);
    ocDampL.connect(ocFbL);
    ocFbL.connect(ocDelayR);
    ocDampR.connect(ocFbR);
    ocFbR.connect(ocDelayL);
    ocDampL.connect(ocMerger, 0, 0);
    ocDampR.connect(ocMerger, 0, 1);
    ocMerger.connect(ocReturn);
    ocReturn.connect(root);

    // Pure warm sub-bass bus locked strictly under ~95 Hz (clean 32 Hz sub-rumble cut).
    const ocSubHp = ctx.createBiquadFilter();
    ocSubHp.type = 'highpass';
    ocSubHp.frequency.value = 32;
    ocSubHp.Q.value = 0.7;
    ocSubHp.connect(root);

    const ocSubLp = ctx.createBiquadFilter();
    ocSubLp.type = 'lowpass';
    ocSubLp.frequency.value = 98;
    ocSubLp.Q.value = 0.65;
    ocSubLp.connect(ocSubHp);

    const overclockSubBus = ctx.createGain();
    overclockSubBus.gain.value = 1.0;
    overclockSubBus.connect(ocSubLp);

    // Detuned Reese mid-bass bus (high-passed at 95 Hz so it never muddies the sub).
    const ocReeseHp = ctx.createBiquadFilter();
    ocReeseHp.type = 'highpass';
    ocReeseHp.frequency.value = 95;
    ocReeseHp.Q.value = 0.7;
    ocReeseHp.connect(root);

    const overclockReeseFilter = ctx.createBiquadFilter();
    overclockReeseFilter.type = 'lowpass';
    overclockReeseFilter.frequency.value = 380;
    overclockReeseFilter.Q.value = 1.35;
    overclockReeseFilter.connect(ocReeseHp);

    // Atmospheric dark pad bed with sidechain ducking node.
    const overclockPadDuck = ctx.createGain();
    overclockPadDuck.gain.value = 1.0;
    overclockPadDuck.connect(root);
    overclockPadDuck.connect(overclockDelaySend);

    const overclockPadFilter = ctx.createBiquadFilter();
    overclockPadFilter.type = 'lowpass';
    overclockPadFilter.frequency.value = 840;
    overclockPadFilter.Q.value = 0.6;
    overclockPadFilter.connect(overclockPadDuck);

    // Warm band-limited liquid-cyber lead bus (high-passed at 220 Hz to protect sub, capped under 1680 Hz).
    const ocLeadHp = ctx.createBiquadFilter();
    ocLeadHp.type = 'highpass';
    ocLeadHp.frequency.value = 220;
    ocLeadHp.Q.value = 0.65;
    ocLeadHp.connect(root);
    ocLeadHp.connect(overclockDelaySend);

    const overclockLeadFilter = ctx.createBiquadFilter();
    overclockLeadFilter.type = 'lowpass';
    overclockLeadFilter.frequency.value = 1680;
    overclockLeadFilter.Q.value = 0.65;
    overclockLeadFilter.connect(ocLeadHp);

    return {
      root,
      bassFilter,
      arpFilter,
      leadFilter,
      bellFilter,
      padFilter,
      delaySend,
      overclockSubBus,
      overclockReeseFilter,
      overclockPadFilter,
      overclockPadDuck,
      overclockLeadFilter,
      overclockDelaySend,
      gainNodes: [
        root,
        delaySend,
        fbL,
        fbR,
        ambienceReturn,
        overclockDelaySend,
        ocFbL,
        ocFbR,
        ocReturn,
        overclockSubBus,
        overclockPadDuck,
      ],
      internalNodes: [
        root,
        delaySend,
        delayL,
        delayR,
        dampL,
        dampR,
        fbL,
        fbR,
        stereoMerger,
        ambienceReturn,
        bassHighpass,
        bassFilter,
        arpFilter,
        leadFilter,
        bellFilter,
        padFilter,
        overclockDelaySend,
        ocDelayL,
        ocDelayR,
        ocDampL,
        ocDampR,
        ocFbL,
        ocFbR,
        ocMerger,
        ocReturn,
        ocSubHp,
        ocSubLp,
        overclockSubBus,
        ocReeseHp,
        overclockReeseFilter,
        overclockPadDuck,
        overclockPadFilter,
        ocLeadHp,
        overclockLeadFilter,
      ],
    };
  }

  private createSfxChain(ctx: AudioContext, destination: AudioNode): void {
    const sfxSoftener = ctx.createBiquadFilter();
    sfxSoftener.type = 'lowpass';
    sfxSoftener.frequency.value = 4800;
    sfxSoftener.Q.value = 0.5;
    sfxSoftener.connect(destination);

    const sfxGain = ctx.createGain();
    sfxGain.gain.value = SFX_BUS_GAIN;
    sfxGain.connect(sfxSoftener);
    this.sfxSoftener = sfxSoftener;
    this.sfxGain = sfxGain;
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

    // --- Overclock IDLE Bus (warm dark amber-violet breakbeat lounge, low-passed) ---
    const idleOverclockGain = ctx.createGain();
    idleOverclockGain.gain.value = 0;

    const idleOverclockTone = ctx.createBiquadFilter();
    idleOverclockTone.type = 'lowpass';
    idleOverclockTone.frequency.value = 1280;
    idleOverclockTone.Q.value = 0.6;
    idleOverclockGain.connect(idleOverclockTone);
    idleOverclockTone.connect(destination);

    const idleOverclockArpFilter = ctx.createBiquadFilter();
    idleOverclockArpFilter.type = 'lowpass';
    idleOverclockArpFilter.frequency.value = 1040;
    idleOverclockArpFilter.Q.value = 0.75;
    idleOverclockArpFilter.connect(idleOverclockGain);

    const ocDelaySend = ctx.createGain();
    ocDelaySend.gain.value = 0.36;
    const ocDelayL = ctx.createDelay(1.2);
    ocDelayL.delayTime.value = IDLE_BEAT_SEC * 0.5;
    const ocDelayR = ctx.createDelay(1.2);
    ocDelayR.delayTime.value = IDLE_BEAT_SEC * 0.75;
    const ocDampL = ctx.createBiquadFilter();
    ocDampL.type = 'lowpass';
    ocDampL.frequency.value = 1100;
    const ocDampR = ctx.createBiquadFilter();
    ocDampR.type = 'lowpass';
    ocDampR.frequency.value = 980;
    const ocFbL = ctx.createGain();
    ocFbL.gain.value = 0.28;
    const ocFbR = ctx.createGain();
    ocFbR.gain.value = 0.28;
    const ocMerger = ctx.createChannelMerger(2);
    const ocReturn = ctx.createGain();
    ocReturn.gain.value = 0.54;

    ocDelaySend.connect(ocDelayL);
    ocDelaySend.connect(ocDelayR);
    ocDelayL.connect(ocDampL);
    ocDelayR.connect(ocDampR);
    ocDampL.connect(ocFbL);
    ocFbL.connect(ocDelayR);
    ocDampR.connect(ocFbR);
    ocFbR.connect(ocDelayL);
    ocDampL.connect(ocMerger, 0, 0);
    ocDampR.connect(ocMerger, 0, 1);
    ocMerger.connect(ocReturn);
    ocReturn.connect(idleOverclockGain);

    this.idleOverclockGain = idleOverclockGain;
    this.idleOverclockArpFilter = idleOverclockArpFilter;
    this.idleOverclockDelaySend = ocDelaySend;

    this.idleInternalNodes = [
      idleOverdriveGain,
      idleOverdriveTone,
      idleOverdriveArpFilter,
      odDelaySend,
      odDelayL,
      odDelayR,
      odDampL,
      odDampR,
      odFbL,
      odFbR,
      odMerger,
      odReturn,
      idleWinterGain,
      idleWinterTone,
      wDelaySend,
      wDelayL,
      wDelayR,
      wDampL,
      wDampR,
      wFbL,
      wFbR,
      wMerger,
      wReturn,
      idleOverclockGain,
      idleOverclockTone,
      idleOverclockArpFilter,
      ocDelaySend,
      ocDelayL,
      ocDelayR,
      ocDampL,
      ocDampR,
      ocFbL,
      ocFbR,
      ocMerger,
      ocReturn,
    ];
  }

  private trackOverclockVoice(sources: AudioScheduledSourceNode[], nodes: AudioNode[]): void {
    for (const source of sources) this.overclockActiveSources.add(source);
    for (const node of nodes) this.overclockActiveNodes.add(node);
    const anchor = sources[sources.length - 1];
    if (!anchor) return;
    anchor.onended = () => {
      for (const source of sources) {
        source.onended = null;
        this.overclockActiveSources.delete(source);
        try {
          source.disconnect();
        } catch {
          // Already disconnected
        }
      }
      for (const node of nodes) {
        this.overclockActiveNodes.delete(node);
        try {
          node.disconnect();
        } catch {
          // Already disconnected
        }
      }
    };
  }

  private stopAllOverclockVoices(now: number): void {
    for (const source of this.overclockActiveSources) {
      source.onended = null;
      try {
        source.stop(now);
      } catch {
        // Already stopped or never started
      }
      try {
        source.disconnect();
      } catch {
        // Already disconnected
      }
    }
    this.overclockActiveSources.clear();
    for (const node of this.overclockActiveNodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
    this.overclockActiveNodes.clear();
  }

  /** Disconnects the active gameplay bus and all internal FX nodes without creating a replacement. */
  private teardownGameplayBus(now: number): void {
    this.stopAllOverclockVoices(now);
    if (!this.gameplay) return;
    const oldChain = this.gameplay;
    this.gameplay = null;

    // Sever root from musicGain first so zero samples/tails can escape during teardown.
    try {
      oldChain.root.disconnect();
    } catch {
      // Ignore already-disconnected node
    }
    for (const gainNode of oldChain.gainNodes) {
      try {
        gainNode.gain.cancelScheduledValues(now);
        gainNode.gain.setValueAtTime(0, now);
      } catch {
        // Ignore invalid/closed param state
      }
    }
    for (const filter of [
      oldChain.bassFilter,
      oldChain.arpFilter,
      oldChain.leadFilter,
      oldChain.bellFilter,
      oldChain.padFilter,
      oldChain.overclockReeseFilter,
      oldChain.overclockPadFilter,
      oldChain.overclockLeadFilter,
    ]) {
      try {
        filter.frequency.cancelScheduledValues(now);
      } catch {
        // Ignore invalid/closed param state
      }
    }
    for (const node of oldChain.internalNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected node
      }
    }
  }

  /** Cleanly detaches any in-flight gameplay notes/delay tails and installs a fresh gameplay bus. */
  public resetGameplayBus(initialGain = 1.0): void {
    if (!this.ctx || !this.musicGain) return;
    this.teardownGameplayBus(this.ctx.currentTime);
    this.gameplay = this.createGameplayChain(this.ctx, this.musicGain, initialGain);
  }

  /** Physically disconnects every bus, FX loop, and DynamicsCompressor so no frozen buffer can flush. */
  private teardownAllBuses(now: number): void {
    this.stopHoldChargeImmediate(true);
    this.teardownGameplayBus(now);

    for (const node of [
      this.sfxGain,
      this.sfxSoftener,
      this.musicGain,
      this.musicHighShelf,
      this.musicCompressor,
      this.masterGain,
      this.masterLimiter,
    ]) {
      if (!node) continue;
      if (node instanceof GainNode) {
        try {
          node.gain.cancelScheduledValues(now);
          node.gain.setValueAtTime(0, now);
        } catch {
          // Ignore invalid/closed param state
        }
      }
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected node
      }
    }
    this.sfxGain = null;
    this.sfxSoftener = null;
    this.musicGain = null;
    this.musicHighShelf = null;
    this.musicCompressor = null;
    this.masterGain = null;
    this.masterLimiter = null;

    for (const node of this.idleInternalNodes) {
      if (node instanceof GainNode) {
        try {
          node.gain.cancelScheduledValues(now);
          node.gain.setValueAtTime(0, now);
        } catch {
          // Ignore invalid/closed param state
        }
      }
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected node
      }
    }
    this.idleInternalNodes = [];
    this.idleOverdriveGain = null;
    this.idleOverdriveArpFilter = null;
    this.idleOverdriveDelaySend = null;
    this.idleWinterGain = null;
    this.idleWinterDelaySend = null;
    this.idleOverclockGain = null;
    this.idleOverclockArpFilter = null;
    this.idleOverclockDelaySend = null;
  }

  /** Smoothly fades out the active gameplay bus so resolving finale tails melt cleanly into IDLE BGM. */
  public fadeOutGameplay(startWhen: number, durationSec: number): void {
    if (!this.ctx || !this.gameplay) return;
    const gain = this.gameplay.root.gain;
    const dur = Math.max(0.15, durationSec);
    gain.cancelScheduledValues(startWhen);
    gain.setValueAtTime(1.0, startWhen);
    gain.exponentialRampToValueAtTime(0.0008, startWhen + dur);
    gain.linearRampToValueAtTime(0, startWhen + dur + 0.05);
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
    this.flushStoppingHoldChains();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.syncMasterMuteImmediate();
  }

  /** Cleanly stops paused/active gameplay audio before resuming AudioContext for lobby/restart. */
  public async abortGameplayAndResume(): Promise<void> {
    const ctx = this.init();
    const wasSuspended = ctx.state === 'suspended';
    const now = ctx.currentTime;

    // 1) Hard-disconnect the entire graph (gameplayBus, Overclock voices, holdChain, delay loops,
    //    idle buses, sfxGain, musicCompressor, and masterLimiter) BEFORE ctx.resume() so NO frozen
    //    compressor lookahead buffer or residual sample can ever discharge into ctx.destination.
    this.teardownAllBuses(now);

    // 2) Reinstall a brand-new clean graph with masterGain = 0 and gameplayBus = 0 (silent).
    this.buildAudioGraph(ctx, 0, 0);

    // 3) Wake AudioContext silently, then fade masterGain smoothly back in over ~35ms once running.
    if (wasSuspended) {
      await ctx.resume();
    }
    if (this.masterGain) {
      const wakeNow = ctx.currentTime;
      const target = this.muted ? 0 : MASTER_VOLUME;
      this.masterGain.gain.cancelScheduledValues(wakeNow);
      this.masterGain.gain.setValueAtTime(0, wakeNow);
      if (target > 0) {
        this.masterGain.gain.linearRampToValueAtTime(target, wakeNow + 0.035);
      }
    }
  }

  /** Smoothly crossfade IDLE BGM buses (300-400ms on theme switch, 40-80ms on lobby wake, 150ms fade-out). */
  public setIdleMix(activeTheme: ThemeId | null, fadeSec = 0.35): void {
    if (!this.ctx || !this.idleOverdriveGain || !this.idleWinterGain || !this.idleOverclockGain) return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.02, fadeSec);
    const odTarget = activeTheme === 'overdrive' ? IDLE_BUS_TARGET_GAIN : 0;
    const wTarget = activeTheme === 'winter' ? IDLE_BUS_TARGET_GAIN : 0;
    const ocTarget = activeTheme === 'overclock' ? IDLE_BUS_TARGET_GAIN : 0;

    const pairs: Array<[GainNode, number]> = [
      [this.idleOverdriveGain, odTarget],
      [this.idleWinterGain, wTarget],
      [this.idleOverclockGain, ocTarget],
    ];
    const isRunning = this.ctx.state === 'running';
    for (const [node, target] of pairs) {
      const param = node.gain;
      param.cancelScheduledValues(now);
      if (!isRunning) {
        param.setValueAtTime(0, now);
        continue;
      }
      const startVal = param.value <= 0.0001 ? 0 : param.value;
      param.setValueAtTime(startVal, now);
      param.linearRampToValueAtTime(target, now + dur);
    }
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

  public playIdleOverclockPad(when: number, midiNotes: number[], duration: number): void {
    if (!this.ctx || !this.idleOverclockGain) return;
    for (const midiNote of midiNotes) {
      const freq = midiToHz(midiNote);
      const oscA = this.ctx.createOscillator();
      const oscB = this.ctx.createOscillator();
      const sawTrim = this.ctx.createGain();
      const gain = this.ctx.createGain();

      oscA.type = 'triangle';
      oscA.frequency.setValueAtTime(freq, when);
      oscB.type = 'sawtooth';
      oscB.frequency.setValueAtTime(freq * 1.004, when);
      sawTrim.gain.value = 0.22;

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(0.048, when + Math.min(0.4, duration * 0.22));
      gain.gain.setValueAtTime(0.042, when + duration * 0.68);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

      oscA.connect(gain);
      oscB.connect(sawTrim);
      sawTrim.connect(gain);
      gain.connect(this.idleOverclockGain);

      oscA.start(when);
      oscB.start(when);
      oscA.stop(when + duration + 0.05);
      oscB.stop(when + duration + 0.05);
    }
  }

  public playIdleOverclockSub(when: number, midiNote: number, duration: number): void {
    if (!this.ctx || !this.idleOverclockGain) return;
    const freq = midiToHz(midiNote);
    const sub = this.ctx.createOscillator();
    const reese = this.ctx.createOscillator();
    const reeseTrim = this.ctx.createGain();
    const gain = this.ctx.createGain();

    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, when);
    reese.type = 'triangle';
    reese.frequency.setValueAtTime(freq * 2.005, when);
    reeseTrim.gain.value = 0.26;

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.17, when + 0.04);
    gain.gain.linearRampToValueAtTime(0.11, when + duration * 0.6);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    sub.connect(gain);
    reese.connect(reeseTrim);
    reeseTrim.connect(gain);
    gain.connect(this.idleOverclockGain);

    sub.start(when);
    reese.start(when);
    sub.stop(when + duration + 0.04);
    reese.stop(when + duration + 0.04);
  }

  public playIdleOverclockArp(when: number, midiNote: number, duration: number, volume = 0.05): void {
    if (!this.ctx || !this.idleOverclockArpFilter || !this.idleOverclockDelaySend) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToHz(midiNote), when);

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(volume, when + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    osc.connect(gain);
    gain.connect(this.idleOverclockArpFilter);
    gain.connect(this.idleOverclockDelaySend);

    osc.start(when);
    osc.stop(when + duration + 0.03);
  }

  // =========================================================================
  // GAMEPLAY SYNTH VOICES (Warm, punchy, de-harshed across all 3 acts)
  // =========================================================================

  /** Clean A-minor triad cue routed to SFX bus so it blends smoothly into Bar 0. */
  public playStartCue(when: number, theme: ThemeId = 'overdrive'): void {
    if (!this.ctx || !this.sfxGain) return;
    const notes = theme === 'winter'
      ? [72, 71, 72, 69]
      : theme === 'overclock'
        ? [69, 72, 74, 76]
        : [69, 72, 76];
    const spacing = theme === 'winter' ? 0.068 : theme === 'overclock' ? 0.056 : 0.075;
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

  /** Crisp, warm-bodied DnB / breakbeat snare for the 148 BPM Overclock arrangement. */
  public playBreakSnare(when: number, volume = 0.22, ghost = false): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;
    const peak = volume * (ghost ? 0.42 : 1);
    const dur = ghost ? 0.065 : 0.125;

    const noise = this.ctx.createBufferSource();
    const bandpass = this.ctx.createBiquadFilter();
    const nGain = this.ctx.createGain();
    noise.buffer = this.noiseBuffer;
    bandpass.type = 'bandpass';
    bandpass.frequency.value = ghost ? 1900 : 2150;
    bandpass.Q.value = ghost ? 1.4 : 0.95;

    nGain.gain.setValueAtTime(0.0001, when);
    nGain.gain.linearRampToValueAtTime(peak * 0.72, when + 0.003);
    nGain.gain.exponentialRampToValueAtTime(0.001, when + dur);

    noise.connect(bandpass);
    bandpass.connect(nGain);
    nGain.connect(this.gameplay.root);
    noise.start(when);
    noise.stop(when + dur + 0.015);

    const body = this.ctx.createOscillator();
    const bGain = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(ghost ? 240 : 225, when);
    body.frequency.exponentialRampToValueAtTime(ghost ? 150 : 128, when + 0.065);

    bGain.gain.setValueAtTime(0.0001, when);
    bGain.gain.linearRampToValueAtTime(peak * 0.75, when + 0.003);
    bGain.gain.exponentialRampToValueAtTime(0.001, when + (ghost ? 0.055 : 0.095));

    body.connect(bGain);
    bGain.connect(this.gameplay.root);
    body.start(when);
    body.stop(when + 0.105);
  }

  // =========================================================================
  // OVERCLOCK (148 BPM LIQUID-CYBER DNB) DEDICATED SYNTH & PERCUSSION VOICES
  // =========================================================================

  /** Rhythmic sidechain duck on the Overclock atmospheric pad bed. */
  public duckOverclockPad(when: number, depth = 0.34, releaseSec = 0.15): void {
    if (!this.ctx || !this.gameplay) return;
    const gain = this.gameplay.overclockPadDuck.gain;
    gain.cancelScheduledValues(when);
    gain.setValueAtTime(1.0, when);
    gain.linearRampToValueAtTime(depth, when + 0.008);
    gain.exponentialRampToValueAtTime(1.0, when + releaseSec);
  }

  /** Smoothly sweep Overclock Reese bass & pad filters across Escalation & Clutch. */
  public setOverclockFilterProfile(reeseHz: number, padHz: number, when: number, tc = 0.12): void {
    if (!this.ctx || !this.gameplay) return;
    this.gameplay.overclockReeseFilter.frequency.setTargetAtTime(reeseHz, when, tc);
    this.gameplay.overclockPadFilter.frequency.setTargetAtTime(padHz, when, tc);
  }

  /** Tight, punchy 148 BPM DnB kick with fast low-end decay and automatic pad sidechain. */
  public playOverclockKick(when: number, velocity = 1.0, isClutch = false): void {
    if (!this.ctx || !this.gameplay) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isClutch ? 178 : 162, when);
    osc.frequency.exponentialRampToValueAtTime(48, when + 0.095);

    const peak = (isClutch ? 0.72 : 0.6) * velocity;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.165);

    osc.connect(gain);
    gain.connect(this.gameplay.root);
    this.trackOverclockVoice([osc], [gain]);
    osc.start(when);
    osc.stop(when + 0.175);

    // Warm punch transient (low-mid beater knock) cuts cleanly at 148 BPM.
    const beater = this.ctx.createOscillator();
    const beaterGain = this.ctx.createGain();
    beater.type = 'triangle';
    beater.frequency.setValueAtTime(260, when);
    beater.frequency.exponentialRampToValueAtTime(92, when + 0.032);
    beaterGain.gain.setValueAtTime(0.0001, when);
    beaterGain.gain.linearRampToValueAtTime((isClutch ? 0.24 : 0.16) * velocity, when + 0.002);
    beaterGain.gain.exponentialRampToValueAtTime(0.001, when + 0.04);
    beater.connect(beaterGain);
    beaterGain.connect(this.gameplay.root);
    this.trackOverclockVoice([beater], [beaterGain]);
    beater.start(when);
    beater.stop(when + 0.048);

    if (velocity >= 0.7) {
      this.duckOverclockPad(when, isClutch ? 0.26 : 0.36, 0.145);
    }
  }

  /** Layered 2-step DnB snare (punchy 200Hz chest body + crisp filtered crack + ghost mode). */
  public playOverclockSnare(when: number, velocity = 1.0, ghost = false, pitchMul = 1.0): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;
    const peak = (ghost ? 0.11 : 0.27) * velocity;
    const dur = ghost ? 0.052 : 0.125;

    // 1) Crisp mid-range snare rattle
    const noise = this.ctx.createBufferSource();
    const bp = this.ctx.createBiquadFilter();
    const nGain = this.ctx.createGain();
    noise.buffer = this.noiseBuffer;
    bp.type = 'bandpass';
    bp.frequency.value = (ghost ? 2150 : 1950) * pitchMul;
    bp.Q.value = ghost ? 1.55 : 0.9;

    nGain.gain.setValueAtTime(0.0001, when);
    nGain.gain.linearRampToValueAtTime(peak * 0.72, when + 0.0025);
    nGain.gain.exponentialRampToValueAtTime(0.0008, when + dur);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.gameplay.root);
    this.trackOverclockVoice([noise], [bp, nGain]);
    noise.start(when);
    noise.stop(when + dur + 0.012);

    // 2) Subtle upper-mid snap layer on primary snares (kept warm below 3.4 kHz)
    if (!ghost) {
      const snap = this.ctx.createBufferSource();
      const snapBp = this.ctx.createBiquadFilter();
      const sGain = this.ctx.createGain();
      snap.buffer = this.noiseBuffer;
      snapBp.type = 'bandpass';
      snapBp.frequency.value = 3150 * pitchMul;
      snapBp.Q.value = 1.35;
      sGain.gain.setValueAtTime(0.0001, when);
      sGain.gain.linearRampToValueAtTime(peak * 0.36, when + 0.002);
      sGain.gain.exponentialRampToValueAtTime(0.0008, when + 0.068);
      snap.connect(snapBp);
      snapBp.connect(sGain);
      sGain.connect(this.gameplay.root);
      this.trackOverclockVoice([snap], [snapBp, sGain]);
      snap.start(when);
      snap.stop(when + 0.075);
    }

    // 3) Punchy 220Hz -> 138Hz drum shell body
    const body = this.ctx.createOscillator();
    const bGain = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime((ghost ? 255 : 235) * pitchMul, when);
    body.frequency.exponentialRampToValueAtTime((ghost ? 168 : 138) * pitchMul, when + 0.055);
    bGain.gain.setValueAtTime(0.0001, when);
    bGain.gain.linearRampToValueAtTime(peak * (ghost ? 0.62 : 0.88), when + 0.0025);
    bGain.gain.exponentialRampToValueAtTime(0.0008, when + (ghost ? 0.048 : 0.088));
    body.connect(bGain);
    bGain.connect(this.gameplay.root);
    this.trackOverclockVoice([body], [bGain]);
    body.start(when);
    body.stop(when + 0.095);

    if (!ghost && velocity >= 0.72) {
      this.duckOverclockPad(when, 0.56, 0.1);
    }
  }

  /** Rolling 16th-note filtered DnB hi-hat & percussive top-hat groove with velocity shaping. */
  public playOverclockHat(when: number, velocity: number, open = false, topHat = false): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    const hp = this.ctx.createBiquadFilter();
    const bp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    src.buffer = this.noiseBuffer;
    hp.type = 'highpass';
    hp.frequency.value = topHat ? 5800 : 4800;
    bp.type = 'bandpass';
    bp.frequency.value = topHat ? 7600 : open ? 6500 : 6100;
    bp.Q.value = topHat ? 1.8 : 1.25;

    const peak = (topHat ? 0.058 : open ? 0.068 : 0.062) * velocity;
    const dur = open ? 0.092 : topHat ? 0.026 : 0.036;

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.0025);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + dur);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(gain);
    gain.connect(this.gameplay.root);
    this.trackOverclockVoice([src], [hp, bp, gain]);
    src.start(when);
    src.stop(when + dur + 0.01);
  }

  /** Deep warm sine/triangle Sub-Bass locked strictly under ~90 Hz with smooth pitch glide. */
  public playOverclockSub(
    when: number,
    fromMidi: number,
    toMidi: number,
    duration: number,
    velocity = 1.0,
  ): void {
    if (!this.ctx || !this.gameplay) return;
    const startHz = midiToHz(fromMidi);
    const targetHz = midiToHz(toMidi);

    const sine = this.ctx.createOscillator();
    const tri = this.ctx.createOscillator();
    const triTrim = this.ctx.createGain();
    const gain = this.ctx.createGain();

    sine.type = 'sine';
    sine.frequency.setValueAtTime(startHz, when);
    tri.type = 'triangle';
    tri.frequency.setValueAtTime(startHz, when);
    triTrim.gain.value = 0.24;

    if (fromMidi !== toMidi) {
      sine.frequency.exponentialRampToValueAtTime(targetHz, when + Math.min(0.075, duration * 0.35));
      tri.frequency.exponentialRampToValueAtTime(targetHz, when + Math.min(0.075, duration * 0.35));
    }

    const peak = 0.34 * velocity;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.012);
    gain.gain.setValueAtTime(peak * 0.86, when + Math.max(0.03, duration * 0.72));
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    sine.connect(gain);
    tri.connect(triTrim);
    triTrim.connect(gain);
    gain.connect(this.gameplay.overclockSubBus);
    this.trackOverclockVoice([sine, tri], [triTrim, gain]);

    sine.start(when);
    tri.start(when);
    sine.stop(when + duration + 0.025);
    tri.stop(when + duration + 0.025);
  }

  /** Gently detuned, low-pass filtered Reese mid-bass that glides smoothly across the 4-bar progression. */
  public playOverclockReese(
    when: number,
    fromMidi: number,
    toMidi: number,
    duration: number,
    velocity = 1.0,
  ): void {
    if (!this.ctx || !this.gameplay) return;
    const startHz = midiToHz(fromMidi);
    const targetHz = midiToHz(toMidi);
    const glideTime = Math.min(0.085, duration * 0.32);

    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    const warmTri = this.ctx.createOscillator();
    const sawGain = this.ctx.createGain();
    const gain = this.ctx.createGain();

    oscA.type = 'sawtooth';
    oscB.type = 'sawtooth';
    warmTri.type = 'triangle';

    // Gentle ±10 cents Reese chorus movement
    oscA.frequency.setValueAtTime(startHz * 0.9942, when);
    oscB.frequency.setValueAtTime(startHz * 1.0058, when);
    warmTri.frequency.setValueAtTime(startHz, when);

    if (fromMidi !== toMidi) {
      oscA.frequency.exponentialRampToValueAtTime(targetHz * 0.9942, when + glideTime);
      oscB.frequency.exponentialRampToValueAtTime(targetHz * 1.0058, when + glideTime);
      warmTri.frequency.exponentialRampToValueAtTime(targetHz, when + glideTime);
    }

    sawGain.gain.value = 0.42;
    const peak = 0.165 * velocity;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.018);
    gain.gain.setValueAtTime(peak * 0.82, when + Math.max(0.04, duration * 0.72));
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    oscA.connect(sawGain);
    oscB.connect(sawGain);
    sawGain.connect(gain);
    warmTri.connect(gain);
    gain.connect(this.gameplay.overclockReeseFilter);
    this.trackOverclockVoice([oscA, oscB, warmTri], [sawGain, gain]);

    oscA.start(when);
    oscB.start(when);
    warmTri.start(when);
    oscA.stop(when + duration + 0.03);
    oscB.stop(when + duration + 0.03);
    warmTri.stop(when + duration + 0.03);
  }

  /** Dark detuned stereo pad chord bed (heavily low-passed & sidechain-ducked by kick/snare). */
  public playOverclockPad(when: number, midiNotes: number[], duration: number, intensity = 1.0): void {
    if (!this.ctx || !this.gameplay) return;
    const perNote = 0.032 * intensity;
    const attack = Math.min(0.28, duration * 0.22);

    for (const [idx, midi] of midiNotes.entries()) {
      const freq = midiToHz(midi);
      const tri = this.ctx.createOscillator();
      const saw = this.ctx.createOscillator();
      const sawTrim = this.ctx.createGain();
      const gain = this.ctx.createGain();

      tri.type = 'triangle';
      tri.frequency.setValueAtTime(freq * (idx % 2 === 0 ? 1.003 : 0.997), when);
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(freq * (idx % 2 === 0 ? 0.9955 : 1.0045), when);
      sawTrim.gain.value = 0.24;

      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(perNote, when + attack);
      gain.gain.setValueAtTime(perNote * 0.85, when + duration * 0.74);
      gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

      tri.connect(gain);
      saw.connect(sawTrim);
      sawTrim.connect(gain);
      gain.connect(this.gameplay.overclockPadFilter);
      this.trackOverclockVoice([tri, saw], [sawTrim, gain]);

      tri.start(when);
      saw.start(when);
      tri.stop(when + duration + 0.04);
      saw.stop(when + duration + 0.04);
    }
  }

  /** Warm liquid-cyber Rhodes/pluck motif & counter-arpeggio routed to 148 BPM stereo delay. */
  public playOverclockPluck(when: number, midiNote: number, duration: number, velocity = 0.06): void {
    if (!this.ctx || !this.gameplay) return;
    const freq = midiToHz(midiNote);
    const body = this.ctx.createOscillator();
    const shimmer = this.ctx.createOscillator();
    const shimmerTrim = this.ctx.createGain();
    const voiceFilter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    body.type = 'triangle';
    body.frequency.setValueAtTime(freq, when);
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(freq * 2, when);
    shimmerTrim.gain.value = 0.22;

    voiceFilter.type = 'lowpass';
    voiceFilter.frequency.setValueAtTime(1950, when);
    voiceFilter.frequency.exponentialRampToValueAtTime(780, when + Math.max(0.08, duration));
    voiceFilter.Q.value = 0.85;

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(velocity, when + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration);

    body.connect(voiceFilter);
    shimmer.connect(shimmerTrim);
    shimmerTrim.connect(voiceFilter);
    voiceFilter.connect(gain);
    gain.connect(this.gameplay.root);
    gain.connect(this.gameplay.overclockDelaySend);
    this.trackOverclockVoice([body, shimmer], [shimmerTrim, voiceFilter, gain]);

    body.start(when);
    shimmer.start(when);
    body.stop(when + duration + 0.025);
    shimmer.stop(when + duration + 0.025);
  }

  /** Short pitched breakbeat percussion/tom fill accent for 4-bar & 8-bar Overclock turnarounds. */
  public playOverclockPercAccent(when: number, startHz: number, velocity = 0.85): void {
    if (!this.ctx || !this.gameplay) return;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(startHz, when);
    osc.frequency.exponentialRampToValueAtTime(Math.max(82, startHz * 0.56), when + 0.085);

    lp.type = 'lowpass';
    lp.frequency.value = 1350;
    lp.Q.value = 0.8;

    const peak = 0.2 * velocity;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0008, when + 0.11);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.gameplay.root);
    this.trackOverclockVoice([osc], [lp, gain]);
    osc.start(when);
    osc.stop(when + 0.12);

    if (this.noiseBuffer) {
      const rim = this.ctx.createBufferSource();
      const bp = this.ctx.createBiquadFilter();
      const rGain = this.ctx.createGain();
      rim.buffer = this.noiseBuffer;
      bp.type = 'bandpass';
      bp.frequency.value = 1750;
      bp.Q.value = 2.0;
      rGain.gain.setValueAtTime(0.0001, when);
      rGain.gain.linearRampToValueAtTime(0.075 * velocity, when + 0.002);
      rGain.gain.exponentialRampToValueAtTime(0.0008, when + 0.032);
      rim.connect(bp);
      bp.connect(rGain);
      rGain.connect(this.gameplay.root);
      this.trackOverclockVoice([rim], [bp, rGain]);
      rim.start(when);
      rim.stop(when + 0.04);
    }
  }

  /** Warm, fuller band-limited poly-lead for Overclock Clutch x3 (lush & smooth inside the limiter). */
  public playOverclockLead(
    when: number,
    fromMidi: number,
    toMidi: number,
    duration: number,
    velocity = 0.085,
  ): void {
    if (!this.ctx || !this.gameplay) return;
    const startHz = midiToHz(fromMidi);
    const targetHz = midiToHz(toMidi);
    const glide = Math.min(0.045, duration * 0.28);

    const triA = this.ctx.createOscillator();
    const triB = this.ctx.createOscillator();
    const subTone = this.ctx.createOscillator();
    const warmSaw = this.ctx.createOscillator();
    const triGain = this.ctx.createGain();
    const subTrim = this.ctx.createGain();
    const sawTrim = this.ctx.createGain();
    const voiceFilter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    triA.type = 'triangle';
    triB.type = 'triangle';
    subTone.type = 'sine';
    warmSaw.type = 'sawtooth';

    // Gentle ±6 cents analog chorus spread on dual warm triangles + solid octave-below sine anchor.
    triA.frequency.setValueAtTime(startHz * 0.9965, when);
    triB.frequency.setValueAtTime(startHz * 1.0035, when);
    subTone.frequency.setValueAtTime(startHz * 0.5, when);
    warmSaw.frequency.setValueAtTime(startHz * 1.0018, when);

    if (fromMidi !== toMidi) {
      triA.frequency.exponentialRampToValueAtTime(targetHz * 0.9965, when + glide);
      triB.frequency.exponentialRampToValueAtTime(targetHz * 1.0035, when + glide);
      subTone.frequency.exponentialRampToValueAtTime(targetHz * 0.5, when + glide);
      warmSaw.frequency.exponentialRampToValueAtTime(targetHz * 1.0018, when + glide);
    }

    triGain.gain.value = 0.58;
    subTrim.gain.value = 0.38;
    sawTrim.gain.value = 0.18;

    voiceFilter.type = 'lowpass';
    voiceFilter.frequency.setValueAtTime(1680, when);
    voiceFilter.frequency.exponentialRampToValueAtTime(860, when + Math.max(0.14, duration));
    voiceFilter.Q.value = 0.65;

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(velocity, when + 0.014);
    gain.gain.linearRampToValueAtTime(velocity * 0.78, when + Math.min(0.11, duration * 0.52));
    gain.gain.exponentialRampToValueAtTime(0.0008, when + duration + 0.04);

    triA.connect(triGain);
    triB.connect(triGain);
    triGain.connect(voiceFilter);
    subTone.connect(subTrim);
    subTrim.connect(voiceFilter);
    warmSaw.connect(sawTrim);
    sawTrim.connect(voiceFilter);
    voiceFilter.connect(gain);
    gain.connect(this.gameplay.overclockLeadFilter);
    this.trackOverclockVoice(
      [triA, triB, subTone, warmSaw],
      [triGain, subTrim, sawTrim, voiceFilter, gain],
    );

    triA.start(when);
    triB.start(when);
    subTone.start(when);
    warmSaw.start(when);
    triA.stop(when + duration + 0.07);
    triB.stop(when + duration + 0.07);
    subTone.stop(when + duration + 0.07);
    warmSaw.stop(when + duration + 0.07);
  }

  /** Clean 1-bar build-up filtered noise sweep + warm rising harmonic lift into the 45s Clutch drop. */
  public playOverclockBuildSweep(when: number, duration: number, intensity = 1.0): void {
    if (!this.ctx || !this.gameplay || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    const bp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    bp.type = 'bandpass';
    bp.Q.value = 1.55;
    bp.frequency.setValueAtTime(240, when);
    bp.frequency.exponentialRampToValueAtTime(3100, when + duration);

    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.175 * intensity, when + duration * 0.94);
    gain.gain.linearRampToValueAtTime(0.0008, when + duration);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.gameplay.root);
    this.trackOverclockVoice([src], [bp, gain]);
    src.start(when);
    src.stop(when + duration + 0.02);

    // Rising octave + fifth warm tension lift (stays smoothly band-limited under 1850 Hz)
    for (const [idx, [startMidi, endMidi]] of [[57, 69], [64, 76]].entries()) {
      const riser = this.ctx.createOscillator();
      const rFilter = this.ctx.createBiquadFilter();
      const rGain = this.ctx.createGain();
      riser.type = 'triangle';
      riser.frequency.setValueAtTime(midiToHz(startMidi), when);
      riser.frequency.exponentialRampToValueAtTime(midiToHz(endMidi), when + duration);
      rFilter.type = 'lowpass';
      rFilter.frequency.setValueAtTime(760, when);
      rFilter.frequency.exponentialRampToValueAtTime(1820, when + duration);
      rGain.gain.setValueAtTime(0.0001, when);
      rGain.gain.linearRampToValueAtTime((idx === 0 ? 0.062 : 0.036) * intensity, when + duration * 0.92);
      rGain.gain.linearRampToValueAtTime(0.0008, when + duration);

      riser.connect(rFilter);
      rFilter.connect(rGain);
      rGain.connect(this.gameplay.overclockDelaySend);
      rGain.connect(this.gameplay.root);
      this.trackOverclockVoice([riser], [rFilter, rGain]);
      riser.start(when);
      riser.stop(when + duration + 0.02);
    }
  }

  /** Real impact crash + deep sub-bass drop right at 45.0s for a massive Clutch x3 transition. */
  public playOverclockImpactCrash(when: number): void {
    if (!this.ctx || !this.gameplay) return;

    // 1) Deep sub-bass drop boom (128 Hz -> 38 Hz locked in the clean sub bus)
    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(128, when);
    boom.frequency.exponentialRampToValueAtTime(38, when + 0.52);
    boomGain.gain.setValueAtTime(0.0001, when);
    boomGain.gain.linearRampToValueAtTime(0.4, when + 0.005);
    boomGain.gain.exponentialRampToValueAtTime(0.001, when + 0.58);
    boom.connect(boomGain);
    boomGain.connect(this.gameplay.overclockSubBus);
    this.trackOverclockVoice([boom], [boomGain]);
    boom.start(when);
    boom.stop(when + 0.6);

    // 2) Warm chest-punch low-mid drop transient
    const punch = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(248, when);
    punch.frequency.exponentialRampToValueAtTime(76, when + 0.14);
    punchGain.gain.setValueAtTime(0.0001, when);
    punchGain.gain.linearRampToValueAtTime(0.14, when + 0.004);
    punchGain.gain.exponentialRampToValueAtTime(0.001, when + 0.16);
    punch.connect(punchGain);
    punchGain.connect(this.gameplay.root);
    this.trackOverclockVoice([punch], [punchGain]);
    punch.start(when);
    punch.stop(when + 0.18);

    // 3) Dual-layer filtered impact cymbal crash wash + soft metallic sheen
    if (this.noiseBuffer) {
      const crash = this.ctx.createBufferSource();
      const hp = this.ctx.createBiquadFilter();
      const lp = this.ctx.createBiquadFilter();
      const cGain = this.ctx.createGain();
      crash.buffer = this.noiseBuffer;
      crash.loop = true;

      hp.type = 'highpass';
      hp.frequency.value = 2100;
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(5600, when);
      lp.frequency.exponentialRampToValueAtTime(1350, when + 1.55);

      cGain.gain.setValueAtTime(0.0001, when);
      cGain.gain.linearRampToValueAtTime(0.165, when + 0.008);
      cGain.gain.exponentialRampToValueAtTime(0.0008, when + 1.6);

      crash.connect(hp);
      hp.connect(lp);
      lp.connect(cGain);
      cGain.connect(this.gameplay.root);
      this.trackOverclockVoice([crash], [hp, lp, cGain]);
      crash.start(when);
      crash.stop(when + 1.65);
    }

    for (const freq of [1920, 2470, 3140]) {
      const ping = this.ctx.createOscillator();
      const pGain = this.ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(freq, when);
      pGain.gain.setValueAtTime(0.0001, when);
      pGain.gain.linearRampToValueAtTime(0.012, when + 0.005);
      pGain.gain.exponentialRampToValueAtTime(0.0008, when + 0.32);
      ping.connect(pGain);
      pGain.connect(this.gameplay.root);
      this.trackOverclockVoice([ping], [pGain]);
      ping.start(when);
      ping.stop(when + 0.34);
    }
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

    if (theme === 'overclock') {
      // Musical release tail at t = 60s (no abrupt heavy bass slam):
      // soft downbeat anchor, airy warm Am9 decay chord, delicate shimmer tail,
      // and smooth gameplay bus fade-out into the warm OVERCLOCK IDLE lobby loop.
      this.playOverclockKick(when, 0.58, false);
      this.playOverclockSub(when, 33, 33, 1.8, 0.58);

      if (this.noiseBuffer) {
        const tailWash = this.ctx.createBufferSource();
        const hp = this.ctx.createBiquadFilter();
        const lp = this.ctx.createBiquadFilter();
        const wGain = this.ctx.createGain();
        tailWash.buffer = this.noiseBuffer;
        tailWash.loop = true;
        hp.type = 'highpass';
        hp.frequency.value = 2400;
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(3600, when);
        lp.frequency.exponentialRampToValueAtTime(920, when + 1.65);
        wGain.gain.setValueAtTime(0.0001, when);
        wGain.gain.linearRampToValueAtTime(0.082, when + 0.012);
        wGain.gain.exponentialRampToValueAtTime(0.0008, when + 1.7);
        tailWash.connect(hp);
        hp.connect(lp);
        lp.connect(wGain);
        wGain.connect(this.gameplay.root);
        this.trackOverclockVoice([tailWash], [hp, lp, wGain]);
        tailWash.start(when);
        tailWash.stop(when + 1.75);
      }

      const resolutionChord = [57, 60, 64, 67, 71]; // Airy Am9 voicing (keeps low end light & warm)
      for (const [index, midiNote] of resolutionChord.entries()) {
        const oscA = this.ctx.createOscillator();
        const oscB = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();
        const freq = midiToHz(midiNote);

        oscA.type = 'triangle';
        oscB.type = 'sine';
        oscA.frequency.setValueAtTime(freq * (index % 2 === 0 ? 1.0025 : 0.9975), when);
        oscB.frequency.setValueAtTime(freq, when);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1550, when);
        filter.frequency.exponentialRampToValueAtTime(420, when + 2.45);
        filter.Q.value = 0.6;

        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(0.038, when + 0.035);
        gain.gain.exponentialRampToValueAtTime(0.0008, when + 2.55);

        oscA.connect(filter);
        oscB.connect(filter);
        filter.connect(gain);
        gain.connect(this.gameplay.root);
        gain.connect(this.gameplay.overclockDelaySend);
        this.trackOverclockVoice([oscA, oscB], [filter, gain]);

        oscA.start(when);
        oscB.start(when);
        oscA.stop(when + 2.6);
        oscB.stop(when + 2.6);
      }

      // Delicate resolving liquid-cyber shimmer tail (E5 -> B4 -> A4)
      const shimmerNotes = [76, 71, 69];
      for (const [idx, midi] of shimmerNotes.entries()) {
        this.playOverclockPluck(when + 0.08 + idx * 0.15, midi, 0.85, 0.042 - idx * 0.007);
      }

      // Gently melt out the gameplay bus as the IDLE lobby loop crossfades in.
      this.fadeOutGameplay(when + 0.65, 2.0);
      return;
    }

    this.playKick(when, true);

    const finaleNotes = theme === 'winter'
      ? [45, 57, 60, 64, 69, 72]
      : [45, 57, 60, 64, 69];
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
    beatDuration = BEAT_SEC,
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    if (judgment === 'MISS') {
      // 1) Weighty low-mid dull thud body so combo breaks are immediately audible in any mix.
      const thud = this.ctx.createOscillator();
      const thudFilter = this.ctx.createBiquadFilter();
      const thudGain = this.ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(165, now);
      thud.frequency.exponentialRampToValueAtTime(60, now + 0.155);
      thudFilter.type = 'lowpass';
      thudFilter.frequency.value = 380;
      thudGain.gain.setValueAtTime(0.0001, now);
      thudGain.gain.linearRampToValueAtTime(0.52, now + 0.003);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.165);
      thud.connect(thudFilter);
      thudFilter.connect(thudGain);
      thudGain.connect(this.sfxGain);
      thud.start(now);
      thud.stop(now + 0.175);

      // 2) Muted dissonant error buzz (paired low-passed sawtooths ~1.4 semitones apart).
      const buzzFilter = this.ctx.createBiquadFilter();
      const buzzGain = this.ctx.createGain();
      buzzFilter.type = 'lowpass';
      buzzFilter.frequency.setValueAtTime(780, now);
      buzzFilter.frequency.exponentialRampToValueAtTime(320, now + 0.16);
      buzzFilter.Q.value = 1.1;
      buzzGain.gain.setValueAtTime(0.0001, now);
      buzzGain.gain.linearRampToValueAtTime(0.28, now + 0.003);
      buzzGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      buzzFilter.connect(buzzGain);
      buzzGain.connect(this.sfxGain);

      for (const [startHz, endHz] of [[210, 124], [228, 132]]) {
        const buzz = this.ctx.createOscillator();
        buzz.type = 'sawtooth';
        buzz.frequency.setValueAtTime(startHz, now);
        buzz.frequency.exponentialRampToValueAtTime(endHz, now + 0.16);
        buzz.connect(buzzFilter);
        buzz.start(now);
        buzz.stop(now + 0.175);
      }

      // 3) Crisp dry mid-range transient click so miss registers instantaneously.
      if (this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        const noiseFilter = this.ctx.createBiquadFilter();
        const noiseGain = this.ctx.createGain();
        noise.buffer = this.noiseBuffer;
        noiseFilter.type = 'bandpass';
        noiseFilter.frequency.setValueAtTime(920, now);
        noiseFilter.Q.value = 1.4;
        noiseGain.gain.setValueAtTime(0.0001, now);
        noiseGain.gain.linearRampToValueAtTime(0.22, now + 0.002);
        noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
        noise.connect(noiseFilter);
        noiseFilter.connect(noiseGain);
        noiseGain.connect(this.sfxGain);
        noise.start(now);
        noise.stop(now + 0.075);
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
    const barIndex = Math.floor(Math.max(0, trackTime) / (beatDuration * 4));
    const chordIdx = ((barIndex % 4) + 4) % 4;
    const roots = theme === 'winter'
      ? WINTER_PHRASE_ROOTS
      : theme === 'overclock'
        ? OVERCLOCK_PHRASE_ROOTS
        : OVERDRIVE_PHRASE_ROOTS;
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

    if (theme === 'overclock') {
      // Snappier upper-mid transient & crisp harmonic pluck cut cleanly through 148 BPM DnB mix.
      const pluckMidi = rootMidi + (isPerfect ? 12 + (stepOffset === 12 ? 7 : stepOffset) : 7);
      const pluckHz = midiToHz(pluckMidi) * Math.pow(2, microDetune / 1200);

      // Tight upper-mid transient click (cuts through breakbeat drums without clipping)
      const snapOsc = this.ctx.createOscillator();
      const snapGain = this.ctx.createGain();
      snapOsc.type = 'triangle';
      snapOsc.frequency.setValueAtTime(isPerfect ? 2850 : 2250, now);
      snapOsc.frequency.exponentialRampToValueAtTime(isPerfect ? 1220 : 980, now + 0.022);
      snapGain.gain.setValueAtTime(0.0001, now);
      snapGain.gain.linearRampToValueAtTime(isPerfect ? 0.145 : 0.1, now + 0.0018);
      snapGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.026);
      snapOsc.connect(snapGain);
      snapGain.connect(this.sfxGain);
      snapOsc.start(now);
      snapOsc.stop(now + 0.03);

      if (this.noiseBuffer) {
        const slash = this.ctx.createBufferSource();
        const slashFilter = this.ctx.createBiquadFilter();
        const slashGain = this.ctx.createGain();
        slash.buffer = this.noiseBuffer;
        slashFilter.type = 'bandpass';
        slashFilter.frequency.setValueAtTime(isPerfect ? 3150 : 2550, now);
        slashFilter.frequency.exponentialRampToValueAtTime(1450, now + 0.032);
        slashFilter.Q.value = 1.5;
        slashGain.gain.setValueAtTime(0.0001, now);
        slashGain.gain.linearRampToValueAtTime(isPerfect ? 0.155 : 0.11, now + 0.002);
        slashGain.gain.exponentialRampToValueAtTime(0.0008, now + (isPerfect ? 0.038 : 0.028));
        slash.connect(slashFilter);
        slashFilter.connect(slashGain);
        slashGain.connect(this.sfxGain);
        slash.start(now);
        slash.stop(now + 0.044);
      }

      const toneFilter = this.ctx.createBiquadFilter();
      toneFilter.type = 'lowpass';
      toneFilter.frequency.setValueAtTime(isPerfect ? 3100 : 2450, now);
      toneFilter.frequency.exponentialRampToValueAtTime(980, now + 0.095);
      toneFilter.connect(this.sfxGain);

      const osc = this.ctx.createOscillator();
      const toneGain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(pluckHz, now);
      osc.frequency.exponentialRampToValueAtTime(pluckHz * 1.012, now + 0.024);
      toneGain.gain.setValueAtTime(0.0001, now);
      toneGain.gain.linearRampToValueAtTime(isPerfect ? 0.175 : 0.135, now + 0.003);
      toneGain.gain.exponentialRampToValueAtTime(0.0008, now + (isPerfect ? 0.115 : 0.088));
      osc.connect(toneGain);
      toneGain.connect(toneFilter);
      osc.start(now);
      osc.stop(now + 0.125);

      if (isPerfect) {
        const thump = this.ctx.createOscillator();
        const thumpGain = this.ctx.createGain();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(158, now);
        thump.frequency.exponentialRampToValueAtTime(68, now + 0.055);
        thumpGain.gain.setValueAtTime(0.0001, now);
        thumpGain.gain.linearRampToValueAtTime(0.15, now + 0.0025);
        thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
        thump.connect(thumpGain);
        thumpGain.connect(this.sfxGain);
        thump.start(now);
        thump.stop(now + 0.072);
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

  // ---------------------------------------------------------------------------
  // Hold / Charge notes: filter-sweep synth while held + bloom (or dull miss) on release.
  // Everything routes through sfxGain (-> master), so SFX level and mute are respected.
  // ---------------------------------------------------------------------------

  private holdChain: HoldChain | null = null;

  private disconnectHoldChain(chain: HoldChain): void {
    this.stoppingHoldChains.delete(chain);
    for (const osc of chain.oscs) {
      osc.onended = null;
      try {
        osc.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    for (const node of [chain.sawLevel, chain.filter, chain.gain]) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
  }

  private forceKillHoldChain(chain: HoldChain, now: number): void {
    try {
      const param = chain.gain.gain;
      param.cancelScheduledValues(now);
      param.setValueAtTime(0, now);
    } catch {
      // Context may be closed.
    }
    for (const osc of chain.oscs) {
      osc.onended = null;
      try {
        osc.stop(now);
      } catch {
        // Already stopped or never started.
      }
    }
    this.disconnectHoldChain(chain);
  }

  private flushStoppingHoldChains(): void {
    if (this.stoppingHoldChains.size === 0) return;
    const now = this.ctx ? this.ctx.currentTime : 0;
    for (const chain of [...this.stoppingHoldChains]) {
      this.forceKillHoldChain(chain, now);
    }
  }

  /** Starts the held-note synth: lowpass sweep ~320 Hz -> 2400 Hz over durationSec. */
  public startHoldCharge(durationSec: number, isClutch: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    this.stopHoldChargeImmediate();
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = Math.max(0.05, durationSec);
    const base = isClutch ? 110 : 98;
    const peak = isClutch ? 0.2 : 0.16;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 4.5;
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(2400, now + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.02);
    gain.gain.linearRampToValueAtTime(peak * 1.25, now + dur);

    const triangle = ctx.createOscillator();
    triangle.type = 'triangle';
    triangle.frequency.setValueAtTime(base, now);
    triangle.frequency.exponentialRampToValueAtTime(base * 1.5, now + dur);
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.detune.value = 7;
    saw.frequency.setValueAtTime(base * 2, now);
    saw.frequency.exponentialRampToValueAtTime(base * 3, now + dur);
    const sawLevel = ctx.createGain();
    sawLevel.gain.value = 0.45;

    triangle.connect(filter);
    saw.connect(sawLevel);
    sawLevel.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    // Safety net: never leave an oscillator hanging if release is somehow never called.
    const safetyStop = now + dur + 0.6;
    triangle.start(now);
    saw.start(now);
    triangle.stop(safetyStop);
    saw.stop(safetyStop);
    const chain: HoldChain = { oscs: [triangle, saw], sawLevel, filter, gain };
    saw.onended = () => {
      this.disconnectHoldChain(chain);
      if (this.holdChain === chain) this.holdChain = null;
    };
    this.holdChain = chain;
  }

  /** Smooth ~20 ms fade-out of the held synth, then a bright bloom (hit) or dull dip (early release). */
  public releaseHoldCharge(outcome: 'perfect' | 'good' | 'early_release'): void {
    if (!this.ctx || !this.sfxGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const chain = this.holdChain;
    if (chain) {
      this.holdChain = null;
      this.stoppingHoldChains.add(chain);
      const param = chain.gain.gain;
      const level = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(level, now);
      param.linearRampToValueAtTime(0, now + 0.02);
      for (const osc of chain.oscs) {
        try {
          osc.stop(now + 0.03);
        } catch {
          // Already stopped.
        }
      }
    }

    const sfxGain = this.sfxGain;
    const at = now + 0.012;
    if (outcome === 'early_release') {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(150, at);
      osc.frequency.exponentialRampToValueAtTime(62, at + 0.14);
      filter.type = 'lowpass';
      filter.frequency.value = 360;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(0.3, at + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.15);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(sfxGain);
      osc.onended = () => {
        try {
          gain.disconnect();
        } catch {
          // Already disconnected.
        }
      };
      osc.start(at);
      osc.stop(at + 0.16);
      return;
    }

    // Bright harmonic chime: fundamental + 5th + octave, short exponential decay.
    const root = outcome === 'perfect' ? 880 : 660;
    const partials = [1, 1.5, 2];
    const out = ctx.createGain();
    out.gain.value = outcome === 'perfect' ? 0.2 : 0.15;
    out.connect(sfxGain);
    const decay = outcome === 'perfect' ? 0.26 : 0.19;
    let last: OscillatorNode | null = null;
    partials.forEach((ratio, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(root * ratio, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(1 / (i + 1), at + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, at + decay);
      osc.connect(gain);
      gain.connect(out);
      osc.start(at);
      osc.stop(at + decay + 0.02);
      last = osc;
    });
    if (last) {
      (last as OscillatorNode).onended = () => {
        try {
          out.disconnect();
        } catch {
          // Already disconnected.
        }
      };
    }
  }

  /** Ramps gain down (~12 ms when running) or hard-kills immediately when suspended/forced. */
  public stopHoldChargeImmediate(forceHard = false): void {
    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    const isRunning = ctx?.state === 'running';
    const hardStop = forceHard || !isRunning;

    if (hardStop) {
      if (this.holdChain) {
        const activeChain = this.holdChain;
        this.holdChain = null;
        this.forceKillHoldChain(activeChain, now);
      }
      this.flushStoppingHoldChains();
      return;
    }

    const chain = this.holdChain;
    if (!chain) return;
    this.holdChain = null;
    this.stoppingHoldChains.add(chain);
    const fadeSec = 0.012;
    const stopAt = now + fadeSec;

    try {
      const param = chain.gain.gain;
      const currentLevel = param.value;
      param.cancelScheduledValues(now);
      param.setValueAtTime(currentLevel, now);
      param.linearRampToValueAtTime(0, stopAt);
    } catch {
      // Context may be closed.
    }

    const lastOsc = chain.oscs[chain.oscs.length - 1];
    if (lastOsc) {
      lastOsc.onended = () => this.disconnectHoldChain(chain);
    }
    for (const osc of chain.oscs) {
      try {
        osc.stop(stopAt + 0.003);
      } catch {
        // Already stopped.
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Manual Overdrive Burst (5s Hyper-Sync) SFX — routed through sfxGain.
  // ---------------------------------------------------------------------------

  /** Crisp 3-layer activation pulse (~320ms) designed to cut cleanly through 148 BPM music. */
  public playBurstActivate(): void {
    if (!this.ctx || !this.sfxGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.32;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, now);
    out.gain.linearRampToValueAtTime(0.62, now + 0.008);
    out.gain.setValueAtTime(0.56, now + 0.14);
    out.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    out.connect(this.sfxGain);

    // Layer (a): Short punch transient at attack (sub-punch drop + crisp body snap)
    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(280, now);
    punch.frequency.exponentialRampToValueAtTime(72, now + 0.075);
    punchGain.gain.setValueAtTime(0.0001, now);
    punchGain.gain.linearRampToValueAtTime(0.85, now + 0.004);
    punchGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);
    punch.connect(punchGain);
    punchGain.connect(out);
    punch.start(now);
    punch.stop(now + 0.1);

    // Layer (b): Rising bright sweep (440 Hz -> 2200 Hz)
    const sweepFilter = ctx.createBiquadFilter();
    sweepFilter.type = 'bandpass';
    sweepFilter.Q.value = 1.4;
    sweepFilter.frequency.setValueAtTime(680, now);
    sweepFilter.frequency.exponentialRampToValueAtTime(3200, now + dur * 0.78);
    sweepFilter.connect(out);

    const sweep = ctx.createOscillator();
    const sweepGain = ctx.createGain();
    sweep.type = 'sawtooth';
    sweep.frequency.setValueAtTime(440, now);
    sweep.frequency.exponentialRampToValueAtTime(2200, now + dur * 0.72);
    sweepGain.gain.setValueAtTime(0.0001, now);
    sweepGain.gain.linearRampToValueAtTime(0.62, now + 0.014);
    sweepGain.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.92);
    sweep.connect(sweepGain);
    sweepGain.connect(sweepFilter);
    sweep.start(now);
    sweep.stop(now + dur + 0.02);

    // Layer (c): Bright harmonic chime/chord in the 2.2-3.8 kHz presence band
    const chimeFreqs = [2200, 2637.02, 3520];
    let lastOsc: OscillatorNode = sweep;
    chimeFreqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + 0.015);
      gain.gain.setValueAtTime(0.0001, now + 0.015);
      gain.gain.linearRampToValueAtTime(0.42 / (idx * 0.5 + 1), now + 0.026);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now + 0.015);
      osc.stop(now + dur + 0.02);
      lastOsc = osc;
    });

    lastOsc.onended = () => {
      try {
        punchGain.disconnect();
        sweepFilter.disconnect();
        sweepGain.disconnect();
        out.disconnect();
      } catch {
        // Already disconnected.
      }
    };
  }

  /** Clear mid-high settle tone (~180ms) marking the end of 5s Hyper-Sync. */
  public playBurstEnd(): void {
    if (!this.ctx || !this.sfxGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const dur = 0.18;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3400, now);
    filter.frequency.exponentialRampToValueAtTime(920, now + dur);
    filter.connect(this.sfxGain);

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, now);
    out.gain.linearRampToValueAtTime(0.44, now + 0.008);
    out.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    out.connect(filter);

    // Mid-high primary drop + octave shimmer for crisp readability
    const primary = ctx.createOscillator();
    primary.type = 'triangle';
    primary.frequency.setValueAtTime(980, now);
    primary.frequency.exponentialRampToValueAtTime(360, now + dur);
    primary.connect(out);

    const overtone = ctx.createOscillator();
    const overtoneGain = ctx.createGain();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(1960, now);
    overtone.frequency.exponentialRampToValueAtTime(740, now + dur * 0.85);
    overtoneGain.gain.value = 0.42;
    overtone.connect(overtoneGain);
    overtoneGain.connect(out);

    primary.start(now);
    overtone.start(now);
    primary.stop(now + dur + 0.02);
    overtone.stop(now + dur + 0.02);

    primary.onended = () => {
      try {
        overtoneGain.disconnect();
        out.disconnect();
        filter.disconnect();
      } catch {
        // Already disconnected.
      }
    };
  }
}
