# Build Plan: Orbital Architect *(Working Title)*

> **Hackathon:** Reddit's Game of the Day Hackathon (`redditgameofday2026.devpost.com`)
> **Deadline:** December 8, 2026, 6:00 PM PST (December 9, 2026, 7:30 AM IST)
> **Workspace Repo:** `/Users/sandeepsingh/VSCode/reddit-game-hackathon-2026`
> **Stack:** Devvit Web (`@devvit/web`, `devvit.json`) + Vite + React + TypeScript + **Three.js** (procedural cozy low-poly 3D) + **Web Audio API** (zero external assets) + Node/Hono Server + Devvit Redis + Realtime + Scheduler + Reddit API (Flairs & Comments).

---

## 0. Name Candidates (Pick Before Final Upload)

The working title is **Orbital Architect**, which is descriptive, but a punchier, memorable, Reddit-sticky name will stand out in `r/GamesOnReddit` and judging:
1. **Slingshot Post** *(play on "Reddit Post" + Orbital Mail Delivery!)*
2. **OrbitMail** *(crisp, cozy, instantly communicates the Express Mail Rocket premise)*
3. **SnooBit** / **PostOrbit** *(explicitly Reddit-flavored)*
4. **RingRoute** *(clean, puzzle-y, NYT-Games-adjacent)*
5. **Apoapsis Express** *(nerdy, charming, memorable)*
6. **SlingDit!** *(homage to BridgeDit! — fun, though slightly derivative)*

*We can swap the display title in one config constant once you pick your favorite.*

---

## 1. Core Design Pillars (Mapped to Judging Criteria)

| Judging Criterion (25% each) | How Our Build Wins It |
| :--- | :--- |
| **Delightful UX** | Zero-friction inline feed preview showing the spinning 3D planetoid; single tap expands to full-screen. Tap/drag to place 4 distinct orbital parts around the planetoid, see a live dotted preview of the rocket's orbital path, hit **LAUNCH**, and watch the rocket fly. Works smoothly on both Desktop mouse and Mobile touch. |
| **Polish** | Procedural low-poly 3D planetoids with rotating cloud rings, warm sunlit toon/flat shading, animated exhaust trails, juicy squash-and-stretch bounces, hit-stop + celebratory confetti burst on delivery, procedural Web Audio synth chimes (launch whoosh, ring boost arpeggio, buoy hum, bounce boing, delivery fanfare), and a clean HUD with zero clutter. |
| **Reddit-Like & Community-Minded** | 1) **Live Space-Junk Layer (Redis + Realtime):** Failed launches freeze into orbit as tiny labeled debris satellites (`u/username`) that shimmer into view live and can be bounced off or dodged. 2) **Dynamic User Flairs:** Auto-assigns tiered flairs (`🚀 Orbital Intern` → `🛰️ Ring Engineer` → `🌌 Grand Architect`). 3) **1-Click Blueprint Comment:** Posts a compact, spoiler-safe delivery card + reproducible seed/build code straight into the Reddit thread. 4) **UGC Course Builder:** Players can tweak planet/moon positions, verify their course by beating it once, and publish it as a brand-new playable Reddit post (`reddit.submitCustomPost()`). |
| **Fresh Recurring Content** | **UTC Date-Seeded Daily Solar Dioramas** auto-posted via Devvit Scheduler (`devvit.json` cron). Every day generates a unique, **guaranteed-solvable** planetoid layout (central planet mass/color/clouds, launch pad, target station, asteroid hazards, daily budget, and 15 seeded starter community buoys so even a solo judge experiences a living orbit). |

---

## 2. Game Mechanics Specification

### Coordinate System & Physics (2.5D Orbital Plane in 3D World)
- Visually: full **3D Three.js diorama** (orbitable camera with soft tilt, 3D spheres, rings, clouds, starry skybox, 3D rocket model pointing along its velocity vector).
- Physically: deterministic **fixed-timestep (120Hz sub-stepped) 2D Newtonian physics in the XZ orbital plane** (`y = 0`). This guarantees **100% deterministic replays, rock-solid touch/mouse raycasting onto the orbital plane, and zero 3D-aiming frustration!**

### The 4 Placeable Orbital Parts (Municipal Budget System)
Every daily puzzle gives a **Budget** (e.g., `100 Credits`) and a **Par Budget** (e.g., `60 Credits`):
1. **Boost Ring (`25 cr`)** — A glowing cyan 3D torus gate. When the rocket flies through it, it accelerates along the ring's facing direction (rotatable by dragging its handle or tapping to rotate 30°).
2. **Gravity Buoy (`30 cr`)** — A warm amber miniature moonlet that exerts a gentle, clamped attractive pull, bending the rocket cleanly around planets or hazards.
3. **Deflector Sail (`20 cr`)** — An angled reflective gold solar-sail panel that bounces the rocket cleanly with a crisp metallic chime (rotatable).
4. **Repulsor Node (`35 cr`)** — A violet antimatter beacon that pushes the rocket away, ideal for shielding against black-hole/planet pull or dodging meteor lanes.

