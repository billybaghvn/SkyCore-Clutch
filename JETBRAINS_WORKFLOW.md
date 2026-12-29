# Building SkyCore Clutch v2.0 in JetBrains WebStorm

**Project:** SkyCore Clutch — Cloud9 × JetBrains: Sky's The Limit Hackathon 2026 (Category 3: Event Mini Game)  
**Live Demo:** https://skycore-clutch.vercel.app/  
**Repository:** https://github.com/billybaghvn/SkyCore-Clutch  
**Architecture Spec:** [`docs/ARCHITECTURE_V2.md`](docs/ARCHITECTURE_V2.md)

---

## Why WebStorm Was Essential for a Real-Time Rhythm Game

Building a 60fps HTML5 Canvas rhythm game powered by a 100% procedural Web Audio API engine means tightly coordinating four subsystems that cannot afford silent regressions:

- **DSP synthesizer:** `src/audio/AudioEngine.ts` (real-time oscillator/filter/delay/compressor graphs, physical bus teardown)
- **Dual-tempo lookahead sequencer:** `src/audio/BeatSequencer.ts` (`128 BPM` for `OVERDRIVE` & `WINTER`, `148 BPM` breakbeat DnB for `OVERCLOCK`, plus `88 BPM` ambient `IDLE` loop)
- **Deterministic beatmap, timing & progression:** `src/engine/BeatmapGenerator.ts`, `src/engine/ParryEngine.ts`, `src/engine/difficulty.ts`, `src/engine/achievements.ts`
- **Three-edition renderer & UI:** `src/engine/CanvasRenderer.ts`, `src/themes.ts`, `src/Game.tsx`

**JetBrains WebStorm** served as our command center throughout the entire sprint and the `feat/v2-showstopper → main` upgrade—from TypeScript architecture to real-time Web Audio debugging and deployment verification.

## Shared `.run/` Configurations for Tight Feedback Loops

Rather than juggling ad-hoc terminal tabs, we committed three reproducible WebStorm run configurations under `.run/` so every verification step runs with a single click:

1. **`.run/Dev Server.run.xml`** (`npm run dev` — Vite 8 dev server): Kept our live booth build running side-by-side while tuning Web Audio filter sweeps, `AudioContext.suspend()` pause/resume timing, Hold Note energy tails, and 60fps Canvas glow layers.
2. **`.run/Lint and Typecheck.run.xml`** (`npm run lint` — Oxlint across `src/`): Ran **116 lint rules across all 12 TypeScript source files**, giving instant Run-tool-window confirmation (`Found 0 warnings and 0 errors. Process finished with exit code 0`) after every refactor.
3. **`.run/Production Build.run.xml`** (`npm run build` — `tsc --noEmit && vite build`): Validated full strict TypeScript compilation and Vite production bundling before every Vercel release.

## Real-World Refactoring & Debugging in v2.0 Showstopper

WebStorm's TypeScript inspections, Go-to-Declaration, Call Hierarchy, and safe cross-file refactoring paid off directly during our v2.0 upgrades:

- **Three-Edition Theme Tokenization (`src/themes.ts`):** Alongside **SkyCore Overdrive** (128 BPM) and **Winter Clutch** (*Carol of the Bells*, 128 BPM), we added **`OVERCLOCK`** (148 BPM breakbeat DnB) on top of a strict `ThemeCanvasPalette` interface—wiring all Canvas layers, particles (`spark` vs. `crystal`), and CSS accents with zero hardcoded theme drift.
- **Hold Notes & Manual `Hyper-Sync ×2` Burst (`src/engine/ParryEngine.ts`, `src/Game.tsx`):** Tracing `PulseNote` state transitions across `BeatmapGenerator.ts`, `ParryEngine.ts`, `CanvasRenderer.ts`, and `Game.tsx` kept Hold Note tracking, real-time resonant filter sweeps, and the 5-second `Hyper-Sync ×2` Burst (`Shift` / `E` / `RMB`, stacking with Final 15s `Clutch ×3` for `×6`) type-safe.
- **Zero-Drift Pause/Resume & `Pause → Main Menu` Crackle Fix (`src/audio/AudioEngine.ts`):** Navigating cleanly between `Game.tsx`'s `requestAnimationFrame` loop and `AudioEngine.ts` made it straightforward to audit every `AudioContext` state transition and implement physical bus teardown (`stopAllOverclockVoices`, `teardownGameplayBus`, `teardownAllBuses`) so frozen compressor/delay buffers never flush or crackle when leaving `OVERCLOCK` via Pause.
- **Booth-Ready UX & Replay Loop:** Added the `IDLE` **`?` How To Play** popover, keycap control strip, **3 difficulties × 2 flow modes** (`CLOCKWISE` / `DYNAMIC`), **6 unlockable Badges** (`src/engine/achievements.ts`), and redesigned core judgement typography (`PERFECT / GREAT / GOOD / MISS`).

