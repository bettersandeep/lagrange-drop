# Game Blueprints & Ambitious Grand-Prize Concepts

> **Goal:** Win **Reddit's Game of the Day Hackathon** (`redditgameofday2026.devpost.com`).
> **Dossier Inputs:** Grounded in [reddit-games-dossier.md](./reddit-games-dossier.md) - avoiding saturated word/pixel-drawing clones, leaning into procedural 2D/3D visual polish, tactile physics, expressive character charm, and deep **Devvit Web** integration (In-Line WebView, Redis, Realtime, Scheduler, Flairs, Comments).

---

## Part 1: Rough Sketches of the Top 3 ADHD Concepts

### Shared Devvit Web Architecture (All Concepts)

```mermaid
flowchart LR
    Sched["Devvit Scheduler (UTC Midnight)"] -->|"reddit.submitCustomPost()"| Post["Daily Custom Post"]
    Post -->|"In-Line WebView"| Feed["Feed Preview + Live Redis Stats"]
    Feed -->|"requestExpandedMode()"| Canvas["60fps Canvas 2D / Three.js + Web Audio"]
    Canvas <-->|"REST /api/*"| Server["Devvit Node/Hono Server"]
    Server <-->|"Sorted Sets / Lists / Hashes"| Redis["Subreddit Redis"]
    Server -->|"realtime.send()"| RT["Live Realtime Channel"]
    RT -->|"connectRealtime()"| Canvas
    Server -->|"setUserFlair() / submitComment()"| Reddit["Dynamic Flairs & Thread Comments"]
```

---

### Sketch 1: ★ Gravitational Sacrifice Golf

**One-liner:** A daily cosmic one-shot golf puzzle where every missed shot freezes in orbit as a glowing gravity pebble, letting the subreddit organically sculpt slingshot rings around black holes.

#### Rough Screen & Flow Sketch
```text
+-------------------------------------------------------+
|  IN-LINE FEED CARD (Zero-friction preview)            |
|  [ Live animated mini-starfield with glowing ring ]   |
|  Day #42: Binary Singularity   •  118 Sacrifices      |
|  Par: 1 Shot  •  Your Streak: 🔥 4   [ ▶ PLAY ]       |
+-------------------------------------------------------+
                         | requestExpandedMode()
                         v
+-------------------------------------------------------+
|  DAY #42  |  SHOTS: 1/3  |  PEBBLES: 118  |  [⏱ Replay]|
|                                                       |
|          .  *   (u/alex)                              |
|        *    . *   <-- Glowing Community Gravity Reef  |
|      *   ( O )  *     (hover pebble to see username)  |
|           Black                                       |
|    🚀====> Hole        .                              |
|   TEE   \ . . .         *  -->  🌀 WORMHOLE CUP       |
|          (dotted arc bends around reef!)              |
|                                                       |
|  [ Drag anywhere to aim & release ]  [⭐ Pull / ❄️ Push]|
+-------------------------------------------------------+
                         | Win or Miss
                         v
+-------------------------------------------------------+
|  WIN CARD -> "HOLE IN 1! (2.4s orbit)"                |
|  Slingshotted by: u/alex, u/nova, u/byte              |
|  [ 💬 Post Shot Seed to Comments ]  [ 🔁 Replay ]     |
+-------------------------------------------------------+
```

#### Core Loop & Polish Checklist
- **Controls:** Single drag-and-release vector anywhere on screen (feels effortless on both mobile thumb and desktop mouse).
- **Animation & Juice:** Procedural parallax starfield, glowing comet ribbon trail, gravitational lensing shimmer near black holes, hit-stop + supernova burst on wormhole sink, harmonic Web Audio chimes pitched to orbital velocity.
- **Anti-Cold-Start Guarantee:** Every daily seed spawns ~25–30 curated starter "Constellation Pebbles" so even a solo judge on a brand-new test subreddit immediately sees and uses a working slingshot reef, then watches their own missed shots freeze live into the field.

---

### Sketch 2: Daily Lawbreaker

**One-liner:** A sterile 2D physics test chamber where 3 hidden laws of reality mutate every day; experiment in 5-second bursts, crack the laws, and post spoiler-tagged lab reports.