### Rocket & Win/Fail Loop
- **Fixed Launch:** The rocket sits on the Launch Moon with a fixed launch heading (so this is a **construction/engineering game**, clearly distinct from *Gravity Golf*).
- **Live Dotted Preview:** While building, a simulated trajectory preview renders the first ~2.5 seconds of flight so players get instant spatial intuition without spoiling the entire long orbit.
- **Launch Mode:** Press **LAUNCH** → camera smoothly frames the action, rocket ignites with glowing particle ribbon, plays procedural synth notes on each part interaction.
- **Win Condition:** Rocket enters the **Delivery Station Ring** (or docks gently) → hit-stop, burst of golden particles, musical chord fanfare, **Score = Budget Saved + Speed Bonus + Style (Parts Used)** → updates Redis leaderboard, streak, and flair → shows Win Modal with 1-click **"Post Blueprint to Comments"**.
- **Fail Condition:** Rocket crashes into the planet/asteroid or escapes outer boundary → comical puff + tiny tumbling satellite freezes at the crash/apoapsis point and saves to the **Community Debris** list in Redis (broadcast via Realtime), letting you retry in 0.2s with your parts still placed!

---

## 3. Architecture & File Layout

```text
/Users/sandeepsingh/VSCode/reddit-game-hackathon-2026/
├── devvit.json                  # Devvit Web config (post entrypoints, server, permissions, scheduler)
├── package.json                 # Unified scripts (dev, build, typecheck, playtest, upload)
├── tsconfig.json
├── vite.config.ts               # Builds src/client -> dist/client and src/server -> dist/server
├── README.md                    # Hackathon-ready Root README (How to Play, Controls, Devvit Features)
├── src/
│   ├── shared/
│   │   ├── types.ts             # Shared level, part, debris, leaderboard, UGC, and API types
│   │   ├── prng.ts              # Deterministic Mulberry32 date-seeded PRNG
│   │   ├── levelGen.ts          # Seeded daily solar diorama generator + solvability validator
│   │   └── physics.ts           # Deterministic 120Hz orbital physics engine (shared by preview & sim)
│   ├── client/
│   │   ├── index.html           # Inline WebView + Expanded Mode entrypoint
│   │   ├── main.tsx             # React root + Devvit client bridge (with local-dev mock fallback!)
│   │   ├── styles.css           # Sleek dark space-cozy HUD styling (mobile + desktop responsive)
│   │   ├── audio/
│   │   │   └── synth.ts         # Zero-asset Web Audio API procedural sound effects & chimes
│   │   ├── scene/
│   │   │   └── OrbitalScene.ts  # Three.js cozy 3D diorama, raycasting, parts, rocket, trails, debris
│   │   └── components/
│   │       ├── FeedSplash.tsx   # Zero-friction inline feed preview with live 3D mini-planet & stats
│   │       ├── GameHUD.tsx      # Part palette, budget bar, Launch/Reset/Camera/Audio controls
│   │       ├── WinModal.tsx     # Score breakdown, leaderboard, 1-click Comment Blueprint share
│   │       └── UgcEditor.tsx    # Custom solar diorama builder + "Verify & Publish to Subreddit"
│   └── server/
│       └── index.ts             # Hono/Express Devvit Web server: /api/daily, /api/score, /api/debris,
│                                # /api/comment, /api/ugc/publish, Realtime broadcast, Scheduler hook
└── docs/
    ├── BUILD_PLAN.md
    ├── SUBMISSION_CHECKLIST.md
    ├── reddit-games-dossier.md
    └── game-blueprints-and-ambitious-concepts.html
```

---

## 4. Step-by-Step Build Checklist (Executed via Claude Code `opus` `medium`)

