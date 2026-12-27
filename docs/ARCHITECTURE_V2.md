# SkyCore Clutch — Architecture V2 Reference

> Branch: `feat/v2-showstopper` — Updated after **Đợt 1** completion.

## 1. File Map (`src/`)

| Path | Lines | Responsibility |
| --- | ---: | --- |
| `src/main.tsx` | 10 | Mounts `<App />` in `StrictMode`; imports `src/index.css`. |
| `src/App.tsx` | 8 | Renders `<Game />`; imports `src/App.css`. |
| `src/index.css` | 50 | Base document styles. |
| `src/App.css` | 1926 | Full UI/HUD, `--safe-x` safe-padding, attract badge, badges popover, title, pause, result & theme CSS variables. |
| `src/Game.tsx` | 1754 | Top-level state/HUD orchestrator, `rAF` loop, Attract Mode, Badges & `LOCAL TOP 10` leaderboard, input & calibration. |
| `src/themes.ts` | 438 | `ThemeId` (`overdrive` \| `winter` \| `overclock`), `THEMES`, `THEME_LIST`, per-theme `bpm`, palettes & storage helpers. |
| `src/audio/AudioEngine.ts` | 2336 | Web Audio graph, master limiter/compressor, gameplay bus (`resetGameplayBus`), dual/triple IDLE buses, `currentTime` clock & SFX. |
| `src/audio/BeatSequencer.ts` | 994 | 128 BPM (`overdrive`/`winter`) & 148 BPM (`overclock`) lookahead gameplay scheduler + 88 BPM IDLE ambient BGM scheduler. |
| `src/engine/type.ts` | 48 | Core types: `Judgment`, `GamePhase`, `PulseNote`, `HitFeedback`, `Particle`, `GameSnapshot`. |
| `src/engine/difficulty.ts` | 71 | `DifficultyId` (`rookie` \| `pro` \| `challenger`), `DIFFICULTIES` presets, approach times, score multipliers & storage helpers. |
| `src/engine/achievements.ts` | 176 | 6 Badges (`ACHIEVEMENTS`), `evaluateRunAchievements()`, `AchievementProgress` & `localStorage` persistence. |
| `src/engine/BeatmapGenerator.ts` | 692 | 3-Edition × 3-Difficulty beatmap generators, `FLOW: CLOCKWISE \| DYNAMIC` choreographer, spacing invariants & `generateProBenchmark()`. |
| `src/engine/ParryEngine.ts` | 60 | `evaluateParry()` (`45/95/140 ms` windows), `consumeMissedNotes()`, `ParryResult`. |
| `src/engine/CanvasRenderer.ts` | 1342 | 2D canvas renderer (`renderFrame`), `updateDronePointer()` whip/anti-strobe kinematics, `snapDronePointer()`, particles, arcs & countdowns. |

## 2. Clocking, Pause/Resume & Theme/BGM Switching

### Single-Clock `AudioContext.currentTime` Scheduling
- **Origin:** `AudioEngine.startTrack()` calls `resetGameplayBus()`, sets `this.startTime = ctx.currentTime + 0.05`, and returns `startCtxTime`.
- **Elapsed time:** `AudioEngine.getTrackTime()` returns `ctx.currentTime - this.startTime`.
- **Calibration offset:** `Game.tsx` computes `judgedTime = Math.max(0, audio.getTrackTime()) - calibrationRef.current / 1000` (clamped `-150..+150` ms) for `evaluateParry`, `consumeMissedNotes`, `feedbackRef`, `audio.playParrySfx`, and `renderFrame`. Raw `trackTime` drives `snapshot.isClutch` (`>= 45`), `computeDisplayTimeLeft(trackTime, beatDuration)`, `ghostScore`, and `trackTime >= TRACK_DURATION` (`60` s).
- **Lookahead:** `BeatSequencer.update()` runs from both a `25 ms` `setInterval` and the `rAF` loop, scheduling steps up to `0.2 s` ahead. At `trackTime >= TRACK_DURATION` (`60 s`), it schedules `playFinishStinger(finaleWhen, theme)` and calls `stop()`.

### Pause / Resume
- **Pause:** Saves `pausedTrackTimeRef.current = Math.max(0, audio.getTrackTime())`, calls `sequencer.pause()`, and suspends `AudioContext` (`audio.suspendGameplay()`).
- **Clock freeze:** Suspending `AudioContext` freezes `ctx.currentTime`; `rAF` renders at `pausedTrackTimeRef.current` and skips particle/shake/trail aging during `'PAUSED' | 'RESUMING'`.
- **Resume:** `beginResume()` enters `'RESUMING'` for `RESUME_COUNTDOWN_SEC = 1.2` (`3`, `2`, `1`), then calls `audio.resumeGameplay()`, `sequencer.resume()`, and `snapDronePointer()` so the first post-resume frame has zero whip/smear.
- **Abort / Auto-pause:** `audio.abortGameplayAndResume()` replaces the gameplay bus via `resetGameplayBus()`. `visibilitychange` auto-pauses when `document.hidden` during `'PLAYING'` or `'RESUMING'`.

