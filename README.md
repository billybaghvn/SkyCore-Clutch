# SkyCore Clutch

SkyCore Clutch is a 60-second, four-lane rhythm-reflex arcade game built for the
Cloud9 × JetBrains booth challenge. Parry each incoming pulse with **Space**, a
click, or a tap. Perfect, Great, and Good hits score within 45 ms, 95 ms, and
140 ms respectively, with combo scaling up to 1.5× (1.25× at 15+, 1.5× at 30+).
The 128 BPM soundtrack evolves across three acts—Warm-up (0–18s), Mid-game
(18–45s), and a pre-drop riser into Clutch Mode (45–60s), which introduces a 3×
score multiplier, faster incoming pulses, and an overdrive synth arrangement.

## Run locally

From the repository root:

```sh
npm --prefix skycore-clutch install
npm run dev
npm run lint
npm run build
```

The root scripts forward to this Vite project. To run the standalone TypeScript
check, run `npx tsc --noEmit` from `skycore-clutch`.

The idle screen has a saved audio-offset slider for device latency. Results let
you save three-character initials to a local top-ten leaderboard; scores and
calibration stay in this browser's local storage.
