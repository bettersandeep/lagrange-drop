# Reddit's Game of the Day Hackathon - Submission Checklist

**Hackathon:** [Reddit's Game of the Day Hackathon 2026](https://redditgameofday2026.devpost.com/)  
**Deadline:** **December 8, 2026, 6:00 PM PST** (**December 9, 2026, 7:30 AM IST**)  
**Time Remaining:** ~28 hours (as of Dec 8, ~3:30 AM IST)

---

## Phase 1: Accounts & Prerequisites (Do Right Now - ~10 mins)

- [ ] Verify you have an active **Reddit account** ready for development and testing.
- [ ] Sign in to the **Reddit Developer Portal** at [`developers.reddit.com`](https://developers.reddit.com/) and accept the developer terms.
- [ ] Create or log in to your **Devpost account** and click **Join Hackathon** on [`redditgameofday2026.devpost.com`](https://redditgameofday2026.devpost.com/).
- [ ] Create a **public** test subreddit with **fewer than 200 members** (e.g., `r/<your_test_sub>`) where your account is a **moderator**.
  - Confirm subreddit visibility is set to **Public** so judges can open and play your post without requesting access.
- [ ] Install the Devvit CLI globally and authenticate:
  ```bash
  npm install -g devvit
  devvit login
  ```

---

## Phase 2: App Setup & Playtesting on Reddit

- [ ] Build and upload your app to Reddit:
  ```bash
  devvit upload
  ```
- [ ] Install the uploaded app to your public `<200`-member test subreddit (via CLI `devvit install r/<your_test_sub>` or the Developer Portal).
- [ ] Start a live playtest session:
  ```bash
  devvit playtest r/<your_test_sub>
  ```
- [ ] Create/trigger the live **daily custom post** in `r/<your_test_sub>` and verify it loads and plays smoothly on:
  - [ ] **Desktop Reddit** (web browser)
  - [ ] **Mobile Reddit** (iOS/Android app or mobile web)
- [ ] Verify all core Devvit integrations work end-to-end on Reddit:
  - [ ] **Redis leaderboards** save and rank scores accurately.
  - [ ] **Daily streaks** persist across reloads/sessions.
  - [ ] **Realtime** updates sync cleanly between sessions/players.
  - [ ] **User flairs** update or award as expected.
  - [ ] **Comments** (e.g., blueprint/score sharing) post cleanly to the thread.

---

## Phase 3: Required Submission Materials

- [ ] **App Listing URL:** Copy your app's listing URL from [`developers.reddit.com`](https://developers.reddit.com/).
- [ ] **Live Demo Reddit Post URL:** Copy the direct link to your playable custom post inside your public `<200`-member test subreddit.
  - [ ] Make sure the post title, inline preview, and pinned/top comment are **self-explanatory for judges** (clear CTA, brief controls, and what to try).
- [ ] **Root `README.md`:** Ensure the repository root `README.md` clearly documents:
  - [ ] **How to Play** (objective and win condition)
  - [ ] **Controls** (desktop & mobile)
  - [ ] **Daily Loop** (what resets daily, streaks, leaderboards)
  - [ ] **Devvit Features** used (Custom Post, Redis, Realtime, Comments, Flairs, Scheduler, etc.)
- [ ] **Devpost Project Story & Description:** Draft a concise, well-structured submission covering all **4 judging criteria equally**:
  - [ ] **Delightful UX:** Fast load into gameplay, intuitive 3D controls, clear visual feedback, smooth mobile + desktop ergonomics.
  - [ ] **Polish:** Visual cohesiveness, audio/haptics/juice, responsive layout, clean error handling, zero rough edges.
  - [ ] **Reddit-Like & Community-Minded:** Native subreddit integration - blueprint sharing in comments, community leaderboards, flairs, UGC level creation/sharing, and social competition.
  - [ ] **Fresh Recurring Content:** Daily puzzle/orbit seed rotation, streak mechanics, and player-created UGC levels that keep players returning every day.

---

## Phase 4: High-Impact Optional Boosters (Huge Judging Advantage)

- [ ] **60–90 Second Demo Video:** Record a crisp, fast-paced walkthrough showing the full experience:
  1. Inline Reddit feed preview → launching into the game
  2. 3D orbit camera inspection
  3. Snapping orbital parts together
  4. Launching the rocket
  5. Live space-junk bounce / physics interaction
  6. Winning the level + posting the blueprint to comments
  7. Publishing a UGC level for the community
- [ ] **3–5 Crisp Screenshots + Thumbnail Banner:** Capture high-resolution, clean shots of the inline preview, 3D orbital builder, mid-flight action, leaderboard/streaks, and a sharp cover thumbnail for Devpost.
- [ ] **Public GitHub Repository Link:** Make the repo public (if not already), double-check no secrets/tokens are committed, and attach the link on Devpost.

---

## Phase 5: Final Pre-Submit Verification (1 Hour Before Deadline)

- [ ] **Cross-Platform Smoke Test:** Open the live demo post URL on **Desktop Reddit** (logged-in + incognito check for public visibility) and **Mobile Reddit**.
- [ ] **Zero Console Errors / Broken Assets:** Check browser DevTools console and network tab to confirm no missing textures, 404s, or uncaught runtime errors.
- [ ] **Confirm App Remains Uploaded:** Verify your latest build is uploaded on `developers.reddit.com` and installed on your test subreddit.
  - *Note:* Your app **does NOT need full App Review publishing** to be eligible for judging - just uploaded and playable in your `<200`-member public test subreddit.
- [ ] **Double-Check All Devpost Links:** Click every URL in your Devpost draft (App listing, live Reddit post, video, GitHub repo) to confirm none are broken or private.
- [ ] **Submit Early on Devpost:** Hit **Submit** at least 30–60 minutes before **Dec 8, 6:00 PM PST / Dec 9, 7:30 AM IST** to avoid last-minute upload or form glitches (you can still edit before the deadline if needed).
