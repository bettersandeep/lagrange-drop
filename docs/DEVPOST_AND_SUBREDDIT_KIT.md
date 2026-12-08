# Lagrange Drop - Devpost Project Story, Demo Script & r/LagrangeDrop Customization Kit

---

## 1. Devpost "Project Story" (Copy & Paste directly into the Devpost Markdown box)

```markdown
## Inspiration
Most daily puzzle games are solo word grids or 2D trivia - you finish your attempt, copy a block of colored squares, and compare notes in the comments. We wanted to build a **daily 3D orbital mechanics game** that could *only* exist on Reddit: one where every player's failed launch literally reshapes the puzzle for everyone else in the subreddit.

When a Redditor crashes their rocket into an asteroid or gravity well, their broken spacecraft remains drifting in orbit as **Community Debris** - tagged with their `u/username` and Reddit avatar. The next player who opens the daily post doesn't just see a leaderboard; they fly through a living graveyard of their subreddit's attempts, and can even **ricochet off a fellow Redditor's wreckage** to save mission budget and steal the #1 spot.

## What it does
**Lagrange Drop** is a daily 3D orbital-slingshot engineering puzzle built natively for Reddit with Devvit Web:

- **One Daily Orbital Puzzle at UTC Midnight:** Every day follows a 7-day escalating difficulty curve (*Cadet → Director → Anomaly → Deep Space*) with rotating planetary biomes (real-world origami Earth, Europa, Kepler-22b, Io, Enceladus), variable mission budgets (`$70M–$100M USD`), daily hardware bans (e.g., *Ion Gate Offline*), and 1–4 asteroid gravity wells.
- **5 Tactile Space Parts:** Place and aim **Ion Gates** (boost & redirect), **Moonlets** (gravity pull), **Solar Sails** (mirror reflection), **Pulsars** (radiation repulsion), and **Aerobrakes** (drag clouds) on a 3D orbital plane with a live 5.5-second marching trajectory preview that locks emerald when docking is predicted.
- **Living Community Debris (Realtime):** Verified crash wrecks (4 damaged spacecraft silhouettes tinted by user livery, seeded with 12 historic probes like *Vanguard 1*, *Aryabhata*, and *Chandrayaan-1*) stream live into the subreddit's orbital field via Devvit Realtime, and players can bounce off them for style points.
- **Spoiler-Safe Mission Cards & Streaks:** Docking awards a server-verified score (Base + Budget Saved + Speed + Style + Par Medal), updates daily streaks and non-destructive user flair, and lets players post a compact, spoiler-safe Flight Card directly to the Reddit comments.
- **Built-In Course Builder (UGC):** Players can drag the launch pad, orbital station, and asteroids, set custom budgets and hardware bans, verify their level is solvable with a live test flight, and publish it as a brand-new playable Reddit post.
- **Astronomical Delight:** Hover any object in 3D space - including real-world continents on Earth, historic probes, distant Sol/Saturn/Mars, and deep-space spiral galaxies (*Andromeda M31*, *Whirlpool M51*, *Sombrero M104*) - for real astronomy tooltips, backed by a zero-asset procedural Web Audio API Rhodes space-lofi soundtrack.

## How we built it
- **Shared Deterministic 120 Hz Physics (`src/shared/`):** Both the browser client and the Devvit server run the exact same fixed-timestep semi-implicit Euler orbital integrator (`physics.ts`) with a 24-step quantized angle grid and seeded Mulberry32 PRNG (`prng.ts`). Every score and crash wreck is re-simulated server-side before being saved to Redis - making client-side cheating impossible.
- **Custom Low-Poly 3D Engine (`src/client/scene/OrbitalScene.ts`):** Built directly in Three.js with zero external `.glb` models, textures, or audio files so the entire WebView bundle stays under 900 KB for instant mobile loads. Earth features procedural origami non-uniform triangulation over real-world continent polygons, while the sky dome runs a custom GLSL shader for shimmering aurora curtains, galaxies, and distant solar bodies.
- **Procedural Web Audio Synthesizer (`src/client/audio/synth.ts`):** Pure Web Audio API synthesis for thruster ignition, Ion Gate boosts, Solar Sail pings, debris ricochets, docking fanfare, and a 76 BPM Rhodes space-lofi score.
- **Devvit Web + Hono + Redis (`src/server/index.ts`):** Handles daily UTC-midnight post scheduling, server-verified leaderboards, capped Redis sorted-set debris pools (`zAdd`/`zRemRangeByRank`), Realtime wreck broadcasts, spoiler-safe comment posting, and UGC course publishing.

## Challenges we ran into
- **Bit-Identical Client/Server Determinism:** Floating-point drift or subtle spin mismatches between the browser and Devvit's Node runtime would cause valid wins to fail server verification. We solved this by quantizing part headings to 15-degree steps (`0..23`), locking Earth spin during Build Mode, and validating all 30 consecutive generated days across 750 fuzz runs (`npm run verify`) with zero discrepancies.
- **Mobile-First 3D Readability in Reddit's WebView:** Reddit's inline feed and mobile modal have tight viewports. We tuned responsive camera framing, added a thumb-friendly pan rail and zoom controls, built a live 3D placement ghost, and wired `webglcontextlost` recovery + mobile haptic pulses.
- **Preventing Zero-Budget Exploits & Unsolvable Days:** Every daily level and UGC submission runs through an automated 24-spin unassisted-safety check (ensuring players can't win with `$0M` spent) plus a multi-part solver that verifies a clean Par solution exists before the day ever goes live.

## Accomplishments that we're proud of
- **Zero External Assets, Under 900 KB:** Full 3D origami planets, modular ISS station, multi-stage LVM3 launcher, aurora shaders, and a complete procedural lofi soundtrack - all generated in TypeScript and GLSL for near-instant Reddit WebView loading.
- **True Server-Verified Multiplayer Physics:** Every leaderboard entry and every floating crash wreck in `r/LagrangeDrop` is deterministically re-simulated by the server.
- **A Daily Loop That Feels Like Reddit:** Community Debris turns every player's failure into shared subreddit lore and emergent gameplay, while the 7-day cadence and Course Builder give players a reason to return every single day.

## What we learned
- Designing for Reddit's feed means the **first 3 seconds matter most** - showing the live spinning 3D Earth, aurora sky, and today's mission telemetry right inside the feed splash converts scrollers into players far better than a static banner.
- Visual feedback multiplies physics intuition: adding the **emerald Target-Lock trajectory**, **3D placement ghost**, and **last-attempt ghost trail** transformed orbital mechanics from intimidating math into a tactile, one-more-try puzzle.

## What's next for Lagrange Drop
- **Weekly Community Grand Prix:** Curating the top-upvoted player-created UGC courses into an official weekend tournament bracket.
- **Ghost Replay Sharing:** Letting players watch the #1 leaderboard solution's orbital path *after* they complete the daily mission.
- **New Celestial Anomalies:** Binary star systems, Lagrange-point wormholes, and seasonal comet flybys.
```

