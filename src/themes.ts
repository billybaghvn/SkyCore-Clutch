export type ThemeId = 'overdrive' | 'winter' | 'overclock';

export interface ThemeCanvasPalette {
  bgStops: [string, string, string];
  bgClutchStops: [string, string, string];
  haloNormal: [string, string, string];
  haloClutch: [string, string, string];
  accentNormal: string;
  accentClutch: string;
  clutchSecondary: string;
  ambientStyle: 'starfield' | 'snowflakes' | 'sparks';
  ambientPrimary: string;
  ambientSecondary: string;
  reticlePrimaryNormal: string;
  reticleSecondaryNormal: string;
  reticlePrimaryClutch: string;
  reticleSecondaryClutch: string;
  beatRingNormal: string;
  beatRingClutch: string;
  laneIdleStops: [string, string, string];
  laneChargeNormal: [string, string, string];
  laneChargeClutch: [string, string, string];
  parryRingNormal: string;
  parryRingClutch: string;
  eqPrimaryNormal: string;
  eqPrimaryClutch: string;
  eqSecondary: string;
  turbineNormal: string;
  turbineClutch: string;
  innerGeoNormal: string;
  innerGeoClutch: string;
  coreStopsNormal: [string, string, string, string];
  coreStopsClutch: [string, string, string, string];
  coreRim: string;
  comboGlow: string;
  droneTrailNormal: string;
  droneTrailClutch: string;
  droneFillNormal: [string, string, string];
  droneFillClutch: [string, string, string];
  droneChevronNormal: string;
  droneChevronClutch: string;
  droneShieldNormal: string;
  droneShieldClutch: string;
  droneFlameNormal: string;
  droneFlameClutch: string;
  noteNormal: string;
  noteClutch: string;
  noteTailNormal: string;
  noteTailClutch: string;
  noteDoubleRing: string;
  noteSweetSpot: string;
  noteSweetGlow: string;
  shockwaveNormal: string;
  shockwaveClutch: string;
  arcPrimary: string;
  arcGlow: string;
  arcSecondaryNormal: string;
  arcSecondaryClutch: string;
  goodArc: string;
  judgmentColors: {
    PERFECT: string;
    GREAT: string;
    GOOD: string;
    MISS: string;
  };
  particleColors: {
    PERFECT: string[];
    GREAT: string[];
    GOOD: string[];
    MISS: string[];
  };
  particleShape: 'spark' | 'crystal';
  countdownGo: string;
  countdownNum: string;
  resultDimOverlay: string;
}

export interface ThemeConfig {
  id: ThemeId;
  name: string;
  shortName: string;
  editionTag: string;
  tagline: string;
  musicHint: string;
  bpm: number;
  swatches: [string, string, string];
  cssVars: Record<string, string>;
  canvas: ThemeCanvasPalette;
}

export const THEME_STORAGE_KEY = 'skycore-clutch-theme';

