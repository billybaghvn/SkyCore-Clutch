import { BEAT_DURATION } from '../audio/BeatSequencer';
import type { ThemeConfig } from '../themes';
import type { HitFeedback, Particle, PulseNote } from './type';

const COUNTDOWN_LABELS = ['3', '2', '1', 'GO!'];

export const POINTER_POP_DECAY_SEC = 0.09;
const POINTER_WHIP_MIN_MS = 55;
const POINTER_WHIP_MAX_MS = 90;
const POINTER_WHIP_LEAD_RATIO = 0.35;
const POINTER_RAPID_SWITCH_MS = 260;
const POINTER_TRAIL_FADE_TAIL_SEC = 0.025;
const POINTER_ANGLE_EPSILON = 0.01;
const SMEAR_MAX_ALPHA_NORMAL = 0.72;
const SMEAR_MAX_ALPHA_RAPID = 0.28;

export interface DroneTrailPoint {
  angle: number;
  life: number;
  maxLife: number;
}

export interface DronePointerState {
  angle: number;
  targetAngle: number;
  moveStartAngle: number;
  moveDelta: number;
  moveElapsed: number;
  whipDuration: number;
  prevLane: number | null;
  snapPop: number;
  isRapidSwitch: boolean;
  lastLaneChangeMs: number;
  suppressNextWhip: boolean;
}

