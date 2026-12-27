# SkyCore Clutch — Architecture V2 Reference

## 1. File Map (`src/`)

| Path | Lines | Responsibility |
| --- | ---: | --- |
| `src/main.tsx` | 10 | Mounts `<App />` in `StrictMode`; imports `src/index.css`. |
| `src/App.tsx` | 8 | Renders `<Game />`; imports `src/App.css`. |
| `src/index.css` | 50 | Base document styles. |
| `src/App.css` | 1336 | Full UI/HUD, title, pause, result, theme CSS variable styling. |
| `src/Game.tsx` | 1221 | Top-level state/HUD orchestrator, `rAF` loop, input (`Space`, `Esc`/`P`, pointer), pause/resume, `localStorage` leaderboard & audio offset calibration. |
| `src/themes.ts` | 327 | `ThemeId`, `ThemeConfig`, `ThemeCanvasPalette`, `THEMES`, `THEME_LIST`, theme `localStorage` helpers (`THEME_STORAGE_KEY`). |
| `src/audio/AudioEngine.ts` | 1269 | Web Audio graph, master limiter/music compressor/SFX filter, gameplay bus chain (`resetGameplayBus`), dual IDLE buses, `AudioContext.currentTime` clock, synth & parry SFX voices. |
| `src/audio/BeatSequencer.ts` | 575 | 128 BPM gameplay lookahead scheduler (`overdrive` & `winter` / Carol of the Bells) and 88 BPM dual-edition IDLE ambient BGM scheduler. |
| `src/engine/type.ts` | 47 | Core types: `Judgment`, `GamePhase`, `PulseNote`, `HitFeedback`, `Particle`, `GameSnapshot`. |
| `src/engine/BeatmapGenerator.ts` | 131 | `generateBeatmap()`, `generateProBenchmark()`, `getComboMultiplier()`, `BenchmarkEvent`. |
| `src/engine/ParryEngine.ts` | 52 | `evaluateParry()`, `consumeMissedNotes()`, `ParryResult`. |
| `src/engine/CanvasRenderer.ts` | 901 | Full 2D canvas renderer (`renderFrame`), `DroneTrailPoint`, `ResumeCountdownState`, ambient starfield/snowflakes, beat rings, core, drone, notes, particles, arcs, countdowns. |
| `src/assets/` | — | Empty directory. |

## 2. Clocking, Pause/Resume & Theme/BGM Switching

### Single-Clock `AudioContext.currentTime` Scheduling
- **Origin:** `AudioEngine.startTrack()` calls `resetGameplayBus()`, sets `this.startTime = ctx.currentTime + 0.05`, and returns `startCtxTime` (`AudioEngine.ts:397-402`).
- **Elapsed time:** `AudioEngine.getTrackTime()` returns `ctx.currentTime - this.startTime` (`AudioEngine.ts:405-408`).
- **Calibration offset:** `Game.tsx` computes `judgedTime = Math.max(0, audio.getTrackTime()) - calibrationRef.current / 1000` (clamped `-150..+150` ms) for `evaluateParry`, `consumeMissedNotes`, `feedbackRef`, `audio.playParrySfx`, and `renderFrame`. Note: `snapshot.isClutch` (`>= 45`), `computeDisplayTimeLeft(trackTime)`, `ghostScore`, and `trackTime >= TRACK_DURATION` use raw `trackTime`.
- **Lookahead:** `BeatSequencer.update()` runs from both a `25 ms` `setInterval` and the `rAF` loop (`Game.tsx:665`), scheduling steps up to `0.2 s` ahead while `trackStartCtxTime + nextStepIndex * STEP_DURATION < ctx.currentTime + 0.2`. At `trackTime >= TRACK_DURATION` (`60 s`), it schedules `playFinishStinger(finaleWhen, theme)` and calls `stop()`.
- **Energy stages:** `trackTime >= 45` → `'clutch'`, `>= 18` → `'mid'`, else `'warmup'`; applied via `audio.setEnergyStage(nextStage, when)`.