### Editions & IDLE/Gameplay BGM
- **3 Editions (`src/themes.ts`):**
  - `overdrive` (`SKYCORE OVERDRIVE`, **128 BPM**, `3-ACT SYNTHWAVE MIX`)
  - `winter` (`WINTER CLUTCH`, **128 BPM**, `Carol of the Bells`)
  - `overclock` (`OVERCLOCK`, **148 BPM**, liquid-cyber DnB)
- **IDLE BGM:** Separate 88 BPM scheduler (`IDLE_STEP_DURATION = (60 / 88) / 2`) crossfading between edition buses on `selectTheme()` during `IDLE`/`RESULT`. In `RESULT`, fades back into IDLE BGM after `2150 ms` and auto-returns to `IDLE` after `15000 ms` of inactivity.

## 3. BeatmapGenerator.ts — Constants & Rules

### Difficulties (`src/engine/difficulty.ts`) & Approach Lead-Time
| Difficulty | Score Mult | `normalApproach` | `clutchApproach` | `MIN_GLOBAL_GAP_MS` | `DYNAMIC_MIN_GLOBAL_GAP_MS` | `DYNAMIC_MIN_LANE_SWITCH_GAP_MS` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `rookie` | `0.9×` | `1.28 s` | `0.96 s` | `280 ms` | `320 ms` | `360 ms` |
| `pro` | `1.0×` | `1.08 s` | `0.84 s` | `220 ms` | `230 ms` | `320 ms` |
| `challenger` | `1.15×` | `0.91 s` | `0.78 s` | `180 ms` | `200 ms` | `300 ms` |

- **Tempo-scaled approach (`getApproachTime`):** `tempoScale = Math.min(1, beatDuration / BEAT_DURATION)`; `normal = base * tempoScale`, `clutch = Math.max(0.72, base * tempoScale)`.
- **Global spacing (`getMinGlobalNoteGapSec`):** `Math.max(MIN_GLOBAL_GAP_MS[difficulty] / 1000, beatDuration * 0.5)`, enforced across all 4 lanes by `enforceGlobalNoteSpacing()` (no simultaneous chords).
- **Edition generators:** `generateDefaultBeatmap()` handles 128 BPM (`overdrive`, `winter`); `generateOverclockBeatmap()` handles 148 BPM (`overclock`) with same-lane separation `Math.max(beatDuration * 1.25, approachTime * 0.38)`.

### `FLOW: CLOCKWISE | DYNAMIC` (`FlowMode`, `skycore-clutch-flow`)
- **`clockwise`:** Default clockwise lane rotation (`ANGLES = [0, π/2, π, 3π/2]`).
- **`dynamic`:**
  - Pre-spaces notes to `DYNAMIC_MIN_GLOBAL_GAP_MS` (`320 / 230 / 200 ms`) before motif assignment.
  - `applyDynamicFlow()` assigns deterministic 4-note motifs (`DYNAMIC_MOTIFS`) via `hashSeed()` (Mulberry32 step, zero `Math.random()`), switching only on 8-beat (normal) or 4-beat (Clutch) phrase boundaries.
  - **Lane-switch & anti-whiplash rules:**
    - Pairs faster than `DYNAMIC_MIN_LANE_SWITCH_GAP_MS` (`360 / 320 / 300 ms`) stay on the same lane, capped at 2 consecutive fast notes (`fastRun < 1`).
    - `DYNAMIC_MIN_OPPOSITE_GAP_MS = 380 ms`: 180° opposite-lane jumps (`laneDiff === 2`) with `dtMs < 380` step to the adjacent 90° lane (`(currentLane + 1) % 4`).
  - Ends with `enforceDynamicGlobalInvariant()` as a mandatory chronological post-validation pass.

## 4. Exact Engine & Storage Types

### Notes & Snapshot (`src/engine/type.ts`, `src/engine/ParryEngine.ts`)
- **Timing windows (`ParryEngine.ts`):** `PERFECT_WINDOW_MS = 45` (`300`), `GREAT_WINDOW_MS = 95` (`180`), `GOOD_WINDOW_MS = 140` (`80`); late notes `> 140 ms` are auto-missed by `consumeMissedNotes()`.
- **Multipliers:** `getComboMultiplier(combo)` (`>= 30` → `1.5`, `>= 15` → `1.25`, else `1.0`) × Clutch (`3` at `hitTime >= 45`, else `1`) × `DIFFICULTIES[difficulty].scoreMultiplier`.
- **Snapshot:** `GameSnapshot` tracks `phase`, `score`, `ghostScore`, `combo`, `maxCombo`, `timeLeft`, `lastJudgment`, `perfectCount`, `greatCount`, `goodCount`, `missCount`, `timingSumMs`, `absTimingSumMs`, `timingCount`, `isClutch`.