### Phase 1: Project Scaffold & Shared Deterministic Engine
- [ ] **Step 1.1:** Initialize `package.json`, `tsconfig.json`, `vite.config.ts`, and `devvit.json` with `@devvit/web`, `react`, `three`, `@types/three`, `hono`, `vite`, and `typescript`. Ensure `npm run build` compiles both `src/client` and `src/server` cleanly AND supports a standalone local browser dev mode (`npm run dev:local`) so we can test everything immediately even before `devvit playtest`.
- [ ] **Step 1.2:** Implement `src/shared/types.ts`, `src/shared/prng.ts`, `src/shared/physics.ts` (120Hz fixed-timestep Newtonian gravity + Boost Ring + Gravity Buoy + Deflector Sail + Repulsor Node + Community Debris collision/bounce + Delivery Station docking), and `src/shared/levelGen.ts` (date-seeded generator with 5 distinct planet biomes + starter seeded debris + automatic solvability sanity check).
- [ ] **Step 1.3:** Run a Node verification test script confirming `levelGen.ts` + `physics.ts` produce deterministic, crash-free simulations across 30 consecutive daily seeds.

### Phase 2: Cozy 3D Three.js Scene & Procedural Web Audio
- [ ] **Step 2.1:** Build `src/client/audio/synth.ts` — pure Web Audio API synthesizer (snap click, rotate tick, launch thruster rumble, boost ring arpeggio, buoy hum, sail ping, debris clink, crash thud, victory chord progression) with mute toggle and safe auto-resume on first user gesture.
- [ ] **Step 2.2:** Build `src/client/scene/OrbitalScene.ts` — Three.js renderer with warm directional + hemisphere lighting, procedural low-poly icosahedron planetoids (biome colors, rotating cloud spheres, glowing atmosphere halo), orbital grid ring, starry background, 3D rocket mesh with exhaust particles, 3D meshes for all 4 placeable parts with selection/rotation gizmos, dotted trajectory preview line, animated debris satellites with hover tooltips, and smooth pointer raycasting (works on both desktop mouse and mobile touch).

### Phase 3: React HUD, Inline Feed Preview & Core Game Flow
- [ ] **Step 3.1:** Build `src/client/components/FeedSplash.tsx` (instant feed-card preview with live spinning planetoid, today's Day #, community deliveries & debris count, personal streak, and big **PLAY** button calling `requestExpandedMode()`).
- [ ] **Step 3.2:** Build `src/client/components/GameHUD.tsx` (part dock with credit costs, budget meter with Par marker, rotate/delete selected part controls, **LAUNCH / RESET** primary button, toggle Community Debris visibility, Day selector / Practice mode, and concise 1-line onboarding hint that vanishes after first placement).
- [ ] **Step 3.3:** Build `src/client/components/WinModal.tsx` (score breakdown, Par medal, live daily leaderboard from Redis, dynamic flair preview, and 1-click **"Post Blueprint to Comments"** button).

### Phase 4: Devvit Web Backend (Redis, Realtime, Flairs, Comments, Scheduler, UGC)
- [ ] **Step 4.1:** Implement `src/server/index.ts` with `@devvit/web/server` (`reddit`, `redis`, `realtime`, `context`):
  - `GET /api/init` — returns today's daily seed (or custom UGC post level data), user info, user streak, daily leaderboard (Redis Sorted Set), and recent community debris list (Redis List capped at 40 items).
  - `POST /api/score` — validates & stores score in Redis sorted set, increments streak, updates dynamic user flair (`setUserFlair`).
  - `POST /api/debris` — stores failed rocket satellite position + username (capped per user/day to prevent spam) and broadcasts via `realtime.send()` so live viewers see it shimmer in.
  - `POST /api/comment` — posts a clean, formatted Blueprint Result Card straight to the current Reddit post via `reddit.submitComment()`.
  - `POST /api/ugc/publish` — lets a player publish their verified custom solar diorama as a brand-new playable custom post via `reddit.submitCustomPost()`.
  - Scheduler handler (`/internal/scheduler/daily-post`) wired in `devvit.json` to auto-post a fresh Daily Diorama every day at UTC midnight.
- [ ] **Step 4.2:** Build `src/client/components/UgcEditor.tsx` (clean modal/mode to drag Launch Moon, Target Station, and Asteroid positions, test-fly to verify solvability, name the level, and click **Publish as Reddit Post**).

### Phase 5: Polish, Build Verification & Root README
- [ ] **Step 5.1:** Responsive polish for both narrow mobile portrait WebViews (360×640) and wide desktop Reddit cards; add subtle camera shake on crash, victory confetti particles, and clean error/offline handling.
- [ ] **Step 5.2:** Write hackathon-ready root `README.md` with clear How to Play, Controls, Daily Loop, Devvit Architecture, and Screenshots/Demo placeholders.
- [ ] **Step 5.3:** Run `npm run typecheck` and `npm run build` with zero errors, verify the live local preview runs smoothly in a real browser, and commit cleanly to git so it's ready for `devvit upload` & `devvit playtest` as soon as your Reddit Developer account is logged in!
