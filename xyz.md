## Inspiration

I grew up playing Miniclip games and wanting to be an astronaut.
This hackathon felt like the right excuse to finally mash those two things together.
I wanted Lagrange Drop to be 3D without going full photorealism-something playful and readable in a Reddit feed, which is why I went with a low-poly paper-craft style.

I also wanted a daily puzzle that actually uses Reddit's community instead of just pasting scores in the comments.
When someone crashes their rocket into an asteroid or falls back into Earth, their broken spacecraft stays drifting in orbit as Community Debris with their `u/username` and avatar.
The next person who opens the post flies through the wreckage of earlier attempts, and can even bounce off another Redditor's crash to save budget and grab the #1 spot.

## What it does

Lagrange Drop is a daily 3D orbital-slingshot puzzle built natively for Reddit with Devvit Web.

- **A new daily orbit at UTC midnight:** Each week ramps up in difficulty (*Cadet → Director → Anomaly → Deep Space*) across five rotating worlds (origami Earth with real-world continents, Europa, Kepler-22b, Io, and Enceladus), with shifting mission budgets (`$70M-$100M USD`), daily part bans (like *Ion Gate Offline*), and 1–4 asteroid gravity wells.
- **Five orbital parts to place and aim:** Ion Gates (boost and redirect), Moonlets (gravity pull), Solar Sails (mirror bounce), Pulsars (repulsion), and Aerobrakes (drag clouds).
  While building, a 5.5-second dotted trajectory preview updates live and turns green when your setup will dock.
- **Live Community Debris:** Verified crash wrecks (four broken spacecraft designs, plus 12 historic probes like *Vanguard 1*, *Aryabhata*, and *Chandrayaan-1*) stream into the level over Devvit Realtime and act as real physical bumpers.
- **Scores, streaks, and spoiler-safe Flight Cards:** Docking awards a server-verified score (Base + Budget Saved + Speed + Style + Par medal), tracks daily streaks and user flair without overwriting existing flair, and lets you drop a compact spoiler-safe Flight Card straight into the comments.
- **Built-in Course Builder:** Tap the wrench icon to drag the launch pad, station, and asteroids around, pick a planet, set your own budget and part bans, prove it's solvable with a test flight, and publish it as a new playable Reddit post.
- **Little astronomy details:** Hover almost anything in 3D space-continents, historic probes, the host star, neighboring planets, or background galaxies (*Andromeda M31*, *Whirlpool M51*, *Sombrero M104*)-for real astronomy tooltips, all scored by a procedural Web Audio space-lofi soundtrack.

## How I built it

- **Shared 120 Hz physics (`src/shared/`):** The browser and the Devvit server run the exact same semi-implicit Euler orbital simulation (`physics.ts`) on a 24-step quantized angle grid with a seeded PRNG (`prng.ts`).
  Every winning score and crash wreck is re-simulated on the server before it hits Redis.
- **Procedural low-poly Three.js engine (`src/client/scene/OrbitalScene.ts`):** Everything-Earth's continents, the multi-stage launcher, the modular space station, asteroids, wreckage, and the aurora/galaxy GLSL sky dome-is generated in code with zero external `.glb` models, textures, or audio files.
  That keeps the entire WebView bundle under 900 KB so it loads fast on mobile.
- **Web Audio synth (`src/client/audio/synth.ts`):** All sound effects and the 76 BPM Rhodes space-lofi loop are synthesized in real time using the Web Audio API.
- **Devvit Web + Hono + Redis (`src/server/index.ts`):** Handles UTC-midnight scheduled daily posts, leaderboards, capped Redis sorted-set debris pools, Realtime wreck broadcasts, comment Flight Cards, and UGC post publishing.

## Challenges I ran into

- **Keeping client and server physics identical:** Even tiny floating-point or planet-rotation differences between the browser and Devvit's Node runtime would cause legit wins to fail server verification.
  Quantizing part angles to 15-degree steps, holding Earth still during Build Mode, and running a 30-day / 750-run fuzz script (`npm run verify`) caught every edge case.
- **Making 3D readable on a phone inside Reddit:** Reddit's feed and mobile modal are tight spaces.
  Getting the camera framing right, adding a pan slider and zoom buttons, adding a live 3D placement ghost, and handling `webglcontextlost` took a lot of iteration.
- **Blocking $0 exploits and impossible days:** Every generated daily orbit and player-made course runs through a 24-angle unassisted check (so you can't win with zero parts) and a solver that proves a Par solution exists.

## Accomplishments that I'm proud of

- Packing a full 3D orbital game, custom aurora/galaxy shaders, real-world Earth continents, and a procedural soundtrack into under 900 KB with zero external media files.
- Having genuine server-verified physics for both leaderboards and crash debris.
- Making failed runs actually fun-seeing other players' wrecks pile up in orbit (and using them as bumpers) makes the game feel like it belongs on Reddit.

## What I learned

- On Reddit, the first three seconds decide everything.
  Putting the live spinning 3D Earth, aurora sky, and today's mission stats directly on the inline feed splash pulls people in way better than a static title card.
- Good visual feedback does half the teaching.
  Adding the green Target-Lock preview, the 3D placement ghost, and the dashed ghost trail of your previous crash made orbital mechanics click immediately without needing a wall of tutorial text.

## What's next for Lagrange Drop

- **Weekly Community Grand Prix:** Featuring the top-upvoted player-built courses in a weekend bracket.
- **Top-Run Ghost Replays:** Letting players watch the #1 leaderboard trajectory after they finish the daily drop.
- **New cosmic hazards:** Binary star orbits, comet flybys, and more exoplanet systems.