### Pause / Resume
- **Pause (`Game.tsx:419-435`):** Saves `pausedTrackTimeRef.current = Math.max(0, audio.getTrackTime())`, calls `sequencer.pause()` (clears `setInterval`, keeps `nextStepIndex` and `trackStartCtxTime`), and calls `audio.suspendGameplay()` (`ctx.suspend()`).
- **Clock freeze:** Because `AudioContext` is suspended, `ctx.currentTime` stops advancing — no manual pause-duration offset math is needed. `rAF` renders using `pausedTrackTimeRef.current` and skips particle/shake/trail aging when `phase` is `'PAUSED' | 'RESUMING'`.
- **Resume (`Game.tsx:437-444, 636-652`):** `beginResume()` sets `phase: 'RESUMING'` and `resumeStartTsRef.current = performance.now()`. After `RESUME_COUNTDOWN_SEC = 1.2` (`3`, `2`, `1`), `rAF` calls `audio.resumeGameplay()` (`ctx.resume()` + immediate mute sync), then `sequencer.resume()` and transitions back to `'PLAYING'`.
- **Abort / Restart / Menu:** `audio.abortGameplayAndResume()` detaches and replaces the gameplay bus via `resetGameplayBus()` and resumes the context so no ghost notes or delay tails leak.
- **Auto-pause:** `visibilitychange` pauses whenever `document.hidden` during `'PLAYING'` or `'RESUMING'`.

### Theme & IDLE/Gameplay BGM Switching
- **Storage:** `THEME_STORAGE_KEY = 'skycore-clutch-theme'`; `readStoredTheme()` returns `'overdrive' | 'winter'` (default `'overdrive'`).
- **Visuals:** `Game.tsx` injects `THEMES[themeId].cssVars` onto `<main>` and passes `THEMES[themeRef.current]` to `renderFrame()`.
- **IDLE BGM:** Separate 88 BPM scheduler (`IDLE_STEP_DURATION = (60 / 88) / 2`) with dual buses (`idleOverdriveGain`, `idleWinterGain`) feeding `musicGain`. `startIdle(theme, 0.4)` fades in over `400 ms`; `switchIdleTheme(theme, 0.35)` crossfades buses over `350 ms` and resets `idleStartCtxTime = ctx.currentTime + 0.02`, `idleNextStep = 0`.
- **In `startGame()`:** Calls `sequencer.stopIdle(0.15)` (150 ms fade-out), starts gameplay track, schedules `playStartCue(startCtxTime, theme)` and `sequencer.start(startCtxTime, theme)`.
- **In `RESULT`:** After `2150 ms` (`resultIdleTimerRef`), fades back into IDLE BGM (`0.8 s`). After `15000 ms` of inactivity (`lastActivityRef`), auto-returns to `IDLE`.
- **Theme switch during `IDLE`/`RESULT`:** `selectTheme()` immediately updates state/storage and calls `switchIdleTheme(nextTheme, 0.35)` if IDLE BGM is running. Note: there is no mid-song theme switch during `'PLAYING'`.

## 3. Exact Data Structures

### Notes & Engine Types (`src/engine/type.ts`, `src/engine/BeatmapGenerator.ts`)
```ts
type Judgment = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';
type GamePhase = 'IDLE' | 'PLAYING' | 'PAUSED' | 'RESUMING' | 'RESULT';

interface PulseNote {
  id: number;           // 1-based sequential ID
  hitTime: number;      // Target hit time at Parry Ring (seconds)
  angle: number;        // 0, π/2, π, 3π/2 (Right, Down, Left, Up)
  approachTime: number; // 1.35s normal, 0.95s clutch
  resolved: boolean;
  isDouble?: boolean;
}

interface BenchmarkEvent { hitTime: number; score: number; }
```
Constants in `BeatmapGenerator.ts`: `LEAD_IN_BUFFER = 2`, `MID_START_BEAT = 40`, `RISER_START_BEAT = 92`, `CLUTCH_START = 45`, `CLUTCH_START_BEAT = Math.round(45 / BEAT_DURATION)` (`96`), `FINALE_START_BEAT = 120`, `NORMAL_APPROACH = 1.35`, `CLUTCH_APPROACH = 0.95`.