### Local Storage Keys
| Key | Format | Validation / Limits |
| --- | --- | --- |
| `skycore-clutch-leaderboard` | `LeaderboardEntry[]` (`initials`, `score`, `maxCombo`, `edition?`, `difficulty?`, `flow?`) | `initials` `/^[A-Z0-9]{3}$/`, finite numbers, sorted descending, top `10`. |
| `skycore-clutch-achievements` | `AchievementProgress` (`unlockedIds`, `completedThemes`) | Filtered against valid `AchievementId` (6) & `ThemeId` (3) sets. |
| `skycore-clutch-calibration` | Numeric string (ms) | Finite number clamped to `[-150, 150]`. |
| `skycore-clutch-theme` | `'overdrive' \| 'winter' \| 'overclock'` | Falls back to `'overdrive'`. |
| `skycore-clutch-difficulty` | `'rookie' \| 'pro' \| 'challenger'` | Falls back to `'pro'`. |
| `skycore-clutch-flow` | `'clockwise' \| 'dynamic'` | Falls back to `'clockwise'`. |

## 5. Đợt 1 Status (Completed on `feat/v2-showstopper`)

- **Attract Mode (`src/Game.tsx`, `src/App.css`):** Activates after `ATTRACT_IDLE_MS = 25000` (25s) of `IDLE` inactivity; runs a visual-only AI demo (`attractNotesRef`, `attractComboRef`) with zero score/audio/leaderboard side effects and exits on `keydown`/`pointerdown` without starting a phantom run.
- **6 Badges (`src/engine/achievements.ts`, `src/Game.tsx`):** `first-clutch` (finish 60s run), `full-combo` (0 misses), `metronome` (`meanAbsTimingMs <= 8 ms`, 0 misses, `>= 95%` accuracy), `zero-drift` (S-Rank after using Pause/Resume), `triple-threat` (complete all 3 editions), `challenger-clear` (finish on `challenger`). Displayed in the top-right `.badges-anchor` popover and `RESULT` summary.
- **`LOCAL TOP 10` (`src/Game.tsx`, `src/App.css`):** Booth leaderboard (`BOOTH` tag) rendered in `IDLE` and `RESULT` with edition (`OD`/`WC`/`OC`) and difficulty (`RK`/`PRO`/`CHL`) tags.
- **HUD Safe-Padding (`src/App.css`, `src/Game.tsx`):** `--safe-x: clamp(12px, 2vw, 28px)` aligns top HUD, badges, and overlays; `Game.tsx` computes `hudClearance = canvas.clientWidth <= 540 ? 164 : 120` and `centerY = Math.max(canvas.clientHeight * 0.565, spawnRadius + hudClearance)` so the playfield ring never overlaps the top HUD.
- **`CanvasRenderer` Pointer Whip & Anti-Strobe (`src/engine/CanvasRenderer.ts`):**
  - `updateDronePointer()` whips only on genuine lane changes (`nextLane !== prevLane && |angleDiff| > 0.01`), scaling whip duration to `clamp(timeToNextNoteMs * 0.35, 55, 90)` ms (`POINTER_WHIP_MIN_MS = 55`, `POINTER_WHIP_MAX_MS = 90`, `POINTER_WHIP_LEAD_RATIO = 0.35`, `POINTER_TRAIL_FADE_TAIL_SEC = 0.025`).
  - **Anti-strobe:** `snapDronePointer()` + `suppressNextWhip` suppress whip/smear/bounce on init, attract reset, and first post-resume frame; consecutive switches `< 260 ms` (`POINTER_RAPID_SWITCH_MS`) set `isRapidSwitch = true` to attenuate smear (`SMEAR_MAX_ALPHA_RAPID = 0.28` vs `SMEAR_MAX_ALPHA_NORMAL = 0.72`) and scale bounce; `idleSoften` dims backdrop/particles during `IDLE`.

## 6. Đợt 2 Preparation Framework (Next)

- **Hold Notes:** Extend `PulseNote` in `src/engine/type.ts` with optional fields (`kind?: 'tap' | 'hold'`, `holdDuration?: number`, `holdActive?: boolean`) so existing tap charts remain compatible. Add hold-start/release evaluation helpers in `src/engine/ParryEngine.ts` paired with `keydown`/`keyup` handling in `src/Game.tsx` (preserving `event.repeat` ignore for tap parries), and render hold tails inside the `showNotes` loop in `src/engine/CanvasRenderer.ts`.
- **Manual Overdrive Burst:** Track `burstCharge` in `Game.tsx` / `GameSnapshot` (charged by accurate parries/holds) and trigger manually via a dedicated burst key or full-charge `Space` hook without altering existing single-button tap parry latency.
