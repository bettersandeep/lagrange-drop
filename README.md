# Lagrange Drop

A daily 3D orbital-infrastructure puzzle built natively for Reddit on **Devvit Web**, **Three.js**, **React**, **Hono**, **Redis**, and **Realtime**.

Every day at UTC midnight, a fresh, deterministically seeded low-poly solar system spawns for the entire subreddit. Your multi-stage launcher lifts vertically off a coastal pad on a spinning planet and pitches into a gravity turn—curving back inside the planet's dashed cyan **Sphere of Influence (SOI)** unless you engineer a transfer route out to the high-orbit modular space station.

---

## How to Play

1. **Inspect Today's Mission:** Tap **Play** on the inline Reddit post to expand into the 3D orbital diorama. Drag empty space (or right-drag) to orbit/tilt the camera, scroll or tap `− / +` to zoom, and use the horizontal pan rail on mobile/compact screens.
2. **Place Real Space Hardware (`$M USD` Budget):** Pick one of **five** space parts from the bottom dock and tap empty space to place it:
   - **Ion Gate (`$25M`)** — Octagonal electromagnetic accelerator gate that boosts your craft along its aim heading.
   - **Moonlet (`$30M`)** — Captured micro-moon with a dust ring whose gravity bends trajectories toward it.
   - **Solar Sail (`$20M`)** — Origami reflective sail on carbon cross-booms that cleanly bounces your craft.
   - **Pulsar (`$35M`)** — Miniature neutron star with a glowing accretion disk and polar beams that pushes craft outward.
   - **Aerobrake (`$15M`)** — Translucent teal nebula cloud that gently slows fast rockets so you can capture into orbit.
3. **Aim & Read the 5.5-Second Preview:** Select any Ion Gate or Solar Sail to drag its golden 3D aim knob, use the angle slider (`-15° / +15°` steps), or press `Q` / `E` (`←` / `→`). Watch the live 5.5-second dotted trajectory preview curve through Earth's SOI and gravity-pulling asteroids.
4. **Launch & Beat Par:** Press **LAUNCH** (or `Space`). Deliver under the daily `$M USD` **Par** budget for Gold, climb the Redis leaderboard, earn non-destructive tiered flair, and click **Post Blueprint to Comments** to share a spoiler-safe result card directly in the thread.
5. **7-Day Mission Cadence:** Every weekday brings a distinct theme, variable budget (`$70M–$100M USD`), 1–4 gravity-pulling asteroids, and rotating offline hardware (`OFF` parts) so no two days play the same.
6. **Community Wreckage & Course Builder (UGC):** Failed launches are server-verified and persist as broken space wreckage that other Redditors can physically bounce off to save mission budget. Open the **Course Builder** (wrench icon) to arrange your own planet biome, coastal launch pad, asteroids, orbital station, and **blocked parts**, verify solvability by beating it once, and publish it directly as a new playable Reddit post!

---

## Devvit Web Features Used

- **In-Line WebView & Expanded Mode:** Live rotating 3D origami planet & aurora preview in the Reddit feed, expanding via `requestExpandedMode()`.
- **Subreddit-Scoped Redis:** Daily & UGC leaderboards (Sorted Sets), player streaks & deliveries (Hashes), and rolling Community Wreckage (Sorted Set capped at 40, max 3/user/day).
- **Server-Authoritative Deterministic Physics:** `POST /api/score` and `POST /api/debris` re-fly every submitted build on the Devvit server using bit-identical 120Hz physics (`src/shared/physics.ts`).
- **Live Realtime Wreckage (`connectRealtime` / `realtime.send`):** Verified player crashes shimmer into orbit live with Snoovatar/callsign tooltips (clearly separated from the 12 historic starter probes like *Vanguard 1*, *Aryabhata*, *Chandrayaan-1*, and *Cassini*).
- **Automated Daily Posts (Devvit Scheduler):** Mints a fresh UTC-midnight custom post (`devvit.json` cron), plus `onAppInstall` and mod-menu post creation.
- **Native Reddit API:** Non-destructive tiered user flairs (`Orbital Intern`, `Ring Engineer`, `Grand Architect`), 1-click spoiler-safe comment cards (`reddit.submitComment`), and UGC custom post publishing (`reddit.submitCustomPost`).

---

## Local Development & Playtesting

```bash
# Install dependencies
npm install

# Run deterministic 30-day physics & anti-exploit verification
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