#### Rough Screen & Flow Sketch
```text
+-------------------------------------------------------+
|  DAY #42 LAB CHAMBER   |  TRIAL #3  |  CRACKED: 1/3   |
|  [■ LAW 1: ██████] [■ LAW 2: ██████] [✓ LAW 3: RED]   |
+-------------------------------------------------------+
|                                                       |
|    [START]      +-------+                             |
|     (🔮)  ~~~>  | RED   |        ⚡ (Law #2 synth cue!)|
|    Relic        | BLOCK |             |               |
|                 +-------+             v               |
|       🔔 Bell               ===== [ 🎯 GOAL ]         |
|     (placed tool)                                     |
|                                                       |
|  TOOLS: [🔔 Bell] [💨 Fan] [🧱 Bumper]   [ ▶ RUN ]    |
|  [ 🧪 Open Hypothesis Drawer ]   [ ↺ Reset (0.2s) ]   |
+-------------------------------------------------------+
                         | On Solve
                         v
+-------------------------------------------------------+
|  LAB REPORT #42  •  2 Moves  •  3/3 Laws Cracked      |
|  Community Solved: 64%  •  Flair -> 🧪 Lawbreaker     |
|  Spoiler Preview:                                     |
|  "Day #42 | 2 moves | >!Acoustic Gravity!< ..."       |
|  [ 💬 Post Lab Report to Thread ]                     |
+-------------------------------------------------------+
```

#### Core Loop & Polish Checklist
- **Orthogonal 18-Law Engine:** 1 Force law (e.g., *Sound Attracts*, *Up-is-Down on Even Seconds*), 1 Material law (e.g., *Red Solidifies Only When Moving*, *Glass Teleports*), 1 Trigger law (e.g., *Every 3rd Bounce Reverses Momentum*).
- **1-to-1 Diegetic Tells:** Whenever Law #1, #2, or #3 triggers, its badge pulses with a matching color ring on the canvas + distinct Web Audio synth motif - players *never* think it's a bug; they feel like Einstein cracking a code.

---

### Sketch 3: 3-Ball Synergy Pachinko

**One-liner:** Balatro meets neon/cozy physics pachinko - a 90-second daily seeded run where you draft rule-breaking physics modifiers between 3 balls to unleash screen-melting score explosions.

#### Rough Screen & Flow Sketch
```text
+-------------------------------------------------------+
|  DAILY BOARD #42  |  BALL 3/3  |  SCORE: 1,420,800 🔥 |
|  BUILD: [🧬 Mitosis] + [⚡ Arc Coil] + [🔄 Antigrav]  |
+-------------------------------------------------------+
|              ▼  (Drag left/right to aim)              |
|            ( ● )                                      |
|         o    ★    o    o    ★                         |
|      o    ⚡----⚡    o    o     <-- Chain lightning!  |
|         (●)(●)  ★   (●)         <-- Cloned balls!     |
|      o    o    o    ★    o                            |
|   [ 2x ]  [ 5x ]  [ 10x ]  [ 5x ]  [ 2x ]             |
+-------------------------------------------------------+
          Between Ball 1->2 and Ball 2->3:
+-------------------------------------------------------+
|  DRAFT MODIFIER (Same seeded choices for all Reddit!) |
|  [🧬 MITOSIS]      [⚡ ARC COIL]     [🔄 ANTIGRAV]    |
|  Split every       Hits zap 2        Gold pegs flip   |
|  5th bounce        nearby pegs       gravity 1.5s     |
+-------------------------------------------------------+
```

#### Core Loop & Polish Checklist
- **Controls:** Slide to aim, tap/release to drop, tap 1 of 3 modifier cards between balls. Zero learning curve.
- **Animation & Juice:** Pentatonic Web Audio pitch-ramping on consecutive peg hits, micro hit-stop on multiplier buckets, animated floating score popups (`+4,000 × 8!`), screen shake, and a strict 40-ball physics cap (overflow splits convert straight into glowing `+MULTIPLIER` lightning bolts to keep mobile locked at 60fps).

---

## Part 2: More Ambitious, Dossier-Backed "Grand Prize" Concepts