## Human-in-the-Loop AI Workflow

During the v2.0 Showstopper sprint, we paired **JetBrains WebStorm** with AI assistance (`Antigravity` / `Gemini`)—using WebStorm as the deterministic command center where every AI-assisted change had to compile, lint cleanly, and pass runtime verification before staying in the repo.

### Task Decomposition Before Prompting

Before querying the AI, we manually decomposed **SkyCore Clutch** into isolated worker scopes with strict interfaces so no single prompt could cause cross-system drift:

- **Audio DSP & Bus Graph (`src/audio/AudioEngine.ts`):** 100% procedural Web Audio API synthesizer, isolated sub-chains, stereo ping-pong delays, and dynamics processing.
- **Dual-Tempo Lookahead Sequencer (`src/audio/BeatSequencer.ts`):** Separate timing loops for `128 BPM` (`OVERDRIVE` / `WINTER`), `148 BPM` breakbeat DnB (`OVERCLOCK`), and `88 BPM` (`IDLE`).
- **Deterministic Gameplay & Timing (`src/engine/BeatmapGenerator.ts`, `src/engine/ParryEngine.ts`, `src/engine/difficulty.ts`, `src/engine/achievements.ts`):** Beatmap invariants, Hold Note state transitions, `Hyper-Sync ×2` Burst multiplier math, and badge unlocks.
- **Theme-Tokenized Rendering & UI (`src/themes.ts`, `src/engine/CanvasRenderer.ts`, `src/Game.tsx`):** Three-edition visual palettes (`ThemeCanvasPalette`), 60fps Canvas glow layers, and HUD/pause state wiring.

### Iterative Case Study: Catching the `OVERCLOCK` Pause-to-Menu Audio Crackle

During **OVERCLOCK** (148 BPM liquid-cyber DnB) playtesting, pausing mid-track and returning to the main menu produced a sharp audio crackle/pop when audio resumed. Generic AI-suggested fixes only called `AudioContext.suspend()` or zeroed a master `GainNode`—missing an inherent Web Audio edge case where suspended `DelayNode` feedback loops and `DynamicsCompressorNode` buffers hold in-flight samples that flush the moment the context wakes back up.

Using WebStorm's **Call Hierarchy** and **variable tracing** across `src/Game.tsx` and `src/audio/AudioEngine.ts`, we traced every active `AudioScheduledSourceNode`, `BiquadFilterNode`, and `GainNode` remaining live on the `OVERCLOCK` sub-chain (`overclockSubBus`, `overclockReeseFilter`, `overclockPadFilter`, `overclockLeadFilter`, `overclockDelaySend`). Once the root cause was isolated, we manually authored explicit physical teardown buses in `AudioEngine.ts`:

- **`stopAllOverclockVoices(now)`** — clears `onended` handlers, hard-stops and disconnects every tracked node in `overclockActiveSources` and `overclockActiveNodes`.
- **`teardownGameplayBus(now)`** — severs `oldChain.root` from `musicGain` *first* so zero residual tails escape, cancels scheduled automation on all gain and filter params (including the Overclock Reese/Pad/Lead filters), and disconnects every internal FX node.
- **`teardownAllBuses(now)`** — wraps `teardownGameplayBus` and physically disconnects `sfxGain`, `musicGain`, `musicHighShelf`, `musicCompressor`, `masterGain`, and `masterLimiter` so no frozen buffer can ever flush on resume.

## Lessons Learned

1. **AI accelerates vertical slices; architecture keeps them safe.** Delegating well-scoped tasks (like Hold Note state transitions and beatmap invariants) saved significant sprint time, but only because strict TypeScript boundaries and worker scopes were locked down in WebStorm first.
2. **Treat strict IDE validation as a non-negotiable gate.** Running **Oxlint** (`0 warnings, 0 errors` across 12 TS source files) alongside `tsc --noEmit` directly from WebStorm's `.run/` configurations caught hook violations, stale references, and type drift immediately after every AI-assisted edit.
3. **Static checks can't hear your game.** Compiler-clean, lint-free Web Audio code can still pop, clip, or leak frozen delay tails under real state transitions—manual ear-testing during high-intensity `OVERCLOCK` pauses and transitions remained irreplaceable for shipping polish.

## Clean Ship Baseline

With `.idea/` and `.run/` committed directly in the repository, anyone cloning **SkyCore Clutch** in JetBrains WebStorm can immediately run the dev server, execute the Oxlint check (`0 warnings, 0 errors` across 12 TS files), and trigger a verified production build out of the box.