export const THEMES: Record<ThemeId, ThemeConfig> = {
  overdrive: {
    id: 'overdrive',
    name: 'SKYCORE OVERDRIVE',
    shortName: 'OVERDRIVE',
    editionTag: 'CLOUD9 EDITION',
    tagline: 'One beat. One parry. Hold the line.',
    musicHint: '128 BPM · 3-ACT SYNTHWAVE MIX',
    bpm: 128,
    swatches: ['#00AEEF', '#FF3EC9', '#FBBF24'],
    cssVars: {
      '--bg-void': '#050D1A',
      '--bg-panel': 'rgba(5, 13, 26, 0.88)',
      '--bg-panel-solid': '#071326',
      '--bg-elevated': 'rgba(8, 22, 44, 0.84)',
      '--accent': '#00AEEF',
      '--accent-bright': '#72F1FF',
      '--accent-dim': 'rgba(0, 174, 239, 0.2)',
      '--accent-border': 'rgba(0, 174, 239, 0.5)',
      '--clutch': '#FF3EC9',
      '--clutch-gold': '#FBBF24',
      '--text-primary': '#F5FAFF',
      '--text-secondary': 'rgba(218, 239, 255, 0.78)',
      '--text-muted': 'rgba(164, 206, 234, 0.6)',
      '--border-subtle': 'rgba(142, 214, 255, 0.2)',
      '--border-strong': 'rgba(0, 174, 239, 0.65)',
      '--danger': '#FF4769',
      '--pro-bar': '#E6F4FF',
      '--cta-text': '#031120',
      '--cta-bg': 'linear-gradient(108deg, #007FD4 0%, #00AEEF 56%, #74F2FF 100%)',
      '--cta-glow': 'rgba(0, 174, 239, 0.42)',
      '--scanline': 'rgba(0, 174, 239, 0.04)',
      '--grid-line': 'rgba(0, 174, 239, 0.055)',
    },
    canvas: {
      bgStops: ['#050D1A', '#040B16', '#071B34'],
      bgClutchStops: ['#160B28', '#09091A', '#240E2B'],
      haloNormal: ['rgba(0, 174, 239, 0.22)', 'rgba(0, 120, 195, 0.07)', 'rgba(5, 13, 26, 0)'],
      haloClutch: ['rgba(255, 62, 201, 0.24)', 'rgba(251, 191, 36, 0.09)', 'rgba(10, 8, 24, 0)'],
      accentNormal: '#00AEEF',
      accentClutch: '#FF3EC9',
      clutchSecondary: '#FBBF24',
      ambientStyle: 'starfield',
      ambientPrimary: '#D4F2FF',
      ambientSecondary: '#00AEEF',
      reticlePrimaryNormal: 'rgba(0, 174, 239, 0.28)',
      reticleSecondaryNormal: 'rgba(148, 212, 248, 0.12)',
      reticlePrimaryClutch: 'rgba(255, 92, 214, 0.32)',
      reticleSecondaryClutch: 'rgba(251, 191, 36, 0.16)',
      beatRingNormal: '#5EE7FF',
      beatRingClutch: '#FF6FE0',
      laneIdleStops: ['rgba(94, 231, 255, 0.56)', 'rgba(0, 174, 239, 0.22)', 'rgba(0, 174, 239, 0.035)'],
      laneChargeNormal: ['rgba(245, 250, 255, 0.96)', 'rgba(0, 174, 239, 0.78)', 'rgba(0, 174, 239, 0.14)'],
      laneChargeClutch: ['rgba(255, 245, 252, 0.96)', 'rgba(255, 62, 201, 0.8)', 'rgba(251, 191, 36, 0.18)'],
      parryRingNormal: 'rgba(64, 216, 255, 0.92)',
      parryRingClutch: 'rgba(255, 96, 212, 0.96)',
      eqPrimaryNormal: 'rgba(0, 174, 239, 0.76)',
      eqPrimaryClutch: 'rgba(255, 86, 210, 0.8)',
      eqSecondary: 'rgba(245, 250, 255, 0.54)',
      turbineNormal: 'rgba(124, 236, 255, 0.82)',
      turbineClutch: 'rgba(251, 191, 36, 0.88)',
      innerGeoNormal: 'rgba(245, 250, 255, 0.58)',
      innerGeoClutch: 'rgba(255, 224, 248, 0.72)',
      coreStopsNormal: ['#F5FAFF', '#56E8FF', '#00AEEF', '#04427E'],
      coreStopsClutch: ['#FFF6FC', '#FF78E2', '#FBBF24', '#6918A8'],
      coreRim: 'rgba(245, 250, 255, 0.72)',
      comboGlow: '#72F5FF',
      droneTrailNormal: 'rgba(89, 231, 255, 0.78)',
      droneTrailClutch: 'rgba(255, 74, 220, 0.8)',
      droneFillNormal: ['#F5FAFF', '#A9F7FF', '#00AEEF'],
      droneFillClutch: ['#FFF7FD', '#FF98E5', '#FBBF24'],
      droneChevronNormal: '#044482',
      droneChevronClutch: '#FFFFFF',
      droneShieldNormal: 'rgba(130, 240, 255, 0.65)',
      droneShieldClutch: 'rgba(255, 130, 232, 0.72)',
      droneFlameNormal: '#00AEEF',
      droneFlameClutch: '#FF3EC9',
      noteNormal: '#FF5478',
      noteClutch: '#FF3EC9',
      noteTailNormal: 'rgba(255, 84, 120, 0.66)',
      noteTailClutch: 'rgba(255, 62, 201, 0.74)',
      noteDoubleRing: 'rgba(251, 191, 36, 0.9)',
      noteSweetSpot: '#F5FAFF',
      noteSweetGlow: '#5EE7FF',
      shockwaveNormal: '#9AF7FF',
      shockwaveClutch: '#FF69DF',
      arcPrimary: '#F5FAFF',
      arcGlow: '#56EDFF',
      arcSecondaryNormal: '#00AEEF',
      arcSecondaryClutch: '#FBBF24',
      goodArc: '#FBBF24',
      judgmentColors: {
        PERFECT: '#6CEEFF',
        GREAT: '#C4F7FF',
        GOOD: '#FEF08A',
        MISS: '#FFC8D4',
      },
      particleColors: {
        PERFECT: ['#F5FAFF', '#72F3FF', '#00AEEF'],
        GREAT: ['#F5FAFF', '#9BEFFF', '#35CFFF'],
        GOOD: ['#FBBF24', '#FDE68A'],
        MISS: ['#FF415F', '#FF7890'],
      },
      particleShape: 'spark',
      countdownGo: '#5EE7FF',
      countdownNum: '#F5FAFF',
      resultDimOverlay: 'rgba(4, 10, 20, 0.64)',
    },
  },
  winter: {
    id: 'winter',
    name: 'WINTER CLUTCH',
    shortName: 'WINTER',
    editionTag: 'HOLIDAY EDITION',
    tagline: 'Glacial rhythm. Festive precision. Hold the line.',
    musicHint: '128 BPM · CAROL OF THE BELLS SYNTHWAVE',
    bpm: 128,
    swatches: ['#F43F5E', '#FBBF24', '#E0F2FE'],
    cssVars: {
      '--bg-void': '#06141F',
      '--bg-panel': 'rgba(6, 20, 31, 0.92)',
      '--bg-panel-solid': '#081B29',
      '--bg-elevated': 'rgba(13, 33, 46, 0.9)',
      '--accent': '#F43F5E',
      '--accent-bright': '#FBBF24',
      '--accent-dim': 'rgba(244, 63, 94, 0.22)',
      '--accent-border': 'rgba(251, 191, 36, 0.58)',
      '--clutch': '#F43F5E',
      '--clutch-gold': '#FBBF24',
      '--text-primary': '#E0F2FE',
      '--text-secondary': 'rgba(224, 242, 254, 0.84)',
      '--text-muted': 'rgba(186, 230, 253, 0.68)',
      '--border-subtle': 'rgba(224, 242, 254, 0.24)',
      '--border-strong': 'rgba(251, 191, 36, 0.76)',
      '--danger': '#FB7185',
      '--pro-bar': '#E0F2FE',
      '--cta-text': '#FFF9FA',
      '--cta-bg': 'linear-gradient(108deg, #BE123C 0%, #F43F5E 56%, #E11D48 100%)',
      '--cta-glow': 'rgba(244, 63, 94, 0.48)',
      '--scanline': 'rgba(224, 242, 254, 0.035)',
      '--grid-line': 'rgba(251, 191, 36, 0.055)',
    },
    canvas: {
      bgStops: ['#06141F', '#05121B', '#0B212C'],
      bgClutchStops: ['#220B16', '#0A1320', '#29170D'],
      haloNormal: ['rgba(224, 242, 254, 0.16)', 'rgba(251, 191, 36, 0.08)', 'rgba(6, 20, 31, 0)'],
      haloClutch: ['rgba(244, 63, 94, 0.26)', 'rgba(251, 191, 36, 0.14)', 'rgba(6, 20, 31, 0)'],
      accentNormal: '#FBBF24',
      accentClutch: '#F43F5E',
      clutchSecondary: '#FBBF24',
      ambientStyle: 'snowflakes',
      ambientPrimary: '#E0F2FE',
      ambientSecondary: '#FBBF24',
      reticlePrimaryNormal: 'rgba(251, 191, 36, 0.34)',
      reticleSecondaryNormal: 'rgba(224, 242, 254, 0.16)',
      reticlePrimaryClutch: 'rgba(251, 191, 36, 0.42)',
      reticleSecondaryClutch: 'rgba(244, 63, 94, 0.24)',
      beatRingNormal: '#E0F2FE',
      beatRingClutch: '#FBBF24',
      laneIdleStops: ['rgba(224, 242, 254, 0.64)', 'rgba(251, 191, 36, 0.24)', 'rgba(244, 63, 94, 0.05)'],
      laneChargeNormal: ['rgba(255, 251, 235, 0.96)', 'rgba(251, 191, 36, 0.82)', 'rgba(244, 63, 94, 0.22)'],
      laneChargeClutch: ['rgba(255, 250, 240, 0.98)', 'rgba(244, 63, 94, 0.88)', 'rgba(251, 191, 36, 0.28)'],
      parryRingNormal: 'rgba(186, 230, 253, 0.95)',
      parryRingClutch: 'rgba(251, 191, 36, 0.98)',
      eqPrimaryNormal: 'rgba(224, 242, 254, 0.82)',
      eqPrimaryClutch: 'rgba(244, 63, 94, 0.86)',
      eqSecondary: 'rgba(251, 191, 36, 0.72)',
      turbineNormal: 'rgba(251, 191, 36, 0.84)',
      turbineClutch: 'rgba(244, 63, 94, 0.92)',
      innerGeoNormal: 'rgba(254, 243, 199, 0.9)',
      innerGeoClutch: 'rgba(254, 243, 199, 0.96)',
      coreStopsNormal: ['#FFFFFF', '#E0F2FE', '#7DD3FC', '#0F3B57'],
      coreStopsClutch: ['#FFFDF5', '#FDE68A', '#F43F5E', '#7F1D3A'],
      coreRim: 'rgba(254, 243, 199, 0.84)',
      comboGlow: '#FBBF24',
      droneTrailNormal: 'rgba(251, 191, 36, 0.78)',
      droneTrailClutch: 'rgba(244, 63, 94, 0.86)',
      droneFillNormal: ['#FFFFFF', '#E0F2FE', '#F43F5E'],
      droneFillClutch: ['#FFFDF5', '#FDE68A', '#F43F5E'],
      droneChevronNormal: '#FBBF24',
      droneChevronClutch: '#7F1D3A',
      droneShieldNormal: 'rgba(251, 191, 36, 0.84)',
      droneShieldClutch: 'rgba(251, 191, 36, 0.92)',
      droneFlameNormal: '#F43F5E',
      droneFlameClutch: '#FBBF24',
      noteNormal: '#F43F5E',
      noteClutch: '#FBBF24',
      noteTailNormal: 'rgba(244, 63, 94, 0.76)',
      noteTailClutch: 'rgba(251, 191, 36, 0.84)',
      noteDoubleRing: 'rgba(251, 191, 36, 0.96)',
      noteSweetSpot: '#FFFBEB',
      noteSweetGlow: '#FBBF24',
      shockwaveNormal: '#E0F2FE',
      shockwaveClutch: '#FBBF24',
      arcPrimary: '#F8FCFF',
      arcGlow: '#FBBF24',
      arcSecondaryNormal: '#F43F5E',
      arcSecondaryClutch: '#F43F5E',
      goodArc: '#FBBF24',
      judgmentColors: {
        PERFECT: '#E0F2FE',
        GREAT: '#FBBF24',
        GOOD: '#FEF08A',
        MISS: '#FFD2DC',
      },
      particleColors: {
        PERFECT: ['#FFFFFF', '#E0F2FE', '#FBBF24', '#F43F5E'],
        GREAT: ['#F0F9FF', '#FDE68A', '#E0F2FE'],
        GOOD: ['#FBBF24', '#FEF08A'],
        MISS: ['#F43F5E', '#FDA4AF'],
      },
      particleShape: 'crystal',
      countdownGo: '#FBBF24',
      countdownNum: '#E0F2FE',
      resultDimOverlay: 'rgba(4, 14, 23, 0.7)',
    },
  },
  overclock: {
    id: 'overclock',
    name: 'OVERCLOCK',
    shortName: 'OVERCLOCK',
    editionTag: '148 BPM BREAKBEAT',
    tagline: 'Redline tempo. Electric breakbeat. Hold the line.',
    musicHint: '148 BPM · BREAKBEAT DNB SYNTHWAVE',
    bpm: 148,
    swatches: ['#F59E0B', '#A855F7', '#F8FAFC'],
    cssVars: {
      '--bg-void': '#0A0714',
      '--bg-panel': 'rgba(10, 7, 20, 0.9)',
      '--bg-panel-solid': '#0F0A1D',
      '--bg-elevated': 'rgba(20, 12, 36, 0.88)',
      '--accent': '#F59E0B',
      '--accent-bright': '#FDE68A',
      '--accent-dim': 'rgba(245, 158, 11, 0.2)',
      '--accent-border': 'rgba(245, 158, 11, 0.56)',
      '--clutch': '#A855F7',
      '--clutch-gold': '#F59E0B',
      '--text-primary': '#F8FAFC',
      '--text-secondary': 'rgba(241, 245, 249, 0.82)',
      '--text-muted': 'rgba(203, 213, 225, 0.62)',
      '--border-subtle': 'rgba(168, 85, 247, 0.26)',
      '--border-strong': 'rgba(245, 158, 11, 0.72)',
      '--danger': '#FB7185',
      '--pro-bar': '#F8FAFC',
      '--cta-text': '#120A02',
      '--cta-bg': 'linear-gradient(108deg, #D97706 0%, #F59E0B 52%, #A855F7 100%)',
      '--cta-glow': 'rgba(245, 158, 11, 0.44)',
      '--scanline': 'rgba(168, 85, 247, 0.04)',
      '--grid-line': 'rgba(245, 158, 11, 0.05)',
    },
    canvas: {
      bgStops: ['#0A0714', '#080511', '#160B29'],
      bgClutchStops: ['#1B0928', '#0C0618', '#24120B'],
      haloNormal: ['rgba(245, 158, 11, 0.18)', 'rgba(168, 85, 247, 0.1)', 'rgba(10, 7, 20, 0)'],
      haloClutch: ['rgba(168, 85, 247, 0.28)', 'rgba(245, 158, 11, 0.14)', 'rgba(10, 7, 20, 0)'],
      accentNormal: '#F59E0B',
      accentClutch: '#A855F7',
      clutchSecondary: '#F59E0B',
      ambientStyle: 'sparks',
      ambientPrimary: '#F59E0B',
      ambientSecondary: '#A855F7',
      reticlePrimaryNormal: 'rgba(245, 158, 11, 0.3)',
      reticleSecondaryNormal: 'rgba(168, 85, 247, 0.18)',
      reticlePrimaryClutch: 'rgba(168, 85, 247, 0.38)',
      reticleSecondaryClutch: 'rgba(245, 158, 11, 0.2)',
      beatRingNormal: '#FBBF24',
      beatRingClutch: '#C084FC',
      laneIdleStops: ['rgba(245, 158, 11, 0.58)', 'rgba(168, 85, 247, 0.24)', 'rgba(168, 85, 247, 0.04)'],
      laneChargeNormal: ['rgba(248, 250, 252, 0.96)', 'rgba(245, 158, 11, 0.84)', 'rgba(168, 85, 247, 0.16)'],
      laneChargeClutch: ['rgba(248, 250, 252, 0.98)', 'rgba(168, 85, 247, 0.86)', 'rgba(245, 158, 11, 0.22)'],
      parryRingNormal: 'rgba(245, 158, 11, 0.94)',
      parryRingClutch: 'rgba(192, 132, 252, 0.98)',
      eqPrimaryNormal: 'rgba(245, 158, 11, 0.8)',
      eqPrimaryClutch: 'rgba(168, 85, 247, 0.86)',
      eqSecondary: 'rgba(248, 250, 252, 0.62)',
      turbineNormal: 'rgba(245, 158, 11, 0.86)',
      turbineClutch: 'rgba(192, 132, 252, 0.92)',
      innerGeoNormal: 'rgba(248, 250, 252, 0.72)',
      innerGeoClutch: 'rgba(253, 230, 138, 0.88)',
      coreStopsNormal: ['#FEF3C7', '#F59E0B', '#B45309', '#4C1D95'],
      coreStopsClutch: ['#F3E8FF', '#C084FC', '#7E22CE', '#78350F'],
      coreRim: 'rgba(248, 250, 252, 0.8)',
      comboGlow: '#F59E0B',
      droneTrailNormal: 'rgba(245, 158, 11, 0.82)',
      droneTrailClutch: 'rgba(168, 85, 247, 0.88)',
      droneFillNormal: ['#F8FAFC', '#FDE68A', '#F59E0B'],
      droneFillClutch: ['#F8FAFC', '#E9D5FF', '#A855F7'],
      droneChevronNormal: '#4C1D95',
      droneChevronClutch: '#F59E0B',
      droneShieldNormal: 'rgba(253, 230, 138, 0.74)',
      droneShieldClutch: 'rgba(216, 180, 254, 0.82)',
      droneFlameNormal: '#A855F7',
      droneFlameClutch: '#F59E0B',
      noteNormal: '#A855F7',
      noteClutch: '#F59E0B',
      noteTailNormal: 'rgba(168, 85, 247, 0.72)',
      noteTailClutch: 'rgba(245, 158, 11, 0.8)',
      noteDoubleRing: 'rgba(248, 250, 252, 0.92)',
      noteSweetSpot: '#F8FAFC',
      noteSweetGlow: '#F59E0B',
      shockwaveNormal: '#FDE68A',
      shockwaveClutch: '#D8B4FE',
      arcPrimary: '#F8FAFC',
      arcGlow: '#F59E0B',
      arcSecondaryNormal: '#A855F7',
      arcSecondaryClutch: '#F59E0B',
      goodArc: '#F59E0B',
      judgmentColors: {
        PERFECT: '#FFFFFF',
        GREAT: '#E9D5FF',
        GOOD: '#FEF08A',
        MISS: '#FFD1DC',
      },
      particleColors: {
        PERFECT: ['#F8FAFC', '#FDE68A', '#F59E0B', '#A855F7'],
        GREAT: ['#F8FAFC', '#D8B4FE', '#A855F7'],
        GOOD: ['#F59E0B', '#FDE68A'],
        MISS: ['#FB7185', '#F43F5E'],
      },
      particleShape: 'spark',
      countdownGo: '#F59E0B',
      countdownNum: '#F8FAFC',
      resultDimOverlay: 'rgba(8, 5, 16, 0.7)',
    },
  },
};

export const THEME_LIST: ThemeConfig[] = [THEMES.overdrive, THEMES.winter, THEMES.overclock];

export function readStoredTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'overdrive' || raw === 'winter' || raw === 'overclock') return raw;
  } catch (error) {
    console.error('Unable to read stored theme.', error);
  }
  return 'overdrive';
}

export function saveStoredTheme(theme: ThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (error) {
    console.error('Unable to save theme selection.', error);
  }
}
