# Lagrange Drop

A daily 3D orbital-slingshot puzzle built natively for Reddit on **Devvit Web**, **Three.js**, **React**, **Hono**, **Redis**, and **Realtime**.

Play live on **[r/LagrangeDrop](https://www.reddit.com/r/LagrangeDrop)** | **[Devvit App Page](https://developers.reddit.com/apps/lagrange-drop)**

![Lagrange Drop Build Mode on Earth](docs/screenshots/earth-orbit.png)

Every day at UTC midnight, a fresh, deterministically seeded low-poly solar system spawns for the entire subreddit. Your multi-stage launcher lifts vertically off a coastal pad on a spinning planet and pitches into a gravity turn, curving back inside the planet's dashed cyan **Sphere of Influence (SOI)** unless you engineer a transfer route out to the high-orbit modular space station.

When a player crashes, their broken spacecraft remains drifting in orbit as **Community Debris** tagged with their `u/username` and Reddit avatar. Future players in the subreddit fly through earlier attempts and can even bounce off fellow Redditors' wreckage to save mission budget.

---

## Screenshots

| Placing & Aiming Orbital Hardware | Course Builder on Europa (Glacier) |
| --- | --- |
| ![Ion Gate Aiming](docs/screenshots/ion-gate-aim.png) | ![Course Builder Europa](docs/screenshots/course-builder-europa.png) |

| Course Builder on Io (Ember) | |
| --- | --- |
| ![Course Builder Io](docs/screenshots/course-builder-io.png) | |

---

## How to Play

1. **Inspect Today's Mission:** Tap **Play** on the inline Reddit post to expand into the 3D orbital diorama. Drag empty space (or right-drag) to orbit/tilt the camera, scroll or tap `- / +` to zoom, and use the horizontal pan rail on mobile/compact screens.
2. **Place Real Space Hardware (`$M USD` Budget):** Pick one of **five** space parts from the bottom dock and tap empty space to place it:
   - **Ion Gate (`$25M`):** Octagonal electromagnetic accelerator gate that boosts your craft along its aim heading.
   - **Moonlet (`$30M`):** Captured micro-moon with a dust ring whose gravity bends trajectories toward it.
   - **Solar Sail (`$20M`):** Origami reflective sail on carbon cross-booms that cleanly bounces your craft.
   - **Pulsar (`$35M`):** Miniature neutron star with a glowing accretion disk and polar beams that pushes craft outward.
   - **Aerobrake (`$15M`):** Translucent teal nebula cloud that gently slows fast rockets so you can capture into orbit.
3. **Aim & Read the 3-Second Preview:** Select any Ion Gate or Solar Sail to drag its golden 3D aim knob, use the angle slider (`-15° / +15°` steps), or press `Q` / `E` (`<-` / `->`). Watch the live 3-second marching trajectory preview curve through Earth's SOI and gravity-pulling asteroids, then launch and iterate with your dashed ghost trail.
4. **Launch & Beat Par:** Press **LAUNCH** (or `Space`). Watch live mission telemetry (`T+...s · ... km/s`), iterate using the dashed ghost trail of your previous attempt, deliver under the daily `$M USD` **Par** budget for Gold, and click **Post Blueprint to Comments** to share a spoiler-safe Flight Card directly in the thread.
5. **7-Day Mission Cadence & 5 Rotating Worlds:** Every weekday brings a distinct theme (*Cadet -> Director -> Anomaly -> Deep Space*), variable budget (`$70M-$100M USD`), 1-4 gravity-pulling asteroids, rotating hardware bans (`OFF` parts), and rotating biomes (**Earth** with real-world origami continents, **Europa**, **Kepler-22b**, **Io**, and **Enceladus**).
6. **Community Wreckage & Course Builder (UGC):** Failed launches are server-verified and persist as broken space wreckage that other Redditors can physically bounce off. Open the **Course Builder** (wrench icon) to arrange your own planet biome, coastal launch pad, asteroids, orbital station, and allowed parts, verify solvability by beating it once, and publish it directly as a new playable Reddit post.

---

## Devvit Web & Technical Architecture

- **Zero External Media Assets (~260 KB Gzipped WebView):** All 3D geometry (origami planets, LVM3 launcher, modular ISS, asteroids, wreckage), GLSL sky shaders (aurora curtains, spiral galaxies M31/M51/M104, biome-aware host stars & planets), and Web Audio API sound effects + 76 BPM Rhodes space-lofi soundtrack (`src/client/audio/synth.ts`) are procedurally generated in TypeScript and GLSL.
- **Bit-Identical 120 Hz Client/Server Physics (`src/shared/`):** `POST /api/score` and `POST /api/debris` re-fly every submitted build on the Devvit server using the exact same fixed-timestep semi-implicit Euler simulation (`src/shared/physics.ts`) and 24-step quantized angle grid.
- **Subreddit-Scoped Redis & Realtime (`src/server/index.ts`):** Daily and UGC leaderboards (Sorted Sets), player streaks and deliveries (Hashes), rolling Community Wreckage (Sorted Set capped at 40, max 3/user/day), and live wreck broadcasts via `connectRealtime` / `realtime.send`.
- **Automated Daily Posts & Native Reddit API:** UTC-midnight scheduled custom posts (`devvit.json`), non-destructive tiered user flairs (`Orbital Intern`, `Ring Engineer`, `Grand Architect`), 1-click spoiler-safe comment cards (`reddit.submitComment`), and UGC custom post publishing (`reddit.submitCustomPost`).

---

## Local Development & Playtesting

```bash
# Install dependencies
npm install

# Run deterministic 30-day physics & anti-exploit verification (750 fuzz runs)
npm run verify

# Typecheck & build client + server bundles
npm run typecheck
npm run build

# Local browser preview (uses built-in mock fallback outside Reddit)
npm run dev:local

# Deploy & playtest live on Reddit
npx devvit login
npx devvit upload
npx devvit install r/<your_test_subreddit> lagrange-drop
```