function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function shortestAngleDelta(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function angleToLane(angle: number): number {
  return ((Math.round(angle / (Math.PI / 2)) % 4) + 4) % 4;
}

/**
 * Deterministic #1 target selector: earliest `hitTime`, tie-broken by lowest `id`.
 * Never oscillates between two notes within the same frame.
 */
export function selectNextTargetNote(notes: readonly PulseNote[]): PulseNote | null {
  let best: PulseNote | null = null;
  for (const note of notes) {
    if (note.resolved) continue;
    if (
      best === null ||
      note.hitTime < best.hitTime ||
      (note.hitTime === best.hitTime && note.id < best.id)
    ) {
      best = note;
    }
  }
  return best;
}

export function computeWhipDurationSec(timeToNextNoteMs: number): number {
  const clampedMs = Math.max(
    POINTER_WHIP_MIN_MS,
    Math.min(POINTER_WHIP_MAX_MS, timeToNextNoteMs * POINTER_WHIP_LEAD_RATIO),
  );
  return clampedMs / 1000;
}

export function createDronePointerState(initialAngle = -Math.PI / 2): DronePointerState {
  const normalized = normalizeAngle(initialAngle);
  const defaultWhipSec = POINTER_WHIP_MAX_MS / 1000;
  return {
    angle: normalized,
    targetAngle: normalized,
    moveStartAngle: normalized,
    moveDelta: 0,
    moveElapsed: defaultWhipSec,
    whipDuration: defaultWhipSec,
    prevLane: angleToLane(normalized),
    snapPop: 0,
    isRapidSwitch: false,
    lastLaneChangeMs: -Infinity,
    suppressNextWhip: true,
  };
}

/**
 * Cleanly aligns the pointer with zero whip, zero angular smear, and zero scale bounce
 * (used on game start, attract init, menu reset, and immediately after Resume from Pause).
 */
export function snapDronePointer(
  state: DronePointerState,
  angle: number,
  trail: DroneTrailPoint[],
): void {
  const normalized = normalizeAngle(angle);
  const defaultWhipSec = POINTER_WHIP_MAX_MS / 1000;
  state.angle = normalized;
  state.targetAngle = normalized;
  state.moveStartAngle = normalized;
  state.moveDelta = 0;
  state.whipDuration = defaultWhipSec;
  state.moveElapsed = defaultWhipSec;
  state.prevLane = angleToLane(normalized);
  state.snapPop = 0;
  state.isRapidSwitch = false;
  state.lastLaneChangeMs = -Infinity;
  state.suppressNextWhip = true;
  trail.length = 0;
}

/**
 * Finishes settling the pointer onto a struck note's angle without injecting competing
 * trail arcs or resetting rapid-switch cooldown tracking.
 */
export function settleDronePointerAtAngle(
  state: DronePointerState,
  angle: number,
  trail: DroneTrailPoint[],
): void {
  const lane = angleToLane(angle);
  if (state.prevLane === lane) {
    const remaining = shortestAngleDelta(state.angle, angle);
    state.angle += remaining;
    state.targetAngle = state.angle;
    state.moveStartAngle = state.angle;
    state.moveDelta = 0;
    state.moveElapsed = state.whipDuration;
    return;
  }

  const normalized = normalizeAngle(angle);
  state.angle = normalized;
  state.targetAngle = normalized;
  state.moveStartAngle = normalized;
  state.moveDelta = 0;
  state.moveElapsed = state.whipDuration;
  state.prevLane = lane;
  trail.length = 0;
}

/**
 * Updates pointer whip kinematics with anti-strobe protections:
 * - Only triggers whip + smear + scale bounce on genuine lane changes (`nextLane !== prevLane`
 *   and `|angleDiff| > 0.01`), never on match init or the first frame after Resume.
 * - Scales whip duration to `clamp(timeToNextNoteMs * 0.35, 55, 90)` ms so the pointer
 *   finishes locking before impact without mid-whip cuts.
 * - Flags consecutive lane switches `< 260ms` apart so renderer attenuates smear & bounce.
 */
export function updateDronePointer(
  state: DronePointerState,
  targetNote: PulseNote,
  trackTimeSec: number,
  dt: number,
  trail: DroneTrailPoint[],
): void {
  const targetAngle = targetNote.angle;
  const nextLane = angleToLane(targetAngle);

  if (state.suppressNextWhip || state.prevLane === null) {
    const normalized = normalizeAngle(targetAngle);
    state.angle = normalized;
    state.targetAngle = normalized;
    state.moveStartAngle = normalized;
    state.moveDelta = 0;
    state.moveElapsed = state.whipDuration;
    state.prevLane = nextLane;
    state.snapPop = 0;
    state.isRapidSwitch = false;
    state.suppressNextWhip = false;
    trail.length = 0;
    return;
  }

  const normalizedCurrent = normalizeAngle(state.angle);
  const angleDiff = shortestAngleDelta(normalizedCurrent, targetAngle);
  const isRealLaneChange =
    nextLane !== state.prevLane && Math.abs(angleDiff) > POINTER_ANGLE_EPSILON;

  if (isRealLaneChange) {
    const nowMs = trackTimeSec * 1000;
    const sinceLastMs = nowMs - state.lastLaneChangeMs;
    state.isRapidSwitch =
      Number.isFinite(sinceLastMs) && sinceLastMs >= 0 && sinceLastMs < POINTER_RAPID_SWITCH_MS;
    state.lastLaneChangeMs = nowMs;

    const timeToNextNoteMs = Math.max(0, (targetNote.hitTime - trackTimeSec) * 1000);
    const whipDurationSec = computeWhipDurationSec(timeToNextNoteMs);
    const trailLife = whipDurationSec + POINTER_TRAIL_FADE_TAIL_SEC;

    state.prevLane = nextLane;
    state.moveStartAngle = normalizedCurrent;
    state.moveDelta = angleDiff;
    state.angle = normalizedCurrent;
    state.targetAngle = normalizedCurrent + angleDiff;
    state.whipDuration = whipDurationSec;
    state.moveElapsed = 0;
    state.snapPop = 1;

    // Reset trail per whip so opposing consecutive sweeps never stack or invert arcs.
    trail.length = 0;
    trail.push({ angle: normalizedCurrent, life: trailLife, maxLife: trailLife });
  }

  if (state.moveElapsed < state.whipDuration) {
    const prevAngle = state.angle;
    state.moveElapsed = Math.min(state.whipDuration, state.moveElapsed + dt);
    const t = state.whipDuration > 0 ? state.moveElapsed / state.whipDuration : 1;
    const ease = 1 - (1 - t) ** 3;
    state.angle = t >= 1 ? state.targetAngle : state.moveStartAngle + state.moveDelta * ease;

    const movedAngle = state.angle - prevAngle;
    if (Math.abs(movedAngle) > POINTER_ANGLE_EPSILON) {
      const trailLife = state.whipDuration + POINTER_TRAIL_FADE_TAIL_SEC;
      const segments = Math.max(1, Math.min(4, Math.ceil(Math.abs(movedAngle) / 0.25)));
      for (let i = 0; i < segments; i++) {
        const frac = i / segments;
        trail.unshift({
          angle: prevAngle + movedAngle * frac,
          life: trailLife,
          maxLife: trailLife,
        });
      }
      if (trail.length > 18) trail.length = 18;
    }
  }
}

export interface ResumeCountdownState {
  label: string;
  progress: number;
}

function drawSnowflakeCrystal(
  ctx: CanvasRenderingContext2D,
  radius: number,
  strokeStyle: string,
  lineWidth: number,
  branches = true,
): void {
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * radius, sin * radius);

    if (branches) {
      const mid = radius * 0.56;
      const tip = radius * 0.28;
      const leftA = angle - 0.56;
      const rightA = angle + 0.56;
      const mx = cos * mid;
      const my = sin * mid;
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + Math.cos(leftA) * tip, my + Math.sin(leftA) * tip);
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + Math.cos(rightA) * tip, my + Math.sin(rightA) * tip);
    }
  }
  ctx.stroke();

  if (branches) {
    // Inner crystalline hexagon ring connecting the 6 arms.
    const innerR = radius * 0.32;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const hx = Math.cos(angle) * innerR;
      const hy = Math.sin(angle) * innerR;
      if (i === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.stroke();
  }
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function renderFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  trackTime: number,
  notes: PulseNote[],
  droneAngle: number,
  droneTrail: DroneTrailPoint[],
  particles: Particle[],
  feedback: HitFeedback | null,
  impactAngle: number,
  combo: number,
  shake: number,
  isClutch: boolean,
  showNotes: boolean,
  theme: ThemeConfig,
  dimBackdrop = false,
  resumeCountdown: ResumeCountdownState | null = null,
  beatDuration = BEAT_DURATION,
  droneSnapPop = 0,
  droneRapidSwitch = false,
  idleSoften = false,
  burstActive = false,
): void {
  const palette = theme.canvas;
  const isWinter = theme.id === 'winter';
  const isOverclock = theme.id === 'overclock';
  const reducedMotion = prefersReducedMotion();

  const cx = width / 2 + Math.sin(trackTime * 61) * shake;
  const minDim = Math.min(width, height);
  const spawnRadius = minDim * 0.355;
  const parryRadius = minDim * 0.145;
  const hudClearance = width <= 540 ? 164 : 120;
  const cy = Math.max(height * 0.565, spawnRadius + hudClearance) + Math.cos(trackTime * 47) * shake;

  const beatPhase = (((trackTime % beatDuration) + beatDuration) % beatDuration) / beatDuration;
  const kickPulse = Math.exp(-beatPhase * (showNotes ? 7.5 : 5.5));
  const comboGlow = combo >= 30 ? 1 : combo >= 15 ? 0.65 : combo >= 8 ? 0.35 : 0;

  const feedbackAge = feedback ? trackTime - feedback.time : Infinity;
  const punchStrength = feedback
    ? feedback.judgment === 'PERFECT'
      ? 0.18
      : feedback.judgment === 'GREAT'
        ? 0.1
        : feedback.judgment === 'GOOD'
          ? 0.05
          : 0
    : 0;
  const corePunch = feedbackAge >= 0 && feedbackAge < 0.24
    ? punchStrength * (1 - feedbackAge / 0.24) * (1 - feedbackAge / 0.24)
    : 0;
  const pulse = 1 + Math.sin(trackTime * 4.5) * 0.02 + kickPulse * (showNotes ? 0.1 : 0.055) + corePunch;
  const accent = isClutch ? palette.accentClutch : palette.accentNormal;
  const missFlash = feedback?.judgment === 'MISS' && feedbackAge >= 0 && feedbackAge < 0.28
    ? 1 - feedbackAge / 0.28
    : 0;

  // Collect visible unresolved notes once and deterministically lock #1 (hitTime asc, tie-break id).
  const visibleNotes: PulseNote[] = [];
  let nextTargetNote: PulseNote | null = null;
  if (showNotes) {
    for (const note of notes) {
      if (note.resolved) continue;
      const timeRemaining = note.hitTime - trackTime;
      const progress = 1 - timeRemaining / note.approachTime;
      if (progress < 0 || progress > 1.15) continue;
      visibleNotes.push(note);
      if (
        nextTargetNote === null ||
        note.hitTime < nextTargetNote.hitTime ||
        (note.hitTime === nextTargetNote.hitTime && note.id < nextTargetNote.id)
      ) {
        nextTargetNote = note;
      }
    }
  }

  // Deep themed backdrop gradient.
  const bgStops = isClutch ? palette.bgClutchStops : palette.bgStops;
  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, bgStops[0]);
  background.addColorStop(0.52, bgStops[1]);
  background.addColorStop(1, bgStops[2]);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  const haloStops = isClutch ? palette.haloClutch : palette.haloNormal;
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, spawnRadius * 1.32);
  halo.addColorStop(0, haloStops[0]);
  halo.addColorStop(0.54, haloStops[1]);
  halo.addColorStop(1, haloStops[2]);
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);

  // Ambient atmosphere: booth starfield (Overdrive) or 3-depth-layer snowflakes (Winter).
  if (palette.ambientStyle === 'snowflakes') {
    for (let i = 0; i < 84; i++) {
      const layer = i % 3; // 0 = far soft flakes, 1 = mid crystals, 2 = near larger crystals
      const seed = i * 137.5 + 19.3;
      const fallSpeed = layer === 0 ? 12 + (i % 4) * 3 : layer === 1 ? 21 + (i % 5) * 4 : 30 + (i % 4) * 5;
      const swayAmp = layer === 0 ? 10 : layer === 1 ? 18 : 26;
      const swayFreq = 0.55 + layer * 0.22 + (i % 4) * 0.1;
      const sway = Math.sin(trackTime * swayFreq + seed) * swayAmp;
      const baseX = ((Math.sin(seed) * 0.5 + 0.5) * width + sway + width) % width;
      const y = ((i * 73.7 + trackTime * fallSpeed) % (height + 40)) - 20;

      // Soft opacity 0.25–0.65, gently softened right over the active lane cross so readability stays crisp.
      const distToCenter = Math.hypot(baseX - cx, y - cy);
      const laneFade = showNotes && distToCenter < spawnRadius * 0.92 ? 0.65 : 1;
      const shimmer = (Math.sin(trackTime * 1.5 + i) + 1) * 0.5;
      const baseAlpha = layer === 0
        ? 0.25 + shimmer * 0.14
        : layer === 1
          ? 0.34 + shimmer * 0.18
          : 0.44 + shimmer * 0.21;

      ctx.save();
      ctx.globalAlpha = Math.min(0.65, Math.max(0.25, baseAlpha)) * laneFade;

      if (layer === 2) {
        ctx.translate(baseX, y);
        ctx.rotate(trackTime * (i % 2 === 0 ? 0.32 : -0.28) + i);
        const flakeR = 5.2 + (i % 3) * 1.6;
        const flakeColor = i % 9 === 0 ? palette.ambientSecondary : palette.ambientPrimary;
        drawSnowflakeCrystal(ctx, flakeR, flakeColor, 1.15, true);
      } else if (layer === 1 && i % 2 === 0) {
        ctx.translate(baseX, y);
        ctx.rotate(trackTime * (i % 2 === 0 ? 0.24 : -0.24) + i);
        const flakeR = 3.6 + (i % 3) * 1.1;
        const flakeColor = isClutch && i % 8 === 0 ? palette.clutchSecondary : palette.ambientPrimary;
        drawSnowflakeCrystal(ctx, flakeR, flakeColor, 1.0, false);
      } else {
        ctx.fillStyle = i % 11 === 0 ? palette.ambientSecondary : palette.ambientPrimary;
        ctx.beginPath();
        ctx.arc(baseX, y, layer === 0 ? 1.5 + (i % 2) * 0.6 : 2.3 + (i % 2) * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  } else if (palette.ambientStyle === 'sparks') {
    for (let i = 0; i < 68; i++) {
      const seed = i * 97.3 + 11.9;
      const riseSpeed = 28 + (i % 6) * 11;
      const sway = Math.sin(trackTime * (1.2 + (i % 3) * 0.4) + seed) * 14;
      const x = ((Math.sin(seed) * 0.5 + 0.5) * width + sway + width) % width;
      const y = height - (((i * 61.3 + trackTime * riseSpeed) % (height + 32)) - 16);
      const flicker = 0.24 + (Math.sin(trackTime * 4.5 + i * 2.1) + 1) * 0.22;
      ctx.save();
      ctx.globalAlpha = flicker;
      ctx.fillStyle = i % 3 === 0 ? palette.ambientSecondary : i % 7 === 0 ? '#F8FAFC' : palette.ambientPrimary;
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 8;
      ctx.fillRect(x, y, i % 5 === 0 ? 2.5 : 1.6, 5 + (i % 4) * 3);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  } else {
    for (let i = 0; i < 64; i++) {
      const seed = i * 127.1 + 31.7;
      const x = ((Math.sin(seed) * 0.5 + 0.5) * width + trackTime * (i % 3 + 2)) % width;
      const y = ((i * 83.7 + trackTime * (8 + (i % 5) * 3)) % (height + 24)) - 12;
      const twinkle = 0.16 + (Math.sin(trackTime * 1.8 + i) + 1) * 0.16;
      ctx.globalAlpha = twinkle;
      ctx.fillStyle = i % 7 === 0 ? accent : palette.ambientPrimary;
      ctx.beginPath();
      ctx.arc(x, y, i % 9 === 0 ? 1.8 : 1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Slowly rotating outer timing reticle rings.
  ctx.save();
  ctx.translate(cx, cy);
  for (let ring = 0; ring < 3; ring++) {
    const radius = parryRadius * (1.36 + ring * 0.3);
    ctx.rotate((ring % 2 === 0 ? 1 : -1) * trackTime * (0.08 + ring * 0.025));
    ctx.beginPath();
    ctx.setLineDash(isWinter ? [6, 12 + ring * 4] : [4, 11 + ring * 3]);
    ctx.lineDashOffset = -trackTime * (8 + ring * 2);
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.strokeStyle = isClutch
      ? ring === 0 ? palette.reticlePrimaryClutch : palette.reticleSecondaryClutch
      : ring === 0 ? palette.reticlePrimaryNormal : palette.reticleSecondaryNormal;
    ctx.lineWidth = ring === 0 ? 1.5 : 1;
    ctx.stroke();
  }
  ctx.restore();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;

  // Beat-reactive pulse ring expanding on every 128 BPM quarter beat.
  if (showNotes) {
    const beatRingRadius = parryRadius + beatPhase * (spawnRadius - parryRadius) * 0.45;
    ctx.save();
    ctx.globalAlpha = 0.26 * (1 - beatPhase);
    ctx.beginPath();
    ctx.arc(cx, cy, beatRingRadius, 0, Math.PI * 2);
    ctx.strokeStyle = isClutch ? palette.beatRingClutch : palette.beatRingNormal;
    ctx.lineWidth = 2.5 * (1 - beatPhase * 0.6);
    ctx.stroke();
    ctx.restore();
  }

  // Subtle static cardinal lane rails (no charged beam or outer spawn dot/diamond clutter).
  for (let lane = 0; lane < 4; lane++) {
    const angle = (lane * Math.PI) / 2;
    const outerX = cx + Math.cos(angle) * spawnRadius;
    const outerY = cy + Math.sin(angle) * spawnRadius;
    const innerX = cx + Math.cos(angle) * parryRadius * 0.8;
    const innerY = cy + Math.sin(angle) * parryRadius * 0.8;
    const guide = ctx.createLinearGradient(innerX, innerY, outerX, outerY);
    guide.addColorStop(0, palette.laneIdleStops[0]);
    guide.addColorStop(0.28, palette.laneIdleStops[1]);
    guide.addColorStop(1, palette.laneIdleStops[2]);

    ctx.beginPath();
    ctx.moveTo(innerX, innerY);
    ctx.lineTo(outerX, outerY);
    ctx.strokeStyle = guide;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Hyper-Sync Burst subtle radial speed lines & outer rotating halo (low alpha, behind notes & core text).
  if (burstActive && showNotes) {
    const hyperPrimary = isOverclock
      ? (isClutch ? '#FDE68A' : '#E9D5FF')
      : isWinter
        ? '#E0F2FE'
        : palette.clutchSecondary;
    const hyperSecondary = isOverclock
      ? (isClutch ? '#C084FC' : '#F59E0B')
      : palette.accentClutch;

    // 1) Low-alpha radial speed streaks in the background.
    if (!reducedMotion) {
      const streakCount = 12;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.lineCap = 'round';
      for (let i = 0; i < streakCount; i++) {
        const theta = (i / streakCount) * Math.PI * 2 + trackTime * 0.28;
        const phase = (trackTime * 2.2 + i * 0.37) % 1;
        const startR = parryRadius * (1.28 + phase * 0.32);
        const endR = startR + spawnRadius * (0.16 + (i % 3) * 0.05);
        const alpha = Math.sin(phase * Math.PI) * 0.14;
        if (alpha <= 0.005) continue;
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = i % 2 === 0 ? hyperPrimary : hyperSecondary;
        ctx.lineWidth = i % 3 === 0 ? 1.8 : 1.1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(theta) * startR, Math.sin(theta) * startR);
        ctx.lineTo(Math.cos(theta) * endR, Math.sin(theta) * endR);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2) Thin segmented halo rotating around the outer rim of the parry ring.
    const haloRadius = parryRadius * 1.17;
    const spin = reducedMotion ? 0 : trackTime * 1.15;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(spin);
    ctx.lineCap = 'round';
    ctx.shadowColor = hyperSecondary;
    ctx.shadowBlur = 10;
    const arcCount = 4;
    const arcSpan = Math.PI * 0.24;
    for (let i = 0; i < arcCount; i++) {
      const startA = i * ((Math.PI * 2) / arcCount);
      ctx.globalAlpha = reducedMotion ? 0.34 : 0.42 + (i % 2) * 0.12;
      ctx.strokeStyle = i % 2 === 0 ? hyperPrimary : hyperSecondary;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, haloRadius, startA, startA + arcSpan);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Primary Parry Ring (frosted ice-blue + warm gold ticks in Winter).
  ctx.beginPath();
  ctx.arc(cx, cy, parryRadius, 0, Math.PI * 2);
  ctx.strokeStyle = isClutch ? palette.parryRingClutch : palette.parryRingNormal;
  ctx.lineWidth = (isClutch ? 4 : 3.4) + corePunch * 5;
  ctx.shadowColor = isWinter ? (isClutch ? palette.clutchSecondary : '#BAE6FD') : accent;
  ctx.shadowBlur = 20 + kickPulse * 10;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Warm gold holiday precision ticks around the frosted SkyCore Parry Ring in Winter mode.
  if (isWinter) {
    ctx.save();
    ctx.translate(cx, cy);
    const tickCount = 24;
    for (let t = 0; t < tickCount; t++) {
      const theta = (t / tickCount) * Math.PI * 2;
      const isCardinal = t % 6 === 0;
      const isMajor = t % 3 === 0;
      const innerR = parryRadius - (isCardinal ? 7.5 : isMajor ? 5 : 3);
      const outerR = parryRadius + (isCardinal ? 7.5 : isMajor ? 5 : 3);
      ctx.beginPath();
      ctx.moveTo(Math.cos(theta) * innerR, Math.sin(theta) * innerR);
      ctx.lineTo(Math.cos(theta) * outerR, Math.sin(theta) * outerR);
      ctx.strokeStyle = isCardinal
        ? '#FBBF24'
        : isMajor
          ? 'rgba(251, 191, 36, 0.82)'
          : 'rgba(224, 242, 254, 0.5)';
      ctx.lineWidth = isCardinal ? 2.6 : isMajor ? 1.8 : 1.1;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  // Single subtle illuminated tick/arc directly on the hit ring at #1's lane.
  if (showNotes && nextTargetNote !== null) {
    const targetAngle = nextTargetNote.angle;
    const targetProgress = Math.max(
      0,
      Math.min(1, 1 - (nextTargetNote.hitTime - trackTime) / nextTargetNote.approachTime),
    );
    const arcSpan = 0.17 + targetProgress * 0.13;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, parryRadius, targetAngle - arcSpan, targetAngle + arcSpan);
    ctx.strokeStyle = palette.arcPrimary;
    ctx.lineWidth = 3.2 + targetProgress * 2.0;
    ctx.lineCap = 'round';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 12 + targetProgress * 8;
    ctx.globalAlpha = 0.52 + targetProgress * 0.48;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(targetAngle) * (parryRadius - 7), cy + Math.sin(targetAngle) * (parryRadius - 7));
    ctx.lineTo(cx + Math.cos(targetAngle) * (parryRadius + 7), cy + Math.sin(targetAngle) * (parryRadius + 7));
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.72 + targetProgress * 0.28;
    ctx.stroke();
    ctx.restore();
  }

  // --- Multi-Layered Kinetic SkyCore ---
  // 1) 16 radial beat-reactive equalizer bars around the core.
  ctx.save();
  ctx.translate(cx, cy);
  const barCount = 16;
  const barBaseRadius = parryRadius * 0.56;
  for (let i = 0; i < barCount; i++) {
    const theta = (i / barCount) * Math.PI * 2 + trackTime * 0.25;
    const wave = 0.5 + 0.5 * Math.sin(trackTime * 9 + i * 1.4);
    const len = parryRadius * (0.045 + kickPulse * (0.08 + wave * 0.065) + corePunch * 0.42);
    const x1 = Math.cos(theta) * barBaseRadius;
    const y1 = Math.sin(theta) * barBaseRadius;
    const x2 = Math.cos(theta) * (barBaseRadius + len);
    const y2 = Math.sin(theta) * (barBaseRadius + len);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = i % 2 === 0
      ? isClutch ? palette.eqPrimaryClutch : palette.eqPrimaryNormal
      : palette.eqSecondary;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.restore();

  // 2) 3 segmented outer turbine / frost-facet armor arcs rotating clockwise.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(trackTime * (isClutch ? 1.5 : 0.7));
  const turbineRadius = parryRadius * 0.64 * (1 + corePunch * 0.35);
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.shadowColor = isClutch ? palette.clutchSecondary : accent;
  ctx.shadowBlur = 14 + comboGlow * 10;
  for (let seg = 0; seg < 3; seg++) {
    const start = seg * ((Math.PI * 2) / 3);
    ctx.beginPath();
    ctx.arc(0, 0, turbineRadius, start, start + Math.PI * 0.46);
    ctx.strokeStyle = isClutch ? palette.turbineClutch : palette.turbineNormal;
    ctx.stroke();
  }
  ctx.restore();

  // 3) Plasma Core with specular rim.
  const coreRadius = parryRadius * 0.48 * pulse;
  const coreStops = isClutch ? palette.coreStopsClutch : palette.coreStopsNormal;
  const core = ctx.createRadialGradient(
    cx - parryRadius * 0.13,
    cy - parryRadius * 0.16,
    1,
    cx,
    cy,
    coreRadius * 1.12,
  );
  core.addColorStop(0, coreStops[0]);
  core.addColorStop(0.3, coreStops[1]);
  core.addColorStop(0.68, coreStops[2]);
  core.addColorStop(1, coreStops[3]);
  ctx.beginPath();
  ctx.arc(cx, cy, coreRadius, 0, Math.PI * 2);
  ctx.fillStyle = core;
  ctx.shadowColor = isClutch
    ? isWinter ? palette.clutchSecondary : palette.accentClutch
    : comboGlow > 0 ? palette.comboGlow : (isWinter ? '#BAE6FD' : palette.accentNormal);
  ctx.shadowBlur = (isClutch ? 38 : 26) + kickPulse * 14 + comboGlow * 22 + corePunch * 34;
  ctx.fill();
  ctx.strokeStyle = palette.coreRim;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // 4) Inner Core Geometry: Hexagonal Wireframe (Overdrive) or Crystalline Snowflake Starburst (Winter).
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-trackTime * (isClutch ? 1.25 : 0.48));
  const geoRadius = parryRadius * 0.42 * (1 + corePunch);
  if (isWinter) {
    ctx.shadowColor = palette.clutchSecondary;
    ctx.shadowBlur = 12;
    drawSnowflakeCrystal(
      ctx,
      geoRadius,
      isClutch ? palette.innerGeoClutch : palette.innerGeoNormal,
      1.8,
      true,
    );
  } else {
    ctx.beginPath();
    for (let side = 0; side < 6; side++) {
      const a = (side / 6) * Math.PI * 2;
      const hx = Math.cos(a) * geoRadius;
      const hy = Math.sin(a) * geoRadius;
      if (side === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.strokeStyle = isClutch ? palette.innerGeoClutch : palette.innerGeoNormal;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.restore();

  // 5) Darker inner core contrast backing disc for crisp center judgment & combo legibility
  //    (especially vital on OVERCLOCK's bright amber 0–45s and violet 45–60s glow).
  if (isOverclock || showNotes) {
    const discRadius = coreRadius * (isOverclock ? 0.88 : 0.72);
    const backing = ctx.createRadialGradient(cx, cy, 0, cx, cy, discRadius);
    if (isOverclock) {
      backing.addColorStop(0, isClutch ? 'rgba(12, 6, 26, 0.88)' : 'rgba(11, 7, 22, 0.86)');
      backing.addColorStop(0.62, isClutch ? 'rgba(14, 7, 30, 0.74)' : 'rgba(14, 8, 26, 0.72)');
      backing.addColorStop(1, 'rgba(12, 7, 24, 0)');
    } else {
      backing.addColorStop(0, 'rgba(3, 10, 22, 0.56)');
      backing.addColorStop(0.65, 'rgba(3, 10, 22, 0.28)');
      backing.addColorStop(1, 'rgba(3, 10, 22, 0)');
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, discRadius, 0, Math.PI * 2);
    ctx.fillStyle = backing;
    ctx.fill();
    if (isOverclock) {
      ctx.beginPath();
      ctx.arc(cx, cy, coreRadius * 0.76, 0, Math.PI * 2);
      ctx.strokeStyle = isClutch ? 'rgba(216, 180, 254, 0.34)' : 'rgba(253, 230, 138, 0.34)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  if (missFlash > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, coreRadius * 1.08, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 34, 72, ${missFlash * 0.72})`;
    ctx.shadowColor = '#ff174b';
    ctx.shadowBlur = 38 * missFlash;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // --- Responsive Cloud-Drone ---
  const orbitAngle = showNotes ? droneAngle : droneAngle + Math.sin(trackTime * 0.8) * 0.025;
  const dx = cx + Math.cos(orbitAngle) * parryRadius;
  const dy = cy + Math.sin(orbitAngle) * parryRadius;

  // True curved orbital motion smear along the parry ring (monotonic per-whip arc, anti-strobe).
  if (showNotes && droneTrail.length > 0) {
    const oldest = droneTrail[droneTrail.length - 1];
    const sweepTotal = orbitAngle - oldest.angle;
    const sweepAbs = Math.abs(sweepTotal);
    if (sweepAbs > POINTER_ANGLE_EPSILON && sweepAbs <= Math.PI + 0.05) {
      const steps = Math.max(6, Math.min(18, Math.ceil(sweepAbs / 0.18)));
      const headMaxLife = Math.max(0.001, droneTrail[0].maxLife || 0.115);
      const headAlpha = Math.min(1, droneTrail[0].life / headMaxLife);
      const maxSmearAlpha = droneRapidSwitch ? SMEAR_MAX_ALPHA_RAPID : SMEAR_MAX_ALPHA_NORMAL;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.shadowColor = isClutch ? palette.clutchSecondary : accent;
      ctx.shadowBlur = droneRapidSwitch ? 6 : 14;
      for (let i = 0; i < steps; i++) {
        const f0 = i / steps;
        const f1 = (i + 1) / steps;
        const a0 = oldest.angle + sweepTotal * f0;
        const a1 = oldest.angle + sweepTotal * f1;
        const anticlockwise = sweepTotal < 0;
        ctx.beginPath();
        ctx.arc(cx, cy, parryRadius, a0, a1, anticlockwise);
        ctx.strokeStyle = isClutch ? palette.droneTrailClutch : palette.droneTrailNormal;
        ctx.lineWidth = (droneRapidSwitch ? 1.4 : 1.6) + f1 * (droneRapidSwitch ? 3.2 : 4.8);
        ctx.globalAlpha = Math.min(maxSmearAlpha, headAlpha * (f1 * f1) * maxSmearAlpha);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  const targetApproach = showNotes && nextTargetNote !== null
    ? Math.max(0, Math.min(1, 1 - (nextTargetNote.hitTime - trackTime) / nextTargetNote.approachTime))
    : 0;
  const chargeRamp = targetApproach * targetApproach;

  const shieldFlare = feedback && feedback.judgment !== 'MISS' && feedbackAge >= 0 && feedbackAge < 0.16
    ? 1 - feedbackAge / 0.16
    : 0;

  const snapEase = droneSnapPop > 0 ? droneSnapPop * droneSnapPop : 0;
  const snapScaleAmp = droneRapidSwitch ? 0.1 : 0.22;
  const snapRingAlpha = droneRapidSwitch ? 0.22 : 0.65;

  ctx.save();
  ctx.translate(dx, dy);
  if (snapEase > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, 22 + (1 - snapEase) * 8, 0, Math.PI * 2);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = (droneRapidSwitch ? 1.2 : 1.8) * snapEase + 0.5;
    ctx.globalAlpha = snapEase * snapRingAlpha;
    ctx.shadowColor = accent;
    ctx.shadowBlur = droneRapidSwitch ? 6 : 12;
    ctx.stroke();
    ctx.restore();
  }
  ctx.rotate(orbitAngle);
  const pointerScale = (1 + snapEase * snapScaleAmp) * (1 + chargeRamp * (droneRapidSwitch ? 0 : 0.06));
  if (pointerScale !== 1) {
    ctx.scale(pointerScale, pointerScale);
  }

  // Rear thruster flame plume.
  const flameLen = 11 + kickPulse * 8 + chargeRamp * 6 + Math.sin(trackTime * 48) * 3;
  const flameGrad = ctx.createLinearGradient(-8, 0, -8 - flameLen, 0);
  flameGrad.addColorStop(0, '#ffffff');
  flameGrad.addColorStop(0.45, isClutch ? palette.droneFlameClutch : palette.droneFlameNormal);
  flameGrad.addColorStop(1, 'rgba(0, 174, 239, 0)');
  ctx.beginPath();
  ctx.moveTo(-7, -4.5);
  ctx.lineTo(-8 - flameLen, 0);
  ctx.lineTo(-7, 4.5);
  ctx.closePath();
  ctx.fillStyle = flameGrad;
  ctx.fill();

  // Winged Cloud-Drone body.
  const droneColors = isClutch ? palette.droneFillClutch : palette.droneFillNormal;
  ctx.shadowColor = isClutch ? palette.clutchSecondary : palette.accentNormal;
  ctx.shadowBlur = 22 + comboGlow * 12 + chargeRamp * 12;
  const droneFill = ctx.createLinearGradient(-12, -11, 20, 11);
  droneFill.addColorStop(0, droneColors[0]);
  droneFill.addColorStop(0.45, droneColors[1]);
  droneFill.addColorStop(1, droneColors[2]);
  ctx.beginPath();
  ctx.moveTo(20, 0);
  ctx.lineTo(4, -12);
  ctx.lineTo(-12, -11);
  ctx.lineTo(-6, 0);
  ctx.lineTo(-12, 11);
  ctx.lineTo(4, 12);
  ctx.closePath();
  ctx.fillStyle = droneFill;
  ctx.fill();
  ctx.strokeStyle = isWinter ? '#FDE68A' : '#f8ffff';
  ctx.lineWidth = 1.6 + chargeRamp * 0.5;
  ctx.stroke();

  // Inner chevron accent.
  ctx.beginPath();
  ctx.moveTo(-2, -4.5);
  ctx.lineTo(8, 0);
  ctx.lineTo(-2, 4.5);
  ctx.strokeStyle = isClutch ? palette.droneChevronClutch : palette.droneChevronNormal;
  ctx.lineWidth = 2.1;
  ctx.stroke();

  // Forward parry shield arc (brightens smoothly as #1 approaches).
  ctx.beginPath();
  ctx.arc(4, 0, 20 + shieldFlare * 5 + chargeRamp * 1.5, -0.78, 0.78);
  ctx.strokeStyle = shieldFlare > 0
    ? '#ffffff'
    : isClutch ? palette.droneShieldClutch : palette.droneShieldNormal;
  ctx.lineWidth = 2 + chargeRamp * 1.2 + shieldFlare * 3.5;
  ctx.lineCap = 'round';
  ctx.shadowColor = shieldFlare > 0 ? palette.arcGlow : accent;
  ctx.shadowBlur = 12 + chargeRamp * 10 + shieldFlare * 20;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.restore();

  // IDLE: dark radial backdrop mutes the background core + arrow so they never cut through the menu cards.
  if (idleSoften) {
    const softenRadius = parryRadius * 2.4;
    const soften = ctx.createRadialGradient(cx, cy, 0, cx, cy, softenRadius);
    soften.addColorStop(0, 'rgba(3, 8, 18, 0.95)');
    soften.addColorStop(0.7, 'rgba(3, 8, 18, 0.9)');
    soften.addColorStop(1, 'rgba(3, 8, 18, 0)');
    ctx.save();
    ctx.fillStyle = soften;
    ctx.beginPath();
    ctx.arc(cx, cy, softenRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --- Incoming Pulse Notes (clear #1 vs #2/#3 hierarchy, zero radial tail beams) ---
  if (showNotes && visibleNotes.length > 0) {
    const laneTravel = spawnRadius - parryRadius;

    // Render upcoming notes (#2, #3) first so the single earliest target (#1) always sits on top.
    const drawOrder = nextTargetNote
      ? [...visibleNotes.filter((n) => n.id !== nextTargetNote.id), nextTargetNote]
      : visibleNotes;
    // Waiting rank (#2, #3, ...) by hit order so far-future notes fade further.
    const waitingRank = new Map<number, number>();
    [...visibleNotes]
      .sort((a, b) => a.hitTime - b.hitTime || a.id - b.id)
      .forEach((n, i) => waitingRank.set(n.id, i + 1));

    // Minimal hold tail: a lane-aligned bar behind the head, length proportional to holdDurationMs.
    const drawHoldTail = (note: PulseNote, headRadius: number, color: string, alpha: number) => {
      const durSec = (note.holdDurationMs ?? 0) / 1000;
      const tailRadius = Math.min(
        spawnRadius * 1.04,
        headRadius + (laneTravel * durSec) / note.approachTime,
      );
      if (tailRadius <= headRadius) return;
      const cosA = Math.cos(note.angle);
      const sinA = Math.sin(note.angle);
      const hx = cx + cosA * headRadius;
      const hy = cy + sinA * headRadius;
      const tx = cx + cosA * tailRadius;
      const ty = cy + sinA * tailRadius;

      ctx.save();
      ctx.lineCap = 'round';
      if (isOverclock) {
        // Energy-ribbon hold tail: amber -> electric violet gradient with crisp rim for 148 BPM clarity.
        const ribbonGrad = ctx.createLinearGradient(hx, hy, tx, ty);
        ribbonGrad.addColorStop(0, '#F59E0B');
        ribbonGrad.addColorStop(0.5, '#D946EF');
        ribbonGrad.addColorStop(1, '#A855F7');

        ctx.globalAlpha = Math.min(1, alpha * 0.82);
        ctx.strokeStyle = 'rgba(254, 243, 199, 0.82)';
        ctx.lineWidth = 12;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        ctx.globalAlpha = alpha;
        ctx.strokeStyle = ribbonGrad;
        ctx.lineWidth = 9.2;
        ctx.shadowColor = color;
        ctx.shadowBlur = 11;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Inner bright filament along the energy ribbon.
        ctx.globalAlpha = Math.min(1, alpha * 0.55);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        ctx.globalAlpha = Math.min(1, alpha + 0.16);
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(tx, ty, 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#A855F7';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
      ctx.restore();
    };

    for (const note of drawOrder) {
      const timeRemaining = note.hitTime - trackTime;
      const progress = 1 - timeRemaining / note.approachTime;
      const isNextTarget = nextTargetNote !== null && note.id === nextTargetNote.id;
      const isClutchNote = note.hitTime >= 45;
      const baseRadius = isClutchNote ? 13 : 12.5;
      const radius = spawnRadius - laneTravel * progress;
      const nx = cx + Math.cos(note.angle) * radius;
      const ny = cy + Math.sin(note.angle) * radius;
      const noteColor = isClutchNote ? palette.noteClutch : palette.noteNormal;
      const inSweetSpot = Math.abs(timeRemaining) <= 0.055;
      if (note.type === 'hold') {
        const tailAlpha = isOverclock
          ? (isNextTarget ? 0.88 : 0.56)
          : (isNextTarget ? 0.7 : 0.35);
        drawHoldTail(note, radius, noteColor, tailAlpha);
      }

      ctx.save();

      if (!isNextTarget) {
        // Non-active upcoming notes (#2, #3): much smaller (0.72x) and dim, no white halo/core.
        const pulseSize = baseRadius * 0.72;
        ctx.globalAlpha = (waitingRank.get(note.id) ?? 2) <= 2 ? 0.42 : 0.25;

        if (note.isDouble) {
          ctx.beginPath();
          ctx.arc(nx, ny, pulseSize + 4.2, 0, Math.PI * 2);
          ctx.strokeStyle = palette.noteDoubleRing;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(nx, ny, pulseSize, 0, Math.PI * 2);
        ctx.fillStyle = noteColor;
        ctx.shadowColor = noteColor;
        ctx.shadowBlur = 7;
        ctx.fill();
        ctx.shadowBlur = 0;

        if (isWinter) {
          ctx.beginPath();
          ctx.arc(nx, ny, pulseSize - 0.5, 0, Math.PI * 2);
          ctx.strokeStyle = isClutchNote ? '#F43F5E' : '#FBBF24';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else if (isOverclock) {
          // Slight rim contrast boost on waiting OVERCLOCK notes for peripheral 148 BPM tracking.
          ctx.beginPath();
          ctx.arc(nx, ny, pulseSize - 0.4, 0, Math.PI * 2);
          ctx.strokeStyle = isClutchNote
            ? 'rgba(254, 243, 199, 0.78)'
            : 'rgba(233, 213, 255, 0.88)';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }

        ctx.restore();
        continue;
      }

      // Single earliest unhit note (#1): full brightness, 1.12x pulsing scale, white core & target ring.
      const haloPulse = 0.5 + 0.5 * Math.sin(trackTime * 18);
      const pulseSize = baseRadius * (1.12 + Math.sin(trackTime * 20) * 0.025);

      // Clean pulsing target ring around #1.
      const targetRingRadius = pulseSize * (1.36 + haloPulse * 0.14);
      ctx.save();
      ctx.beginPath();
      ctx.arc(nx, ny, targetRingRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.78 + haloPulse * 0.22})`;
      ctx.lineWidth = 2.4;
      ctx.shadowColor = palette.noteSweetGlow;
      ctx.shadowBlur = 16;
      ctx.stroke();
      ctx.restore();

      // Double-tap indicator accent ring.
      if (note.isDouble) {
        ctx.beginPath();
        ctx.arc(nx, ny, pulseSize + 4.5, 0, Math.PI * 2);
        ctx.strokeStyle = palette.noteDoubleRing;
        ctx.lineWidth = 2.1;
        ctx.stroke();
      }

      // Main pulse orb body.
      ctx.beginPath();
      ctx.arc(nx, ny, pulseSize, 0, Math.PI * 2);
      ctx.fillStyle = noteColor;
      ctx.shadowColor = '#FFFFFF';
      ctx.shadowBlur = 26;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Crisp bright white rim on #1 (paired with festive gold inner accent on Winter).
      ctx.beginPath();
      ctx.arc(nx, ny, pulseSize, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      if (isWinter) {
        ctx.beginPath();
        ctx.arc(nx, ny, pulseSize - 2.2, 0, Math.PI * 2);
        ctx.strokeStyle = '#FBBF24';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // Crisp white inner core on #1 for instant hit-order clarity across all 3 editions.
      ctx.beginPath();
      ctx.arc(nx, ny, pulseSize * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      // Contracting timing ring flashes crisp white/gold in the strike window.
      const timingRadius = pulseSize + Math.max(0, 1 - progress) * 30;
      ctx.beginPath();
      ctx.arc(nx, ny, timingRadius, 0, Math.PI * 2);
      ctx.strokeStyle = inSweetSpot
        ? palette.noteSweetSpot
        : `rgba(255, 255, 255, ${0.48 + progress * 0.5})`;
      ctx.lineWidth = inSweetSpot ? 3.4 : 2.3;
      ctx.shadowColor = palette.noteSweetGlow;
      ctx.shadowBlur = inSweetSpot ? 16 : 10;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.restore();
    }
  }

  // Active hold: shrinking tail bar into the parry ring + thin progress ring around the core.
  if (showNotes) {
    for (const note of notes) {
      if (note.type !== 'hold' || note.holdState !== 'holding') continue;
      const endTime = note.endTime ?? note.hitTime;
      const remaining = Math.max(0, endTime - trackTime);
      const tailRadius = Math.min(spawnRadius, parryRadius + ((spawnRadius - parryRadius) * remaining) / note.approachTime);
      const holdColor = note.hitTime >= 45 ? palette.noteClutch : palette.noteNormal;
      const cosA = Math.cos(note.angle);
      const sinA = Math.sin(note.angle);
      const hx = cx + cosA * parryRadius;
      const hy = cy + sinA * parryRadius;
      const tx = cx + cosA * tailRadius;
      const ty = cy + sinA * tailRadius;
      ctx.save();
      ctx.lineCap = 'round';
      if (isOverclock) {
        ctx.globalAlpha = 0.74;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.lineWidth = 11.5;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = holdColor;
        ctx.lineWidth = 9;
        ctx.shadowColor = holdColor;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.globalAlpha = 1;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(tx, ty, 4.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = holdColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = holdColor;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }

      const progress = Math.max(0, Math.min(1, note.holdProgress ?? 0));
      if (isOverclock) {
        // Energy-ribbon hold tail: amber -> electric violet gradient + inward-flowing sparks.
        const activeRibbon = ctx.createLinearGradient(hx, hy, tx, ty);
        activeRibbon.addColorStop(0, '#F59E0B');
        activeRibbon.addColorStop(0.5, '#D946EF');
        activeRibbon.addColorStop(1, '#A855F7');

        ctx.globalAlpha = 0.84;
        ctx.strokeStyle = 'rgba(254, 243, 199, 0.86)';
        ctx.lineWidth = 12.2;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        ctx.globalAlpha = 0.96;
        ctx.strokeStyle = activeRibbon;
        ctx.lineWidth = 9.4;
        ctx.shadowColor = holdColor;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Inner bright filament + small spark beads streaming inward toward the parry ring.
        const tailLen = tailRadius - parryRadius;
        if (tailLen > 10 && !reducedMotion) {
          const sparkCount = 3;
          for (let s = 0; s < sparkCount; s++) {
            const flow = ((trackTime * 2.8 + progress * 1.4 + s / sparkCount) % 1);
            const r = tailRadius - flow * tailLen;
            const sx = cx + cosA * r;
            const sy = cy + sinA * r;
            const sparkAlpha = Math.sin(flow * Math.PI) * (0.65 + progress * 0.35);
            ctx.globalAlpha = sparkAlpha;
            ctx.fillStyle = s % 2 === 0 ? '#FEF3C7' : '#F5D0FE';
            ctx.beginPath();
            ctx.arc(sx, sy, 2.4 + progress * 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        ctx.globalAlpha = 1;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(tx, ty, 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#A855F7';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = holdColor;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }

      const ringRadius = parryRadius * 0.62;
      if (isOverclock) {
        // Thicker, clearer progress ring with brightness ramping up as holdProgress goes 0 -> 1.
        const ringPulse = reducedMotion ? 1 : 0.92 + Math.sin(trackTime * 18) * 0.08 * progress;
        const ringGrad = ctx.createLinearGradient(cx - ringRadius, cy, cx + ringRadius, cy);
        ringGrad.addColorStop(0, '#F59E0B');
        ringGrad.addColorStop(0.55, '#FDE68A');
        ringGrad.addColorStop(1, '#C084FC');

        ctx.globalAlpha = 0.32;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = Math.min(1, (0.68 + progress * 0.32) * ringPulse);
        ctx.strokeStyle = ringGrad;
        ctx.lineWidth = 4.4 + progress * 1.2;
        ctx.lineCap = 'round';
        ctx.shadowColor = progress > 0.65 ? '#FDE68A' : '#A855F7';
        ctx.shadowBlur = 10 + progress * 10;
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        ctx.globalAlpha = 0.28;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, ringRadius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Completed Hold Note shockwave ring (OVERCLOCK only) centered on the struck lane point.
    if (isOverclock) {
      for (const note of notes) {
        if (note.type !== 'hold' || note.holdState !== 'completed') continue;
        const endTime = note.endTime ?? note.hitTime;
        const age = trackTime - endTime;
        if (age < -0.14 || age > 0.36) continue;
        const norm = Math.max(0, Math.min(1, (age + 0.04) / 0.4));
        const fade = 1 - norm;
        const lx = cx + Math.cos(note.angle) * parryRadius;
        const ly = cy + Math.sin(note.angle) * parryRadius;
        const shockR = 14 + norm * 34;

        ctx.save();
        ctx.globalAlpha = fade * 0.85;
        ctx.strokeStyle = norm < 0.45 ? '#FDE68A' : '#C084FC';
        ctx.lineWidth = 3.2 * fade + 0.8;
        ctx.shadowColor = '#F59E0B';
        ctx.shadowBlur = 12 * fade;
        ctx.beginPath();
        ctx.arc(lx, ly, shockR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // Burst particles (velocity sparks in Overdrive, faceted frost crystals in Winter).
  for (const particle of particles) {
    const alpha = Math.max(0, particle.life / particle.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = particle.color;
    ctx.strokeStyle = particle.color;
    ctx.shadowColor = particle.color;
    ctx.shadowBlur = 10;
    ctx.translate(particle.x, particle.y);

    if (palette.particleShape === 'crystal') {
      ctx.rotate((particle.rotation ?? 0) + (1 - alpha) * 2.2);
      const r = particle.size * 1.35;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.55, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.55, 0);
      ctx.closePath();
      ctx.fill();
    } else {
      const angle = Math.atan2(particle.vy, particle.vx);
      ctx.rotate(angle);
      const len = particle.size * 2.1;
      const w = particle.size * 0.72;
      ctx.beginPath();
      ctx.moveTo(len, 0);
      ctx.lineTo(0, w);
      ctx.lineTo(-len * 0.7, 0);
      ctx.lineTo(0, -w);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;

  // Shockwave rings & directional parry arcs (frosted ice-crystal facets in Winter).
  if (
    feedback &&
    (feedback.judgment === 'PERFECT' || feedback.judgment === 'GREAT') &&
    feedbackAge >= 0 &&
    feedbackAge < 0.5
  ) {
    const shockFade = 1 - feedbackAge / 0.5;
    const arcFade = Math.max(0, 1 - feedbackAge / 0.4);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    // Primary shockwave ring.
    ctx.globalAlpha = shockFade;
    ctx.beginPath();
    ctx.arc(cx, cy, parryRadius * 0.88 + feedbackAge * minDim * 0.56, 0, Math.PI * 2);
    ctx.strokeStyle = isClutch ? palette.shockwaveClutch : palette.shockwaveNormal;
    ctx.lineWidth = 3.5 * shockFade;
    ctx.shadowColor = isClutch ? palette.clutchSecondary : accent;
    ctx.shadowBlur = 20;
    ctx.stroke();

    // Secondary echo shockwave on PERFECT.
    if (feedback.judgment === 'PERFECT' && feedbackAge < 0.42) {
      const innerFade = 1 - feedbackAge / 0.42;
      ctx.globalAlpha = innerFade * 0.72;
      ctx.beginPath();
      ctx.arc(cx, cy, parryRadius * 0.8 + feedbackAge * minDim * 0.36, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2 * innerFade;
      ctx.stroke();
    }

    if (arcFade > 0) {
      const arcSpan = 0.28 + feedbackAge * 2.2;
      ctx.globalAlpha = arcFade;
      ctx.beginPath();
      ctx.arc(cx, cy, parryRadius * 1.12, impactAngle - arcSpan, impactAngle + arcSpan);
      ctx.strokeStyle = palette.arcPrimary;
      ctx.lineWidth = 5.5 * arcFade;
      ctx.shadowColor = palette.arcGlow;
      ctx.shadowBlur = 26;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, parryRadius * 1.2, impactAngle - arcSpan * 0.8, impactAngle + arcSpan * 0.8);
      ctx.strokeStyle = isClutch ? palette.arcSecondaryClutch : palette.arcSecondaryNormal;
      ctx.lineWidth = 2.4 * arcFade;
      ctx.stroke();

      // Frosted ice-crystal spikes radiating along the parry arc in Winter mode.
      if (isWinter) {
        const spikes = 7;
        ctx.strokeStyle = isClutch ? palette.clutchSecondary : '#E0F2FE';
        ctx.lineWidth = 2 * arcFade;
        for (let s = 0; s < spikes; s++) {
          const frac = (s / (spikes - 1)) * 2 - 1;
          const a = impactAngle + frac * arcSpan * 0.88;
          const innerR = parryRadius * 1.07;
          const outerR = parryRadius * (1.24 + (1 - Math.abs(frac)) * 0.14);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
          ctx.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  } else if (feedback?.judgment === 'GOOD' && feedbackAge >= 0 && feedbackAge < 0.28) {
    const goodFade = 1 - feedbackAge / 0.28;
    const arcSpan = 0.2 + feedbackAge * 1.2;
    ctx.save();
    ctx.globalAlpha = goodFade * 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, parryRadius * 1.1, impactAngle - arcSpan, impactAngle + arcSpan);
    ctx.strokeStyle = palette.goodArc;
    ctx.lineWidth = 3.5 * goodFade;
    ctx.lineCap = 'round';
    ctx.shadowColor = palette.goodArc;
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.restore();
  }

  // Floating judgment label centered inside the SkyCore, clear of all 4 lanes.
  if (feedback && feedbackAge >= 0 && feedbackAge < 0.62 && !resumeCountdown) {
    const popScale = 1 + Math.max(0, 1 - feedbackAge / 0.12) * 0.18;
    const judgeAlpha = feedbackAge < 0.2 ? 1 : Math.max(0, 1 - (feedbackAge - 0.2) / 0.42);
    const judgeY = cy - (combo >= 2 && showNotes ? 9 : 0) - feedbackAge * 12;
    const judgeColor = palette.judgmentColors[feedback.judgment] ?? '#ffffff';
    const judgeText = feedback.judgment.toUpperCase();
    const isMiss = feedback.judgment === 'MISS';
    const isGood = feedback.judgment === 'GOOD';
    const judgeGlow = isMiss
      ? '#FF2E5B'
      : isGood
        ? '#F59E0B'
        : judgeColor;

    // Soft radial dark glow locked to the core center — fades cleanly to transparent at the inner core rim.
    const coreGlowRadius = Math.max(coreRadius * 0.96, parryRadius * 0.56);
    ctx.save();
    ctx.globalAlpha = judgeAlpha;
    const textBackdrop = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreGlowRadius);
    textBackdrop.addColorStop(0, 'rgba(5, 8, 16, 0.72)');
    textBackdrop.addColorStop(0.58, 'rgba(5, 8, 16, 0.38)');
    textBackdrop.addColorStop(1, 'rgba(5, 8, 16, 0)');
    ctx.fillStyle = textBackdrop;
    ctx.beginPath();
    ctx.arc(cx, cy, coreGlowRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(cx, judgeY);
    ctx.scale(popScale, popScale);
    ctx.globalAlpha = judgeAlpha;

    ctx.font = '900 22px "JetBrains Sans", "Segoe UI", ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    // Pass 1: crisp dark outer stroke for strong readability across all 3 themes
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(5, 8, 16, 0.92)';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeText(judgeText, 0, 0);
    // Pass 2: tier-colored fill with matching glow
    ctx.fillStyle = judgeColor;
    ctx.shadowColor = judgeGlow;
    ctx.shadowBlur = 14;
    ctx.fillText(judgeText, 0, 0);
    ctx.restore();
  }

  // Crisp center combo readout inside the dark core backing disc during active play.
  if (showNotes && combo >= 2 && !resumeCountdown && trackTime >= beatDuration * 4) {
    const comboScale = 1 + corePunch * 0.45;
    const comboY = cy + 19;
    ctx.save();
    ctx.translate(cx, comboY);
    ctx.scale(comboScale, comboScale);
    ctx.beginPath();
    ctx.ellipse(0, 0, 30, 13, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 2, 12, 0.58)';
    ctx.fill();
    ctx.font = '800 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = 'rgba(4, 3, 14, 0.95)';
    ctx.shadowColor = 'rgba(2, 1, 10, 0.92)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 1;
    const comboLabel = `${combo}×`;
    ctx.strokeText(comboLabel, 0, 0);
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = isClutch ? palette.countdownGo : '#F8FAFC';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 8;
    ctx.fillText(comboLabel, 0, 0);
    ctx.restore();
  }

  // Helper to draw countdown status banner cleanly below the Parry Ring (never overlapping core/parry rings).
  const drawCountdownStatusPill = (text: string) => {
    const bannerY = Math.min(height - 26, cy + parryRadius + Math.max(30, parryRadius * 0.28));
    ctx.save();
    ctx.font = '800 11px "JetBrains Mono", monospace';
    ctx.letterSpacing = '0.22em';
    const textW = ctx.measureText(text).width;
    const pillW = Math.max(118, textW + 28);
    const pillH = 24;
    const rx = cx - pillW / 2;
    const ry = bannerY - pillH / 2;

    ctx.fillStyle = 'rgba(6, 5, 16, 0.88)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.25;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.roundRect(rx, ry, pillW, pillH, 4);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = 'rgba(4, 3, 14, 0.94)';
    ctx.strokeText(text, cx, bannerY + 0.5);
    ctx.fillStyle = '#F8FAFC';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 8;
    ctx.fillText(text, cx, bannerY + 0.5);
    ctx.restore();
  };

  // Snappy 3 - 2 - 1 Resume Countdown (when unpausing mid-song).
  if (resumeCountdown) {
    const scale = 1 + (1 - resumeCountdown.progress) * 0.24;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(4, 3, 14, 0.96)';
    ctx.shadowColor = 'rgba(2, 1, 10, 0.92)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 2;
    ctx.font = '900 76px "JetBrains Mono", monospace';
    ctx.strokeText(resumeCountdown.label, 0, 0);
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = palette.countdownGo;
    ctx.shadowColor = palette.countdownGo;
    ctx.shadowBlur = 24;
    ctx.fillText(resumeCountdown.label, 0, 0);
    ctx.restore();

    drawCountdownStatusPill('RESUMING');
  } else if (showNotes && trackTime < beatDuration * 4) {
    // BPM-locked 3 - 2 - 1 - GO! start countdown.
    const clamped = Math.max(0, trackTime);
    const beatIdx = Math.min(3, Math.floor(clamped / beatDuration));
    const localFrac = (clamped - beatIdx * beatDuration) / beatDuration;
    const isGo = beatIdx === 3;
    const label = COUNTDOWN_LABELS[beatIdx];
    const scale = 1 + (1 - localFrac) * 0.22;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.globalAlpha = isGo ? Math.max(0, 1 - localFrac * 0.85) : 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(4, 3, 14, 0.96)';
    ctx.shadowColor = 'rgba(2, 1, 10, 0.92)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 2;
    ctx.font = isGo
      ? '900 52px "JetBrains Mono", monospace'
      : '900 76px "JetBrains Mono", monospace';
    ctx.strokeText(label, 0, 0);
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = isGo ? palette.countdownGo : palette.countdownNum;
    ctx.shadowColor = isGo ? palette.countdownGo : accent;
    ctx.shadowBlur = isGo ? 26 : 22;
    ctx.fillText(label, 0, 0);
    ctx.restore();

    if (!isGo) {
      drawCountdownStatusPill('GET READY');
    }
  }

  // Miss vignette flash.
  if (missFlash > 0) {
    ctx.save();
    const vignette = ctx.createRadialGradient(
      width / 2,
      height / 2,
      minDim * 0.2,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.78,
    );
    vignette.addColorStop(0, 'rgba(255, 18, 60, 0)');
    vignette.addColorStop(0.58, 'rgba(255, 18, 60, 0)');
    vignette.addColorStop(1, `rgba(255, 20, 54, ${missFlash * 0.62})`);
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Dim canvas glow cleanly behind the RESULT or PAUSED tactical card.
  if (dimBackdrop) {
    ctx.save();
    ctx.fillStyle = palette.resultDimOverlay;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}