Looking at our [dossier](./reddit-games-dossier.md), the games that truly swept Reddit's previous hackathons (**BridgeDit!**, **krawlings**, **Sword & Supper**, **Oneline**) shared four traits that most hackathon entries lack:
1. **Cozy/Iconic 3D or High-Craft Stylized Visuals** (Three.js low-poly dioramas or expressive animated characters with secondary motion).
2. **A Playable "Watch It Unfold" Spectacle** (you build/choose/act, hit Go, and watch physics/simulation create comedy or awe).
3. **Expressive Personality** (a memorable mascot, creature, or miniature world you instantly care about).
4. **UGC or Community Persistence** (players don't just post a score - they leave behind a level, a ghost, a tombstone, or a contraption inside Reddit).

Here are **4 significantly more ambitious concepts** engineered specifically to claim the **$15,000 Best Daily Game** crown:

---

### Ambitious Idea A: **ORBITAL ARCHITECT** *(Procedural 3D Cozy Solar Diorama + UGC)*
> *Combines BridgeDit!'s winning 3D diorama polish + Gravitational Sacrifice Golf's community stigmergy.*

- **The Pitch:** Every day spawns a miniature, rotating **3D low-poly planetoid** (Three.js with toon lighting, soft bloom, and floating clouds). You have a daily municipal budget to snap **3D orbital rings, gravity slings, solar sails, and bounce moons** around the planet so a tiny Express Mail Rocket can deliver a package from Moon A to Moon B without crashing into today's meteor shower.
- **Why It's Mindblowing:**
  - **Real 3D orbit camera** you can spin around the tiny world in the Reddit feed.
  - **Live Community Debris Layer:** Failed launches from other Redditors become tiny orbiting space-junk satellites in Redis/Realtime that you can literally bounce off or dodge!
  - **Built-In 3D Course Editor (UGC):** Players can move planets/moons to design their own solar delivery puzzles and click **"Publish to Subreddit"** to mint a brand-new playable Reddit post via `reddit.submitCustomPost()`.
- **Dossier Alignment:** Directly hits the exact winning DNA of *BridgeDit!* (cozy 3D + budget + physics simulation + UGC) while upgrading it with Realtime community orbital trails and zero-asset procedural Three.js geometry.

---

### Ambitious Idea B: **THE DAILY SPIRE** *(Procedural 3D Isometric Micro-Roguelike + "Dark Souls" Reddit Tombstones)*
> *Combines Sword & Supper's beloved RPG loop + Balatro's daily seed + asynchronous Dark Souls bloodstains.*

- **The Pitch:** A crisp, **3-minute daily 5-floor isometric 3D dungeon** (procedural low-poly tiles + cute expressive voxel/geometric hero with squash-and-stretch combat animations). Every Redditor gets the exact same seeded 5 floors, monster patterns, and 3-card relic drafts - played with ultra-snappy tap/swipe tactical turns.
- **Why It's Mindblowing:**
  - **Reddit Tombstone Echoes (Redis):** Whenever a Redditor dies on Floor 3 or 4, their death is saved in Redis as a glowing **3D Tombstone** on that exact tile - complete with their Reddit username, a 4-word preset epitaph (*"Trusted the mimic chest"*), and **1 relic from their build** that future players can inspect and loot!
  - **Ghost Party Race:** On Floor 5 (the Daily Boss), translucent silhouettes of the top 3 Redditors' winning turns play beside you if you toggle "Rival Ghosts."
  - **Reddit Flairs & Build Cards:** Surviving Floor 5 awards a daily class flair (`⚔️ Spire Slayer • Day 42`) and posts a sleek tactical summary to comments.
- **Dossier Alignment:** RPGs (*Sword & Supper*) have massive retention on Reddit, and no one has shipped a genuinely polished, 3-minute seeded **3D isometric daily roguelike** with Dark Souls-style Reddit tombstones.

---

### Ambitious Idea C: **TERRAFORM 60** *(Living 3D Voxel Island vs. Daily Weather Catastrophe)*
> *Combines cozy 3D miniature toy-worlds + high-tension simulation spectacle + zero language barrier.*

- **The Pitch:** Every day generates a gorgeous **procedural 3D hex/voxel island** (Three.js with animated water waves, swaying procedural trees, and a tiny village of reactive, wide-eyed critters with spring-bone antennae). A looming daily disaster is forecast - **Day 42: Twin Tsunami + Lava Surge**. You get **6 Terraform Moves** (Raise Cliff, Carve Trench, Freeze Ice-Wall, Plant Windbreak, Build Bridge) before hitting **TRIGGER STORM** to watch a dramatic 15-second real-time fluid/weather simulation sweep the island.
- **Why It's Mindblowing:**
  - **Instant visual storytelling:** Even in the inline feed card, the island gently bobs in animated water with rain/volcano particles - impossible to scroll past.
  - **Dramatic 15-Second Payoff:** Watching your carved trench redirect lava into the ocean to create obsidian bridges while your little critters cheer (or get comically launched into the air) is pure viral comedy.
  - **Subreddit Survival Heatmap:** After your run, toggle the Redis-backed **Community Blueprint Overlay** to see which hexes 80% of Redditors raised vs. where your weird strategy saved 100% of villagers.
- **Dossier Alignment:** Zero text barrier (global audience), insane "Delightful UX" & "Polish" visual wow-factor, natural daily variety via weather/island seeds.

---

### Ambitious Idea D: **CLOCKWORK COURIER** *(Tactile 2.5D Contraption Builder + Expressive Mascot + Replay GIFs)*
> *Combines krawlings' expressive charm + BridgeDit!'s contraption loop + viral comment replays.*

- **The Pitch:** A daily Rube Goldberg delivery puzzle where you escort a delightfully clumsy **paper-craft Snoo-bot** (with eye-tracking toward hazards and floppy spring-physics antennae) from Inbox to Outbox across a daily desk-diorama. You snap 4–6 tactile parts (springboards, fans, magnetic cranes, seesaws, portals) onto the board, hit **SEND IT**, and watch physics unfold.
- **Why It's Mindblowing:**
  - **Two Scoring Modes:** *Minimalist* (fewest parts / lowest budget) AND *Style* (most airtime + flips + bounces before landing), creating two rival leaderboards in the same thread.
  - **1-Click Deterministic Replay Seeds in Comments:** Anyone can click a comment's blueprint code inside the app to watch *exactly* how `u/engineer99` launched the Snoo-bot off a ceiling fan into a triple backflip.
  - **UGC Level Maker:** Drag obstacles onto a blank desk, verify it's solvable by clearing it once, and publish it directly as a new playable post in the subreddit.

---

## Part 3: Decision Matrix (Judging Fit vs. 44-Hour Deadline Reality)

> **Deadline Check:** Submissions close **December 8, 2026 at 6:00 PM PST** (~44 hours from now). Remember: **Polish is 25% of the score**, and a half-finished 3D epic loses to a razor-sharp, 60fps masterpiece every time.

| Concept | Visual "Wow" Factor | Reddit-Native Depth | Daily Replayability | 44-Hour Build Risk | Best If You Want... |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **1. Gravitational Sacrifice Golf** | 9/10 *(glowing 2D cosmic)* | **10/10** *(Realtime orbital reefs + assists)* | 9/10 | **Low-Med** *(very clean scope)* | Highest originality-to-risk ratio; unforgettable Realtime community hook |
| **2. Daily Lawbreaker** | 8/10 *(sleek lab + cues)* | 9/10 *(spoiler lab reports + discovery %)* | **10/10** *(mutating rules)* | **Medium** *(law balancing)* | Pure cerebral "aha!" genius that turns comments into a science lab |
| **3. 3-Ball Synergy Pachinko** | 9/10 *(neon juice + Web Audio)* | 8/10 *(build recipes + meta telemetry)* | **10/10** *(Balatro loop)* | **Low** *(safest AAA polish)* | Guaranteed 60fps dopamine explosion + zero cold-start risk |
| **A. Orbital Architect (3D)** | **10/10** *(cozy Three.js 3D)* | **10/10** *(debris + UGC posts)* | 9/10 | **High** *(3D physics + editor)* | A true *BridgeDit!* successor with jaw-dropping 3D + UGC |
| **B. The Daily Spire (3D Iso)** | **10/10** *(low-poly iso 3D)* | **10/10** *(Reddit tombstones + loot)* | **10/10** *(seeded roguelike)* | **High** *(combat + relics + 3D)* | A breakout daily RPG with Dark Souls social magic |
| **C. Terraform 60 (3D Voxel)** | **10/10** *(living 3D island)* | 8/10 *(survival heatmap + shares)* | 9/10 | **High** *(fluid/weather sim)* | Unrivaled feed-stopping visual spectacle with zero text needed |
| **D. Clockwork Courier (2.5D)** | 9/10 *(mascot + contraptions)* | 9/10 *(replays + UGC posts)* | 9/10 | **Med-High** *(physics + parts)* | Maximum charm, humor, and viral replayability |

---

### Strategic Sweet-Spot Recommendation

If you want **maximum ambition WITHOUT blowing the 44-hour polish budget**, two stand above the rest:
1. **The Ambitious-Yet-Bulletproof Winner: *Terraform 60* (simplified to a crisp 7×7 procedural 3D hex island with Three.js + cellular water/lava flood sim)** OR ***Orbital Architect* (2.5D/3D procedural Three.js version of *Gravitational Sacrifice Golf*)** - gives you **10/10 3D visual spectacle** without needing external 3D models or complex character rigging.
2. **The Pure-Polish Assassin: *3-Ball Synergy Pachinko* or *Gravitational Sacrifice Golf*** - lets us spend 50% of our time on **insane animation juice, Web Audio synthesis, inline feed polish, Realtime effects, dynamic flairs, and comment cards** so every single pixel feels launch-ready.
