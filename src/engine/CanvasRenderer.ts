import { BEAT_DURATION } from '../audio/BeatSequencer';
import type { ThemeConfig } from '../themes';
import type { HitFeedback, Particle, PulseNote } from './type';

const COUNTDOWN_LABELS = ['3', '2', '1', 'GO!'];

export interface DroneTrailPoint {
  angle: number;
  life: number;
}

export interface ResumeCountdownState {
  label: string;
  progress: number;
}

function angleToLaneIndex(angle: number): number {
  const normalized = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return Math.round(normalized / (Math.PI / 2)) % 4;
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
): void {
  const palette = theme.canvas;
  const isWinter = theme.id === 'winter';

  const cx = width / 2 + Math.sin(trackTime * 61) * shake;
  const minDim = Math.min(width, height);
  const spawnRadius = minDim * 0.355;
  const parryRadius = minDim * 0.145;
  const hudClearance = width <= 540 ? 164 : 120;
  const cy = Math.max(height * 0.565, spawnRadius + hudClearance) + Math.cos(trackTime * 47) * shake;

  const beatPhase = (((trackTime % BEAT_DURATION) + BEAT_DURATION) % BEAT_DURATION) / BEAT_DURATION;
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

  // Compute active lane telegraphing for notes within [-80 ms, +300 ms].
  const laneCharge = [0, 0, 0, 0];
  if (showNotes) {
    for (const note of notes) {
      if (note.resolved) continue;
      const timeRemaining = note.hitTime - trackTime;
      if (timeRemaining >= -0.08 && timeRemaining <= 0.3) {
        const lane = angleToLaneIndex(note.angle);
        const closeness = 1 - Math.max(0, timeRemaining) / 0.3;
        laneCharge[lane] = Math.max(laneCharge[lane], 0.25 + closeness * 0.75);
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

  // Four cardinal lane rails with active telegraph charge (< 300 ms).
  for (let lane = 0; lane < 4; lane++) {
    const angle = (lane * Math.PI) / 2;
    const charge = laneCharge[lane];
    const outerX = cx + Math.cos(angle) * spawnRadius;
    const outerY = cy + Math.sin(angle) * spawnRadius;
    const innerX = cx + Math.cos(angle) * parryRadius * 0.8;
    const innerY = cy + Math.sin(angle) * parryRadius * 0.8;
    const guide = ctx.createLinearGradient(innerX, innerY, outerX, outerY);
    if (charge > 0) {
      const stops = isClutch ? palette.laneChargeClutch : palette.laneChargeNormal;
      guide.addColorStop(0, stops[0]);
      guide.addColorStop(0.35, stops[1]);
      guide.addColorStop(1, stops[2]);
    } else {
      guide.addColorStop(0, palette.laneIdleStops[0]);
      guide.addColorStop(0.28, palette.laneIdleStops[1]);
      guide.addColorStop(1, palette.laneIdleStops[2]);
    }

    ctx.beginPath();
    ctx.moveTo(innerX, innerY);
    ctx.lineTo(outerX, outerY);
    ctx.strokeStyle = guide;
    ctx.lineWidth = 2 + charge * 3.5;
    if (charge > 0) {
      ctx.shadowColor = accent;
      ctx.shadowBlur = 16 * charge;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Glowing target reticle arc on the parry ring when lane is charged.
    if (charge > 0) {
      const arcSpan = 0.2 + charge * 0.14;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, parryRadius, angle - arcSpan, angle + arcSpan);
      ctx.strokeStyle = palette.arcPrimary;
      ctx.lineWidth = 3.5 + charge * 3;
      ctx.lineCap = 'round';
      ctx.shadowColor = accent;
      ctx.shadowBlur = 22;
      ctx.stroke();
      ctx.restore();
    }

    // Outer spawn anchor node (festive crimson-gold diamond in winter, glowing node in overdrive).
    ctx.save();
    ctx.translate(outerX, outerY);
    ctx.fillStyle = charge > 0 ? '#ffffff' : isWinter ? '#F43F5E' : accent;
    ctx.shadowColor = isWinter ? '#FBBF24' : accent;
    ctx.shadowBlur = 12 + charge * 10;
    if (isWinter) {
      const s = 5.2 + charge * 2.6;
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-s / 2, -s / 2, s, s);
      ctx.strokeStyle = '#FBBF24';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(-s / 2 - 1.5, -s / 2 - 1.5, s + 3, s + 3);
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, 3 + charge * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.shadowBlur = 0;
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
  const orbitAngle = droneAngle + Math.sin(trackTime * 0.8) * 0.025;
  const dx = cx + Math.cos(orbitAngle) * parryRadius;
  const dy = cy + Math.sin(orbitAngle) * parryRadius;

  if (droneTrail.length > 1) {
    ctx.save();
    ctx.beginPath();
    for (const [index, point] of [...droneTrail].reverse().entries()) {
      const trailX = cx + Math.cos(point.angle) * parryRadius;
      const trailY = cy + Math.sin(point.angle) * parryRadius;
      if (index === 0) ctx.moveTo(trailX, trailY);
      else ctx.lineTo(trailX, trailY);
    }
    ctx.strokeStyle = isClutch ? palette.droneTrailClutch : palette.droneTrailNormal;
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.shadowColor = isClutch ? palette.clutchSecondary : accent;
    ctx.shadowBlur = 16;
    ctx.globalAlpha = Math.min(1, droneTrail[0].life / 0.16);
    ctx.stroke();
    ctx.restore();
  }

  const shieldFlare = feedback && feedback.judgment !== 'MISS' && feedbackAge >= 0 && feedbackAge < 0.16
    ? 1 - feedbackAge / 0.16
    : 0;

  ctx.save();
  ctx.translate(dx, dy);
  ctx.rotate(orbitAngle);

  // Rear thruster flame plume.
  const flameLen = 11 + kickPulse * 8 + Math.sin(trackTime * 48) * 3;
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
  ctx.shadowBlur = 22 + comboGlow * 12;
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
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Inner chevron accent.
  ctx.beginPath();
  ctx.moveTo(-2, -4.5);
  ctx.lineTo(8, 0);
  ctx.lineTo(-2, 4.5);
  ctx.strokeStyle = isClutch ? palette.droneChevronClutch : palette.droneChevronNormal;
  ctx.lineWidth = 2.1;
  ctx.stroke();

  // Forward parry shield arc.
  ctx.beginPath();
  ctx.arc(4, 0, 20 + shieldFlare * 5, -0.78, 0.78);
  ctx.strokeStyle = shieldFlare > 0
    ? '#ffffff'
    : isClutch ? palette.droneShieldClutch : palette.droneShieldNormal;
  ctx.lineWidth = 2 + shieldFlare * 3.5;
  ctx.lineCap = 'round';
  ctx.shadowColor = shieldFlare > 0 ? palette.arcGlow : accent;
  ctx.shadowBlur = 12 + shieldFlare * 20;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.restore();

  // --- Incoming Pulse Notes / Drones with Directional Comet Tails ---
  if (showNotes) {
    const laneTravel = spawnRadius - parryRadius;
    for (const note of notes) {
      if (note.resolved) continue;
      const timeRemaining = note.hitTime - trackTime;
      const progress = 1 - timeRemaining / note.approachTime;
      if (progress < 0 || progress > 1.15) continue;

      const isClutchNote = note.hitTime >= 45;
      const radius = spawnRadius - laneTravel * progress;
      const nx = cx + Math.cos(note.angle) * radius;
      const ny = cy + Math.sin(note.angle) * radius;
      const pulseSize = (isClutchNote ? 13 : 12.5) + Math.sin(trackTime * 20 + note.id) * 1.4;
      const tailLen = laneTravel * (isClutchNote ? 0.24 : 0.17);
      const tailRadius = Math.min(spawnRadius, radius + tailLen);
      const tx = cx + Math.cos(note.angle) * tailRadius;
      const ty = cy + Math.sin(note.angle) * tailRadius;

      const perpX = -Math.sin(note.angle) * pulseSize * 0.72;
      const perpY = Math.cos(note.angle) * pulseSize * 0.72;
      const tailGrad = ctx.createLinearGradient(nx, ny, tx, ty);
      tailGrad.addColorStop(0, isClutchNote ? palette.noteTailClutch : palette.noteTailNormal);
      if (isWinter && !isClutchNote) {
        tailGrad.addColorStop(0.55, 'rgba(251, 191, 36, 0.36)');
      }
      tailGrad.addColorStop(1, 'rgba(255, 85, 121, 0)');
      ctx.beginPath();
      ctx.moveTo(nx + perpX, ny + perpY);
      ctx.lineTo(tx, ty);
      ctx.lineTo(nx - perpX, ny - perpY);
      ctx.closePath();
      ctx.fillStyle = tailGrad;
      ctx.fill();

      // Double-tap indicator accent ring.
      if (note.isDouble) {
        ctx.beginPath();
        ctx.arc(nx, ny, pulseSize + 5.5, 0, Math.PI * 2);
        ctx.strokeStyle = palette.noteDoubleRing;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // Main pulse orb / incoming drone body.
      const noteColor = isClutchNote ? palette.noteClutch : palette.noteNormal;
      ctx.beginPath();
      ctx.arc(nx, ny, pulseSize, 0, Math.PI * 2);
      ctx.fillStyle = noteColor;
      ctx.shadowColor = noteColor;
      ctx.shadowBlur = isClutchNote ? 24 : 20;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Festive crimson + warm gold trim on incoming Winter drones from second 0 to 60.
      if (isWinter) {
        ctx.beginPath();
        ctx.arc(nx, ny, pulseSize - 0.5, 0, Math.PI * 2);
        ctx.strokeStyle = isClutchNote ? '#F43F5E' : '#FBBF24';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Crisp inward-pointing gold chevron accent.
        const inwardAngle = note.angle + Math.PI;
        ctx.save();
        ctx.translate(nx, ny);
        ctx.rotate(inwardAngle);
        ctx.beginPath();
        ctx.moveTo(5.5, 0);
        ctx.lineTo(-2.5, -5);
        ctx.lineTo(-2.5, 5);
        ctx.closePath();
        ctx.fillStyle = isClutchNote ? '#FFFBEB' : '#FDE68A';
        ctx.fill();
        ctx.restore();
      } else {
        // Hot white center core (Overdrive).
        ctx.beginPath();
        ctx.arc(nx, ny, pulseSize * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = '#fff9fc';
        ctx.fill();
      }

      // Contracting timing halo flashes crisp white/gold in the strike window.
      const inSweetSpot = Math.abs(timeRemaining) <= 0.055;
      const timingRadius = pulseSize + Math.max(0, 1 - progress) * 32;
      ctx.beginPath();
      ctx.arc(nx, ny, timingRadius, 0, Math.PI * 2);
      ctx.strokeStyle = inSweetSpot
        ? palette.noteSweetSpot
        : isWinter
          ? `rgba(254, 243, 199, ${0.28 + progress * 0.56})`
          : `rgba(255, 242, 248, ${0.24 + progress * 0.56})`;
      ctx.lineWidth = inSweetSpot ? 3.2 : 2;
      if (inSweetSpot) {
        ctx.shadowColor = palette.noteSweetGlow;
        ctx.shadowBlur = 14;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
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
    ctx.save();
    ctx.translate(cx, cy - feedbackAge * 12);
    ctx.scale(popScale, popScale);
    ctx.globalAlpha = 1 - feedbackAge / 0.62;
    ctx.font = '900 22px "JetBrains Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(3, 12, 26, 0.9)';
    ctx.strokeText(feedback.judgment, 0, 0);
    ctx.fillStyle = palette.judgmentColors[feedback.judgment] ?? '#ffffff';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 16;
    ctx.fillText(feedback.judgment, 0, 0);
    ctx.restore();
  }

  // Snappy 3 - 2 - 1 Resume Countdown (when unpausing mid-song).
  if (resumeCountdown) {
    const scale = 1 + (1 - resumeCountdown.progress) * 0.24;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(3, 12, 26, 0.9)';
    ctx.font = '900 76px "JetBrains Mono", monospace';
    ctx.strokeText(resumeCountdown.label, 0, 0);
    ctx.fillStyle = palette.countdownGo;
    ctx.shadowColor = palette.countdownGo;
    ctx.shadowBlur = 28;
    ctx.fillText(resumeCountdown.label, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(234, 252, 255, 0.92)';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 10;
    ctx.font = '800 10px "JetBrains Mono", monospace';
    ctx.letterSpacing = '0.24em';
    ctx.fillText('RESUMING', cx, cy + 52);
    ctx.restore();
  } else if (showNotes && trackTime < BEAT_DURATION * 4) {
    // 128 BPM-locked 3 - 2 - 1 - GO! start countdown.
    const clamped = Math.max(0, trackTime);
    const beatIdx = Math.min(3, Math.floor(clamped / BEAT_DURATION));
    const localFrac = (clamped - beatIdx * BEAT_DURATION) / BEAT_DURATION;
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
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(3, 12, 26, 0.86)';
    ctx.font = isGo
      ? '900 60px "JetBrains Mono", monospace'
      : '900 76px "JetBrains Mono", monospace';
    ctx.strokeText(label, 0, 0);
    ctx.fillStyle = isGo ? palette.countdownGo : palette.countdownNum;
    ctx.shadowColor = isGo ? palette.countdownGo : accent;
    ctx.shadowBlur = isGo ? 32 : 26;
    ctx.fillText(label, 0, 0);
    ctx.restore();

    if (!isGo) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(234, 252, 255, 0.9)';
      ctx.shadowColor = accent;
      ctx.shadowBlur = 10;
      ctx.font = '800 10px "JetBrains Mono", monospace';
      ctx.letterSpacing = '0.24em';
      ctx.fillText('GET READY', cx, cy + 52);
      ctx.restore();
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
