# SkyCore Clutch

**SkyCore Clutch** is a booth-ready, 60-second, four-lane rhythm-reflex arcade game built for the **Cloud9 × JetBrains Hackathon 2026** (Category 3: Event Mini Game). Powered by HTML5 Canvas and a **100% procedural Web Audio API engine** — zero external audio files, zero installs, zero login.

## Highlights (v2.0 Showstopper)

- **3 Playable Editions (`src/themes.ts`):**
  - **OVERDRIVE** — 128 BPM 3-act synthwave mix (Cloud9 Edition)
  - **WINTER** — 128 BPM *Carol of the Bells* synthwave arrangement with crystal/snowflake particles (Holiday Edition)
  - **OVERCLOCK** — 148 BPM breakbeat DnB synthwave with **Hold Notes** and real-time resonant filter sweeps
- **Crisp Timing & Peak-Flow Scoring:**
  - Single-button parry (**Space** / **Click** / **Tap**): `±45 ms` **PERFECT** (`300`), `±95 ms` **GREAT** (`180`), `±140 ms` **GOOD** (`80`), combo scaling up to `1.5×`.
  - **Hold Notes (`OVERCLOCK`):** Hold through glowing energy tails for completion bonuses and real-time filter sweeps.
  - **Manual Overdrive Burst (`Hyper-Sync ×2`):** At `100%` charge, press **Shift** / **E** / **Right-Click** (or touch button) for `5.0s` of `2×` score and a `+15 ms` Perfect window bonus. Stacks with **Final 15s Clutch (`×3`)** for **`×6`**.
- **Booth-Ready UX & Replay Loop:**
  - **`?` How To Play** popover & keycap strip on the idle screen.
  - **3 Difficulties** (`Rookie 0.9×`, `Pro 1.0×`, `Challenger 1.15×`) × **2 Flows** (`CLOCKWISE`, `DYNAMIC`).
  - Live **Beat the C9 Pro** ghost benchmark bar, **6 unlockable Badges**, saved **Audio Offset** slider (`-150 ms` to `+150 ms`), **Pause-Safe Clock** (`Esc` / `P` + 3-2-1 countdown), and **Local Top 10** arcade initials stored in `localStorage`.

## Run locally

```sh
npm install
npm run dev       # Vite 8 dev server
npm run lint      # Oxlint across src/ (116 rules, 12 TS files)
npm run build     # tsc --noEmit && vite build
```

To run standalone TypeScript type-checking:

```sh
npx tsc --noEmit
```

## Documentation

- [`docs/ARCHITECTURE_V2.md`](docs/ARCHITECTURE_V2.md) — v2.0 Showstopper architecture spec
- [`JETBRAINS_WORKFLOW.md`](JETBRAINS_WORKFLOW.md) — JetBrains WebStorm & AI-assisted workflow write-up
