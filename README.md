# Lagrange Drop

A cozy 3D orbital-infrastructure daily puzzle game built natively for Reddit using **Devvit Web**, **Three.js**, **React**, **Hono**, **Redis**, and **Realtime**.

Every day at UTC midnight, a fresh, procedurally generated low-poly 3D solar diorama spawns for the entire subreddit. Spend your daily municipal budget snapping **Ion Gates**, **Moonlets**, **Solar Sails**, and **Pulsars** into orbit around the planetoid, then hit **LAUNCH** to guide the Express Mail Rocket safely to the Delivery Station - while dodging (or bouncing off!) the floating **Community Debris** satellites left behind by other Redditors' failed launches.

---

## How to Play

1. **Inspect Today's Solar Diorama:** Tap **PLAY** on the inline Reddit post to expand into the 3D orbital view. Drag empty space (or right-drag) to orbit/tilt the camera.
2. **Build Your Orbital Highway:** Pick one of four orbital parts from the bottom dock and tap/click anywhere on the orbital plane to place it:
   - **Ion Gate (`$25M`)** - Electromagnetic acceleration ring that boosts the rocket forward along its facing direction.
   - **Moonlet (`$30M`)** - Captured micro-moon whose gravity pulls the rocket toward it.
   - **Solar Sail (`$20M`)** - Origami silver Mylar reflective sail that cleanly bounces the rocket.
   - **Pulsar (`$35M`)** - Miniature neutron star whose radiation pressure pushes the rocket away.
   - **Aerobrake (`$15M`)** - Translucent teal nebula cloud that gently aerobrakes fast rockets into orbit.

   Asteroids are not just obstacles: each one has its own gravity, scaled by its size.
3. **Fine-Tune & Preview:** Select any placed part to drag it, rotate it (`-30° / +30°`), or delete it. A live dotted trajectory line previews the opening arc of your flight.
4. **Hit LAUNCH:** Watch your Express Mail Rocket follow deterministic 120Hz Newtonian orbital physics with procedural Web Audio chimes and exhaust trails.
5. **Beat Par & Share:** Deliver the package under the daily **Par Budget** for Gold/Silver/Bronze medals, climb the daily Redis leaderboard, earn dynamic Reddit user flair, and click **Post Blueprint to Comments** to share a spoiler-safe result card directly in the thread.
6. **Create Custom Courses (UGC):** Open the **Build** editor to arrange your own planet biome, Launch Moon, Delivery Station, and asteroids - beat it once to verify solvability, then publish it directly as a new playable Reddit post!

---

## Devvit Web Features Used

- **In-Line WebView & Expanded Mode:** Live rotating 3D mini-planet preview directly in the Reddit feed, expanding seamlessly via `requestExpandedMode()`.
- **Subreddit-Scoped Redis:** Daily & UGC leaderboards (Sorted Sets), player streaks & total deliveries (Hashes), and rolling Community Debris satellites (Sorted Set capped at 40).
- **Server-Verified Physics Scoring:** `POST /api/score` re-simulates the player's submitted parts on the Devvit server using the shared deterministic 120Hz physics engine (`src/shared/physics.ts`).
- **Live Realtime Debris (`connectRealtime` / `realtime.send`):** Failed launches from other Redditors shimmer into orbit live with hoverable `u/username` tooltips.
- **Automated Daily Posts (Devvit Scheduler):** Mints a fresh date-seeded custom post every UTC midnight (`devvit.json` cron), plus mod-menu post creation.
- **Native Reddit API:** Dynamic tiered user flairs (`Orbital Intern` -> `Ring Engineer` -> `Grand Architect`), 1-click spoiler-safe comment sharing (`reddit.submitComment`), and UGC custom post publishing (`reddit.submitCustomPost`).

---

## Local Development & Playtesting

```bash
# Install dependencies
npm install

# Run deterministic 30-day physics verification
npx tsx scripts/verify-physics.ts

# Typecheck & build client + server bundles
npm run typecheck
npm run build

# Local browser preview (uses built-in mock fallback outside Reddit)
npm run dev

# Deploy & playtest live on Reddit
npm install -g devvit
devvit login
devvit upload
devvit playtest r/<your_test_subreddit>
```
