export type ThemeId = 'overdrive' | 'winter';

export interface ThemeCanvasPalette {
  bgStops: [string, string, string];
  bgClutchStops: [string, string, string];
  haloNormal: [string, string, string];
  haloClutch: [string, string, string];
  accentNormal: string;
  accentClutch: string;
  clutchSecondary: string;
  ambientStyle: 'starfield' | 'snowflakes';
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
        GOOD: '#FBBF24',
        MISS: '#FF5C7C',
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
    cssVars: {
      '--bg-void': '#06141F',
      '--bg-panel': 'rgba(6, 20, 31, 0.9)',
      '--bg-panel-solid': '#081C2B',
      '--bg-elevated': 'rgba(11, 33, 49, 0.86)',
      '--accent': '#38BDF8',
      '--accent-bright': '#BAE6FD',
      '--accent-dim': 'rgba(56, 189, 248, 0.22)',
      '--accent-border': 'rgba(56, 189, 248, 0.54)',
      '--clutch': '#F43F5E',
      '--clutch-gold': '#FBBF24',
      '--text-primary': '#F8FCFF',
      '--text-secondary': 'rgba(219, 242, 255, 0.8)',
      '--text-muted': 'rgba(173, 214, 238, 0.62)',
      '--border-subtle': 'rgba(186, 230, 253, 0.22)',
      '--border-strong': 'rgba(251, 191, 36, 0.62)',
      '--danger': '#F43F5E',
      '--pro-bar': '#FDE68A',
      '--cta-text': '#05131E',
      '--cta-bg': 'linear-gradient(108deg, #0284C7 0%, #38BDF8 54%, #FBBF24 100%)',
      '--cta-glow': 'rgba(56, 189, 248, 0.42)',
      '--scanline': 'rgba(186, 230, 253, 0.035)',
      '--grid-line': 'rgba(251, 191, 36, 0.045)',
    },
    canvas: {
      bgStops: ['#06141F', '#05111B', '#0B2435'],
      bgClutchStops: ['#1F0C18', '#0B1522', '#261812'],
      haloNormal: ['rgba(56, 189, 248, 0.22)', 'rgba(186, 230, 253, 0.08)', 'rgba(6, 20, 31, 0)'],
      haloClutch: ['rgba(244, 63, 94, 0.25)', 'rgba(251, 191, 36, 0.12)', 'rgba(6, 20, 31, 0)'],
      accentNormal: '#38BDF8',
      accentClutch: '#F43F5E',
      clutchSecondary: '#FBBF24',
      ambientStyle: 'snowflakes',
      ambientPrimary: '#F0F9FF',
      ambientSecondary: '#FBBF24',
      reticlePrimaryNormal: 'rgba(125, 211, 252, 0.32)',
      reticleSecondaryNormal: 'rgba(224, 242, 254, 0.14)',
      reticlePrimaryClutch: 'rgba(251, 191, 36, 0.36)',
      reticleSecondaryClutch: 'rgba(244, 63, 94, 0.2)',
      beatRingNormal: '#BAE6FD',
      beatRingClutch: '#FBBF24',
      laneIdleStops: ['rgba(186, 230, 253, 0.6)', 'rgba(56, 189, 248, 0.24)', 'rgba(56, 189, 248, 0.04)'],
      laneChargeNormal: ['rgba(248, 252, 255, 0.96)', 'rgba(56, 189, 248, 0.8)', 'rgba(251, 191, 36, 0.18)'],
      laneChargeClutch: ['rgba(255, 250, 240, 0.98)', 'rgba(244, 63, 94, 0.84)', 'rgba(251, 191, 36, 0.24)'],
      parryRingNormal: 'rgba(125, 211, 252, 0.94)',
      parryRingClutch: 'rgba(251, 191, 36, 0.96)',
      eqPrimaryNormal: 'rgba(56, 189, 248, 0.78)',
      eqPrimaryClutch: 'rgba(244, 63, 94, 0.82)',
      eqSecondary: 'rgba(251, 191, 36, 0.62)',
      turbineNormal: 'rgba(186, 230, 253, 0.86)',
      turbineClutch: 'rgba(251, 191, 36, 0.92)',
      innerGeoNormal: 'rgba(240, 249, 255, 0.82)',
      innerGeoClutch: 'rgba(254, 243, 199, 0.88)',
      coreStopsNormal: ['#FFFFFF', '#BAE6FD', '#38BDF8', '#0B4A6F'],
      coreStopsClutch: ['#FFFDF5', '#FDE68A', '#F43F5E', '#7F1D3A'],
      coreRim: 'rgba(240, 249, 255, 0.82)',
      comboGlow: '#FDE68A',
      droneTrailNormal: 'rgba(186, 230, 253, 0.82)',
      droneTrailClutch: 'rgba(251, 191, 36, 0.84)',
      droneFillNormal: ['#FFFFFF', '#E0F2FE', '#38BDF8'],
      droneFillClutch: ['#FFFDF5', '#FDE68A', '#F43F5E'],
      droneChevronNormal: '#0B4A6F',
      droneChevronClutch: '#7F1D3A',
      droneShieldNormal: 'rgba(186, 230, 253, 0.75)',
      droneShieldClutch: 'rgba(251, 191, 36, 0.82)',
      droneFlameNormal: '#38BDF8',
      droneFlameClutch: '#F43F5E',
      noteNormal: '#F43F5E',
      noteClutch: '#FBBF24',
      noteTailNormal: 'rgba(244, 63, 94, 0.68)',
      noteTailClutch: 'rgba(251, 191, 36, 0.78)',
      noteDoubleRing: 'rgba(251, 191, 36, 0.94)',
      noteSweetSpot: '#FFFFFF',
      noteSweetGlow: '#BAE6FD',
      shockwaveNormal: '#BAE6FD',
      shockwaveClutch: '#FBBF24',
      arcPrimary: '#F8FCFF',
      arcGlow: '#BAE6FD',
      arcSecondaryNormal: '#38BDF8',
      arcSecondaryClutch: '#F43F5E',
      goodArc: '#FBBF24',
      judgmentColors: {
        PERFECT: '#BAE6FD',
        GREAT: '#FDE68A',
        GOOD: '#FBBF24',
        MISS: '#FB7185',
      },
      particleColors: {
        PERFECT: ['#FFFFFF', '#BAE6FD', '#38BDF8', '#FBBF24'],
        GREAT: ['#F8FCFF', '#BAE6FD', '#7DD3FC'],
        GOOD: ['#FBBF24', '#FEF08A'],
        MISS: ['#F43F5E', '#FDA4AF'],
      },
      particleShape: 'crystal',
      countdownGo: '#FBBF24',
      countdownNum: '#F8FCFF',
      resultDimOverlay: 'rgba(4, 14, 23, 0.68)',
    },
  },
};

export const THEME_LIST: ThemeConfig[] = [THEMES.overdrive, THEMES.winter];

export function readStoredTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'overdrive' || raw === 'winter') return raw;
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