---

## 2. 60–90 Second Demo Video Shot-by-Shot Script

1. **0:00–0:10 - The Reddit Feed Hook:** Show `r/LagrangeDrop` on Reddit with the live interactive Feed Splash (spinning origami Earth, aurora sky, today's theme & budget). Click **Play Today's Drop**.
2. **0:10–0:25 - Tactile 3D Building:** Select **Ion Gate** - show the live 3D placement ghost turning emerald/vermilion, drop it in orbit, drag the golden aim knob, and watch the marching trajectory dots snap to **emerald Target Lock** while the ISS docking collar pulses.
3. **0:25–0:42 - Liftoff, Telemetry & Community Debris:** Hit **Launch**! Show the coastal liftoff steam plume, live Apollo telemetry (`T+02.4s · 7.4 km/s`), hover over a floating piece of **Community Debris** (showing a Redditor's name/probe), and show a crash turning into a **dashed Last-Attempt Ghost Trail** on reset.
4. **0:42–0:58 - Docking Victory & Reddit Loop:** Nudge the part using the ghost trail, launch, hit the **cinematic emerald docking shockwave**, show the **Server-Verified Score + Par Medal + Leaderboard**, and click **Share Flight Card to Comments**.
5. **0:58–1:15 - Course Builder (UGC) & Easter Eggs:** Open the **Course Builder** wrench, drag an asteroid, toggle a banned part, and pan across the sky to hover **Andromeda (M31)** and **Sol (The Sun)** to close on a memorable studio-polish note.

---

## 3. `r/LagrangeDrop` Subreddit Customization Kit

### Visual Assets (Saved in `assets/`)
- **Subreddit Icon & Devpost Icon:** `assets/devpost-icon.png` (1:1 square low-poly origami diorama - upload to both Devpost Thumbnail and `r/LagrangeDrop` → Mod Tools → Look and Feel → Community Appearance → Community Icon).
- **Subreddit Banner:** `assets/subreddit-banner.png` (wide panoramic origami diorama - upload to `r/LagrangeDrop` → Mod Tools → Look and Feel → Banner).
- **Accent / Theme Colors (Mod Tools → Look and Feel → Appearance):**
  - Primary / Base Color: `#131d2d` (Midnight Cosmos)
  - Highlight / Accent Color: `#38d9c0` (Orbital Emerald) or `#ff4500` (Launch Vermilion)

### Community Description (Mod Tools → General Settings)
> Daily 3D orbital-slingshot puzzle on Reddit. Launch from Earth, slingshot past asteroids, bounce off fellow Redditors' crash wreckage, and dock under Par. New mission every day at 00:00 UTC + built-in Course Builder.

### Post Flairs (Mod Tools → Look and Feel → Post Flair)
Create 4 clean flairs (zero emojis):
1. `Daily Drop` - Background `#131d2d`, Text `#38d9c0` (Mod-only for daily UTC posts)
2. `Community Course` - Background `#1e293b`, Text `#f59e0b` (For player-published UGC levels)
3. `Par Solution` - Background `#14332a`, Text `#5cf2a6` (For strategy discussions)
4. `Mission Report` - Background `#272038`, Text `#a78bfa` (For high scores & feedback)

### Subreddit Rules (Mod Tools → Rules)
1. **No Spoiler Solutions in Titles:** Keep daily flight paths inside spoiler tags or use the in-game spoiler-safe Flight Card.
2. **Test Your Custom Courses:** All published UGC courses are server-verified solvable - include a creative title and challenge note!
3. **Keep Mission Control Friendly:** Celebrate clever low-budget Par runs and chaotic Community Debris bounces.

### Pinned Welcome Post (Post & Pin to Top of `r/LagrangeDrop`)
**Title:** `Welcome to r/LagrangeDrop - Daily 3D Orbital Slingshot Puzzle`
**Body:**
> Welcome to Mission Control!
>
> **Lagrange Drop** is a daily 3D orbital engineering game built directly inside Reddit:
> - **New Daily Orbit at 00:00 UTC:** Each day of the week brings a fresh biome, budget, asteroid layout, and hardware twist (*Cadet → Director → Anomaly → Deep Space*).
> - **Community Debris:** When you crash, your wrecked spacecraft stays in orbit for the rest of the subreddit - and other players can bounce off your wreckage to save budget!
> - **Build Your Own Course:** Tap the wrench icon inside any game to design, verify, and publish your own orbital puzzle straight to `r/LagrangeDrop`.
>
> Drop your spoiler-safe Flight Card in the daily thread and see if you can beat Par!
