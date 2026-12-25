# Building SkyCore Clutch in JetBrains WebStorm

**Project:** SkyCore Clutch — Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 (Category 3: Event Mini Game)  
**Live Demo:** https://skycore-clutch.vercel.app/  
**Repository:** https://github.com/billybaghvn/SkyCore-Clutch

---

## Why WebStorm Was Essential for a Real-Time Rhythm Game

Building a 60fps HTML5 Canvas rhythm game powered by a 100% procedural Web Audio API engine means tightly coordinating four subsystems that cannot afford silent regressions: the DSP synthesizer (`src/audio/AudioEngine.ts`), the 128 BPM lookahead sequencer (`src/audio/BeatSequencer.ts`), the deterministic beatmap & timing judge (`src/engine/BeatmapGenerator.ts`, `src/engine/ParryEngine.ts`), and the dual-edition renderer (`src/engine/CanvasRenderer.ts`, `src/themes.ts`).

**JetBrains WebStorm** served as our command center throughout the entire sprint—from initial TypeScript architecture to audio DSP tuning and final deployment verification.

## Shared `.run/` Configurations for Tight Feedback Loops

Rather than juggling ad-hoc terminal tabs, we committed three reproducible WebStorm run configurations under `.run/` so every verification step runs with a single click or toolbar shortcut:

1. **`.run/Dev Server.run.xml`** (`npm run dev` — Vite 8 dev server): Kept our live booth build running side-by-side while tuning Web Audio filter cutoffs, `AudioContext.suspend()` pause/resume timing, and 60fps Canvas glow layers.
2. **`.run/Lint and Typecheck.run.xml`** (`npm run lint` — Oxlint across `src/`): Ran **116 lint rules across all 10 TypeScript source files in ~35ms**, giving instant Run-tool-window confirmation (`Found 0 warnings and 0 errors. Process finished with exit code 0`) after every refactor.
3. **`.run/Production Build.run.xml`** (`npm run build` — `tsc --noEmit && vite build`): Validated full strict TypeScript compilation and Vite production bundling before every Vercel release.

## Real-World Refactoring & Type Safety in Practice

WebStorm's TypeScript inspections, inline usage hints, and safe symbol refactoring paid off directly during two major late-sprint upgrades:

- **Dual-Edition Theme Tokenization (`src/themes.ts`):** When we added the **Winter Clutch** (*Carol of the Bells*) edition alongside **SkyCore Overdrive**, we extracted 50+ Canvas rendering colors, particle shapes (`spark` vs. `crystal`), and CSS variables into a strict `ThemeCanvasPalette` interface. WebStorm's instant type-checking and cross-file navigation let us wire every Canvas layer cleanly without leaving a single hardcoded color behind.
- **Zero-Drift Pause/Resume & DSP Mix Passes (`src/audio/AudioEngine.ts`, `src/Game.tsx`):** Navigating cleanly between `Game.tsx`'s `requestAnimationFrame` loop, `BeatSequencer.ts`, and `AudioEngine.ts` via Go-to-Declaration and Call Hierarchy made it straightforward to audit every `AudioContext` state transition (`suspendGameplay`, `resumeGameplay`, `resetGameplayBus`) and guarantee zero ghost notes or audio drift.

## Clean Ship Baseline

With `.idea/` and `.run/` committed directly in the repository, anyone cloning **SkyCore Clutch** in JetBrains WebStorm can immediately run the dev server, execute the 35ms Oxlint check (`0 warnings, 0 errors`), and trigger a verified production build out of the box.