### Scoring, Judgment & Snapshot (`src/engine/ParryEngine.ts`, `src/engine/type.ts`, `src/Game.tsx`)
- **Hit window scan:** `evaluateParry()` iterates unresolved notes in order; breaks if `signedDeltaMs < -160`, selects first note with `signedDeltaMs <= 160` (`signedDeltaMs = (trackTime - note.hitTime) * 1000`).
- **Windows & base scores:** `<= 45 ms` → `'PERFECT'` (`300`), `<= 95 ms` → `'GREAT'` (`180`), `<= 140 ms` → `'GOOD'` (`80`), `> 140 ms` (up to `160 ms`) → `'MISS'` (`0`).
- **Auto-miss:** `consumeMissedNotes()` marks unresolved notes with `(trackTime - note.hitTime) * 1000 > 140` as `resolved = true`.
- **Multipliers:** `getComboMultiplier(combo)`: `>= 30` → `1.5`, `>= 15` → `1.25`, else `1.0`. Clutch multiplier: `note.hitTime >= 45 ? 3 : 1`. Score added: `Math.round(baseScore * clutchMultiplier * comboMultiplier)`.
- **Pro benchmark:** `generateProBenchmark()` scores every 10th note index `< 4` as `300`, else `180`, times clutch and combo multipliers.
- **Accuracy (`Game.tsx:811-813`):** `((perfectCount + greatCount * 0.75 + goodCount * 0.4) / totalJudged) * 100`.
- **Result ranks (`Game.tsx:91-131`):** `score >= proBenchmark` → `S RANK` (`PRO DEFEATED!`); `ratio >= 0.72` → `A RANK`; `ratio >= 0.4` → `B RANK`; else `TRY AGAIN` (`CORE OVERLOAD`).
```ts
interface ParryResult {
  note: PulseNote; judgment: Judgment;
  deltaMs: number; signedDeltaMs: number; baseScore: number;
}
interface GameSnapshot {
  phase: GamePhase; score: number; ghostScore: number;
  combo: number; maxCombo: number; timeLeft: number;
  lastJudgment: Judgment | null;
  perfectCount: number; greatCount: number; goodCount: number; missCount: number;
  timingSumMs: number; timingCount: number; isClutch: boolean;
}
```

### Themes (`src/themes.ts`)
```ts
type ThemeId = 'overdrive' | 'winter';
interface ThemeConfig {
  id: ThemeId; name: string; shortName: string; editionTag: string;
  tagline: string; musicHint: string;
  swatches: [string, string, string];
  cssVars: Record<string, string>;
  canvas: ThemeCanvasPalette; // 65+ color/style fields, incl. ambientStyle: 'starfield' | 'snowflakes', particleShape: 'spark' | 'crystal'
}
```

### Local Storage & Leaderboard (`src/Game.tsx`, `src/themes.ts`)
| Key | Format | Validation / Limits |
| --- | --- | --- |
| `skycore-clutch-leaderboard` | `LeaderboardEntry[]` (`{ initials: string; score: number; maxCombo: number }`) | `initials` matches `/^[A-Z0-9]{3}$/`, finite numbers, sorted descending by `score`, sliced to top `10`. |
| `skycore-clutch-calibration` | Numeric string (ms) | Finite number clamped to `[-150, 150]`, step `5`. |
| `skycore-clutch-theme` | `'overdrive' \| 'winter'` | Falls back to `'overdrive'`. |

## 4. Safe Extension Hooks (Preserving Overdrive & Winter Clutch Timing)

All existing 128 BPM timing lives in `BeatSequencer.ts` constants (`BPM = 128`, `BEAT_DURATION`, `TRACK_DURATION = 60`), `BeatmapGenerator.ts` (uses `BEAT_DURATION`), and `AudioEngine.ts` (`BEAT_SEC = 60 / 128`, phrase roots). To avoid altering Overdrive/Winter timing:

- **(a) IDLE Attract Mode bot:** Keep real `phase === 'IDLE'` and `sequencer` IDLE BGM untouched. Add an attract-mode flag in `Game.tsx`'s `rAF` loop with a separate bot `notesRef`/clock (`ts / 1000` modulo loop), feeding `renderFrame(..., showNotes: true, ...)` and calling `triggerParry`-style visual-only feedback (particles + drone snap + `feedbackRef`, no `audio.playParrySfx` and no HUD/leaderboard mutation).
- **(b) Achievements:** Evaluate conditions purely from `GameSnapshot` inside `Game.tsx` at `RESULT` transition (`Game.tsx:702-719`) and optionally on `triggerParry()` (e.g., combo milestones, accuracy, beat-pro). Persist under a new `localStorage` key (e.g. `skycore-clutch-achievements`) without modifying `LeaderboardEntry` validation.
- **(c) 3rd 148 BPM edition:** Do not mutate the global `BPM`/`BEAT_DURATION` exports or `AudioEngine.ts`'s `BEAT_SEC`. Instead, add a per-theme `bpm` field (default `128` for `overdrive`/`winter`, `148` for the new `ThemeId`), parameterize `BeatSequencer.start(startCtxTime, theme)` to compute `stepDuration = 60 / bpm / 4`, add a `scheduleXxxStep()` branch and a dedicated IDLE bus + `playIdle...` check in `setIdleMix()`, and pass `beatDuration` as an optional parameter (defaulting to `BEAT_DURATION`) to `generateBeatmap(beatDuration?)` and `renderFrame(..., beatDuration?)`. Also note `AudioEngine.playParrySfx()` derives `barIndex` from `BEAT_SEC * 4` (`AudioEngine.ts:1110`) and `delayL`/`delayR` use `BEAT_SEC` (`AudioEngine.ts:135-137`) — pass `beatDuration` into `playParrySfx` and keep Overdrive/Winter defaults at `60 / 128`.
- **(d) Difficulty presets:** Pass a preset config object (with optional defaults matching current values) into `generateBeatmap()` (note density & `approachTime`) and `evaluateParry()`/`consumeMissedNotes()` (timing windows `45/95/140/160`). Keep the default preset identical to current constants and tag `LeaderboardEntry` carefully (or use per-difficulty keys) so existing `readLeaderboard()` validation doesn't drop legacy entries.
- **(e) Hold Notes + `SPACE` Burst:** Extend `PulseNote` with optional fields (`kind?: 'tap' | 'hold'`, `holdDuration?: number`, `holdActive?: boolean`) so existing notes stay valid. In `ParryEngine.ts`, keep `evaluateParry()` unchanged for `'tap'` notes and add hold start/release helpers driven by `keydown` (without blocking `event.repeat` only for hold checks — keep repeat ignored for taps) and `keyup` in `Game.tsx`. Render hold tails inside the `showNotes` loop in `CanvasRenderer.ts`. Add `burstCharge` to a ref/snapshot field triggered on `SPACE` only when full or via a separate key so existing `Space` parry behavior is preserved.
- **(f) 1v1 split-screen mode:** Extract the per-player mutable simulation refs currently inside `Game.tsx` (`notesRef`, `particlesRef`, `feedbackRef`, `droneAngleRef`, `droneTrailRef`, `impactAngleRef`, `shakeRef`, `GameSnapshot`) into a reusable `PlayerState` object/controller. Keep a single shared `AudioEngine` + `BeatSequencer` clock (`audio.getTrackTime()`). Render two clipped viewports onto the same canvas with `ctx.save(); ctx.beginPath(); ctx.rect(...); ctx.clip(); renderFrame(...); ctx.restore();` (or two `<canvas>` elements), routing distinct keys (e.g. `KeyA`/`Space` vs `ArrowLeft`/`Enter`) to each player's `evaluateParry()`.
