import { serve } from '@hono/node-server';
import { context, createServer, getServerPort, realtime, reddit, redis } from '@devvit/web/server';
import { Hono, type Context as HonoContext } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { BIOMES, biomeOf, debrisLivery, generateDailyLevel, unassistedSafe } from '../shared/levelGen';
import { PART_LABELS, autoCauseOfDeath, buildAttemptRow, formatAttemptRow } from '../shared/flightLog';
import {
  MAX_SPEED,
  ROT_STEPS,
  partsCost,
  sanitizeDebrisPos,
  scoreRun,
  simulate,
  snapLaunch,
  validateBuild,
} from '../shared/physics';
import { dayKeyOf } from '../shared/prng';
import {
  MAX_ASTEROIDS,
  MAX_PARTS,
  PART_COSTS,
  TITLE_MAX,
  type AttemptRow,
  type Circle,
  type CommentResponse,
  type CommunityDebris,
  type FlairLabel,
  type InitResponse,
  type LeaderboardEntry,
  type Level,
  type Part,
  type PartKind,
  type ScoreBreakdown,
  type ScoreResponse,
  type SimResult,
  type UgcPublishResponse,
  type Vec2,
} from '../shared/types';

const APP_TITLE = 'Lagrange Drop';
const LEADERBOARD_SIZE = 15;
const DEBRIS_KEEP = 40;
const DEBRIS_PER_USER_PER_DAY = 3;
const UGC_PER_USER_PER_DAY = 3;
const DAY_SEC = 86_400;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ATTEMPT_TTL_MS = 14 * DAY_SEC * 1000;
const ASSIST_TTL_SEC = 14 * DAY_SEC;
/** Publish attempts (each runs the CPU-heavy proof checks) per user per day. */
const UGC_TRIES_PER_USER_PER_DAY = 30;
/** Rotation steps of the pre-72-step physics; UGC records without `rotSteps` use it. */
const LEGACY_ROT_STEPS = 24;
/** Zero-width and bidi control characters, which can spoof or hide text in titles. */
const CONTROL_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
/** Characters Reddit markdown gives meaning to. */
const MARKDOWN_RE = /[\\`*_~^[\]()#>|!/]/g;
const escapeMarkdown = (s: string) => s.replace(MARKDOWN_RE, '\\$&');

// ---------- validation ----------

const fail = (status: ContentfulStatusCode, message: string): never => {
  throw new HTTPException(status, { message });
};

type Obj = Record<string, unknown>;

const obj = (v: unknown, what: string): Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : fail(400, `${what} must be an object`);

const num = (v: unknown, min: number, max: number, what: string): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
    ? v
    : fail(400, `${what} must be a number in [${min}, ${max}]`);

const int = (v: unknown, min: number, max: number, what: string): number =>
  Number.isInteger(num(v, min, max, what)) ? (v as number) : fail(400, `${what} must be an integer`);

const str = (v: unknown, maxLen: number, what: string): string =>
  typeof v === 'string' && v.length > 0 && v.length <= maxLen ? v : fail(400, `${what} must be 1-${maxLen} chars`);

const arr = (v: unknown, maxLen: number, what: string): unknown[] =>
  Array.isArray(v) && v.length <= maxLen ? v : fail(400, `${what} must be an array of at most ${maxLen}`);

const point = (v: unknown, bounds: number, what: string): Vec2 => {
  const o = obj(v, what);
  return { x: num(o.x, -bounds, bounds, `${what}.x`), z: num(o.z, -bounds, bounds, `${what}.z`) };
};

const circle = (v: unknown, bounds: number, rMin: number, rMax: number, what: string): Circle => ({
  ...point(v, bounds, what),
  radius: num(obj(v, what).radius, rMin, rMax, `${what}.radius`),
});

function parseParts(v: unknown, bounds: number): Part[] {
  return arr(v, MAX_PARTS, 'parts').map((raw, i) => {
    const o = obj(raw, `parts[${i}]`);
    const kind = o.kind as PartKind;
    if (!Object.hasOwn(PART_COSTS, kind)) fail(400, `parts[${i}].kind is invalid`);
    return {
      id: str(o.id, 40, `parts[${i}].id`),
      kind,
      ...point(o, bounds, `parts[${i}]`),
      rot: int(o.rot, 0, ROT_STEPS - 1, `parts[${i}].rot`),
    };
  });
}

/** Rebuilds a Level from untrusted JSON, copying only known, range-checked fields. */
function parseLevel(v: unknown, dayKey: string): Level {
  const o = obj(v, 'level');
  const biome = o.biome as Level['biome'];
  if (!BIOMES.some((b) => b.id === biome)) fail(400, 'level.biome is invalid');
  const bounds = num(o.bounds, 12, 30, 'level.bounds');
  const planet = obj(o.planet, 'level.planet');
  const launch = obj(o.launch, 'level.launch');
  const level: Level = {
    id: `ugc-${dayKey}`,
    dayKey,
    dayNumber: 0,
    seed: 0,
    biome,
    planet: { radius: num(planet.radius, 1.5, 5, 'level.planet.radius'), mu: num(planet.mu, 50, 600, 'level.planet.mu') },
    launch: {
      ...point(launch, bounds, 'level.launch'),
      rot: int(launch.rot, 0, ROT_STEPS - 1, 'level.launch.rot'),
      speed: num(launch.speed, 1, MAX_SPEED, 'level.launch.speed'),
    },
    station: circle(o.station, bounds, 0.5, 1.5, 'level.station'),
    asteroids: arr(o.asteroids, MAX_ASTEROIDS, 'level.asteroids').map((a, i) => circle(a, bounds, 0.3, 1.5, `level.asteroids[${i}]`)),
    // Client debris is ignored: arbitrary names would pass for real players. Courses start clean,
    // matching the editor's test flights.
    debris: [],
    budget: int(o.budget, 20, 200, 'level.budget'),
    par: 0, // set from the proof build
    bounds,
    maxTime: num(o.maxTime, 5, 30, 'level.maxTime'),
  };
  if (o.bannedParts !== undefined) {
    const raw = arr(o.bannedParts, Object.keys(PART_COSTS).length - 1, 'level.bannedParts');
    const seen = new Set<PartKind>();
    for (let i = 0; i < raw.length; i++) {
      const k = raw[i] as PartKind;
      if (!Object.hasOwn(PART_COSTS, k)) fail(400, `level.bannedParts[${i}] is invalid`);
      seen.add(k);
    }
    if (seen.size >= Object.keys(PART_COSTS).length) fail(400, 'At least one part must be allowed');
    if (seen.size > 0) level.bannedParts = [...seen];
  }
  // Rockets always lift off from the planet surface.
  level.launch = snapLaunch(level);
  return level;
}

const readJson = async (c: HonoContext): Promise<Obj> =>
  obj(await c.req.json<unknown>().catch(() => fail(400, 'Body must be JSON')), 'body');

const requireUser = (): string => context.username ?? fail(401, 'Log in to Reddit to do this');

/** Planet spin at lift-off is locked to 0. Old clients that send another value must reload. */
const requireZeroSpin = (body: Obj): void => {
  if (body.launchSpin !== undefined && body.launchSpin !== 0) fail(409, 'Reload to play the current version.');
};

/** Rejects builds the client editor would never allow (overlaps, banned parts, over budget). */
const requireValidBuild = (level: Level, parts: Part[], prefix = ''): void => {
  const err = validateBuild(level, parts);
  if (err) fail(400, prefix + err);
};

const parseAttempts = (raw: string | null | undefined): AttemptRow[] => {
  try {
    return raw ? (JSON.parse(raw) as AttemptRow[]) : [];
  } catch {
    return [];
  }
};

// ---------- level / scope ----------

const dailyCache = new Map<string, Level>();
function dailyLevel(dayKey: string): Level {
  let level = dailyCache.get(dayKey);
  if (!level) {
    level = generateDailyLevel(dayKey).level; // never expose `reference`
    dailyCache.set(dayKey, level);
  }
  return level;
}

interface UgcRecord {
  level: Level;
  author: string;
  title: string;
  /** ROT_STEPS the level was saved with. Absent on legacy 24-step records. */
  rotSteps?: number;
}

interface Scope {
  key: string;
  level: Level;
  ugc: UgcRecord | null;
}

const ugcKey = (postId: string) => `ugc:post:${postId}`;

async function currentScope(): Promise<Scope> {
  const { postId, postData } = context;
  if (postId) {
    const raw = await redis.get(ugcKey(postId));
    if (raw) {
      const ugc = JSON.parse(raw) as UgcRecord;
      if (ugc.rotSteps === undefined) {
        // Legacy 24-step heading: same angle on today's finer grid.
        ugc.level.launch.rot *= ROT_STEPS / LEGACY_ROT_STEPS;
        ugc.rotSteps = ROT_STEPS;
      }
      return { key: `ugc:${postId}`, level: ugc.level, ugc };
    }
  }
  // Daily posts carry their dayKey so old posts keep their own level; anything else gets today.
  const pinned = postData?.dayKey;
  const dayKey = typeof pinned === 'string' && DAY_RE.test(pinned) ? pinned : dayKeyOf();
  return { key: `daily:${dayKey}`, level: dailyLevel(dayKey), ugc: null };
}

// ---------- redis helpers ----------

const lbKey = (scope: string) => `lb:${scope}`;
const debrisKey = (scope: string) => `debris:${scope}`;
const statsKey = (scope: string) => `stats:${scope}`;
const runKey = (scope: string) => `run:${scope}`;
const attKey = (scope: string, username: string) => `att:${scope}:${username}`;
const userKey = (username: string) => `user:${username}`;

async function appendAttempt(scope: string, username: string, row: AttemptRow): Promise<void> {
  const key = attKey(scope, username);
  const rows = [...parseAttempts(await redis.get(key)), row].slice(-6);
  await redis.set(key, JSON.stringify(rows), { expiration: new Date(Date.now() + ATTEMPT_TTL_MS) });
}

async function topScores(scope: string): Promise<LeaderboardEntry[]> {
  const rows = await redis.zRange(lbKey(scope), 0, LEADERBOARD_SIZE - 1, { by: 'rank', reverse: true });
  return rows.map(({ member, score }) => ({ username: member, score }));
}

/** Stored debris, moved to safe orbit on read so legacy wrecks inside the planet or hazards pop out. */
async function communityDebris(scope: Scope): Promise<CommunityDebris[]> {
  const rows = await redis.zRange(debrisKey(scope.key), 0, DEBRIS_KEEP - 1, { by: 'rank', reverse: true });
  return rows.flatMap(({ member }) => {
    let d: CommunityDebris;
    try {
      d = JSON.parse(member) as CommunityDebris;
    } catch {
      return []; // A corrupt row must never take down /api/init.
    }
    const p = sanitizeDebrisPos(scope.level, d.x, d.z);
    return p ? [{ ...d, ...p }] : [];
  });
}

/** Increments a per-day counter and returns the new value. */
async function bumpDailyCounter(key: string): Promise<number> {
  const dayKey = `${key}:${dayKeyOf()}`;
  const n = await redis.incrBy(dayKey, 1);
  if (n === 1) await redis.expire(dayKey, 2 * DAY_SEC);
  return n;
}

const prevDayKey = (dayKey: string) => dayKeyOf(new Date(Date.parse(dayKey) - DAY_SEC * 1000));

/** A streak is alive only if the last delivery was today or yesterday. */
function liveStreak(user: Record<string, string>): number {
  const today = dayKeyOf();
  return user.lastDay === today || user.lastDay === prevDayKey(today) ? Number(user.streak ?? 0) : 0;
}

// ---------- flair ----------

const FLAIRS: Record<FlairLabel, string> = {
  'Orbital Intern': '#6B7FD7',
  'Ring Engineer': '#2BB3C0',
  'Grand Architect': '#C77DFF',
};

function flairFor(deliveries: number, streak: number): FlairLabel {
  if (deliveries >= 15 || streak >= 7) return 'Grand Architect';
  if (deliveries >= 5 || streak >= 3) return 'Ring Engineer';
  return 'Orbital Intern';
}

// ---------- daily post ----------

async function ensureDailyPost(dayKey: string, force = false): Promise<string> {
  const key = `dailypost:${dayKey}`;
  if (!force) {
    const existing = await redis.get(key);
    if (existing) return existing;
  }
  const level = dailyLevel(dayKey);
  const biome = biomeOf(level.biome);
  const post = await reddit.submitCustomPost({
    title: `${APP_TITLE} - Day #${level.dayNumber}: ${biome.name} (${dayKey})`,
    postData: { dayKey },
    textFallback: { text: `Daily ${APP_TITLE} puzzle for ${dayKey}. Open on new Reddit or the app to play.` },
  });
  await redis.set(key, post.url);
  return post.url;
}

// ---------- routes ----------

const app = new Hono();

app.use(bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'Request body is too large' }, 413) }));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Internal error' }, 500);
});

app.get('/api/init', async (c) => {
  const scope = await currentScope();
  const username = context.username ?? null;
  const lb = lbKey(scope.key);
  const [leaderboard, debris, stats, user, userScore, zRank, zCard, rawAtt] = await Promise.all([
    topScores(scope.key),
    communityDebris(scope),
    redis.hGet(statsKey(scope.key), 'deliveries'),
    username ? redis.hGetAll(userKey(username)) : Promise.resolve<Record<string, string>>({}),
    username ? redis.zScore(lb, username) : Promise.resolve(undefined),
    username ? redis.zRank(lb, username) : Promise.resolve(undefined),
    username ? redis.zCard(lb) : Promise.resolve(0),
    username ? redis.get(attKey(scope.key, username)) : Promise.resolve(undefined),
  ]);
  return c.json<InitResponse>({
    level: scope.level,
    scope: scope.key,
    postId: context.postId ?? null,
    username,
    userStreak: liveStreak(user),
    userAssists: Number(user.assists ?? 0),
    userAttempts: parseAttempts(rawAtt),
    userBest: userScore ?? null,
    userRank: zRank === undefined ? null : zCard - zRank,
    leaderboard,
    debris,
    totalDeliveries: Number(stats ?? 0),
    isUgcPost: scope.ugc !== null,
    ugcAuthor: scope.ugc?.author ?? null,
  });
});

app.post('/api/score', async (c) => {
  const username = requireUser();
  const body = await readJson(c);
  const scope = await currentScope();
  const { level } = scope;

  if (body.dateKey !== level.dayKey) fail(409, 'This puzzle has rolled over. Reload to play the current one.');
  if (body.postId !== context.postId) fail(409, 'postId does not match this post');
  if (body.delivered !== true) fail(400, 'Only delivered runs can be scored');
  requireZeroSpin(body);
  const parts = parseParts(body.parts, level.bounds);
  const cost = partsCost(parts);
  if (body.budgetUsed !== cost) fail(400, 'budgetUsed does not match parts');
  requireValidBuild(level, parts);

  // The server re-flies the build and its score is authoritative. Community debris can change
  // between the client's flight and this request, so accept the best of with/without it.
  // ponytail: two candidate debris sets; send the client's debris snapshot ids if this proves too loose.
  const community = await communityDebris(scope);
  let breakdown: ScoreBreakdown | null = null;
  let bestRun: SimResult | null = null;
  let time = 0;
  for (const debris of [level.debris, [...level.debris, ...community]]) {
    const run = simulate({ ...level, debris }, parts);
    if (run.outcome !== 'delivered') continue;
    const b = scoreRun(level, parts, run);
    if (!breakdown || b.total > breakdown.total) {
      breakdown = b;
      bestRun = run;
      time = run.time;
    }
  }
  if (!breakdown || !bestRun) return fail(422, 'Replay did not deliver. Score rejected.');

  const assistedOwners = Array.from(
    new Set(
      bestRun.events
        .filter((e) => e.type === 'debris' && e.ref)
        .map((e) => community.find((d) => d.id === e.ref)?.user)
        .filter((u): u is string => !!u && u !== username),
    ),
  );

  const lb = lbKey(scope.key);
  const uKey = userKey(username);
  const [, prev, user] = await Promise.all([
    appendAttempt(scope.key, username, buildAttemptRow(level, bestRun)),
    redis.zScore(lb, username),
    redis.hGetAll(uKey),
    ...assistedOwners.map(async (owner) => {
      // Credit each wreck owner at most once per assisting pilot per puzzle (anti-farming guard).
      const key = `assist:${scope.key}:${owner}`;
      if (await redis.hSetNX(key, username, '1')) {
        await Promise.all([redis.hIncrBy(userKey(owner), 'assists', 1), redis.expire(key, ASSIST_TTL_SEC)]);
      }
    }),
  ]);

  const parBreaker = !scope.ugc && level.par > 0 && cost < level.par;
  const best = prev === undefined ? breakdown.total : Math.max(prev, breakdown.total);
  const writes: Promise<unknown>[] = [];
  if (prev === undefined || breakdown.total > prev) {
    const kinds: Partial<Record<PartKind, number>> = {};
    for (const p of parts) kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
    writes.push(
      redis.zAdd(lb, { member: username, score: breakdown.total }),
      redis.hSet(runKey(scope.key), {
        [username]: JSON.stringify({
          score: breakdown.total,
          cost,
          time,
          kinds,
          bonus: breakdown.bonus ?? 0,
          bonusLabel: breakdown.bonusLabel ?? '',
          assistedBy: assistedOwners,
          parBreaker,
        }),
      }),
    );
  }

  // Stats and streak count once per user per puzzle. `user` is updated locally to match the writes.
  if (prev === undefined) {
    user.deliveries = String(Number(user.deliveries ?? 0) + 1);
    writes.push(redis.hIncrBy(statsKey(scope.key), 'deliveries', 1), redis.hIncrBy(uKey, 'deliveries', 1));
    const today = dayKeyOf();
    if (!scope.ugc && level.dayKey === today && user.lastDay !== today) {
      user.streak = String(user.lastDay === prevDayKey(today) ? Number(user.streak ?? 0) + 1 : 1);
      user.lastDay = today;
      writes.push(redis.hSet(uKey, { streak: user.streak, lastDay: today }));
    }
  }
  await Promise.all(writes);

  const streak = liveStreak(user);
  const flair = flairFor(Number(user.deliveries ?? 0), streak);
  if (user.flair !== flair) {
    try {
      // Never overwrite a flair the user or mods set; only empty or our own tier labels.
      const redditor = await reddit.getUserByUsername(username);
      const current = (await redditor?.getUserFlairBySubreddit(context.subredditName))?.flairText ?? '';
      if (!current || Object.hasOwn(FLAIRS, current)) {
        await reddit.setUserFlair({
          subredditName: context.subredditName,
          username,
          text: flair,
          backgroundColor: FLAIRS[flair],
          textColor: 'light',
        });
      }
      // Stored even when a custom flair blocks it, so the next score skips both Reddit calls.
      await redis.hSet(uKey, { flair });
    } catch (err) {
      console.warn('setUserFlair failed (missing flair/mod perms?)', err);
    }
  }

  const [leaderboard, zRank, card] = await Promise.all([topScores(scope.key), redis.zRank(lb, username), redis.zCard(lb)]);
  return c.json<ScoreResponse>({
    breakdown,
    leaderboard,
    rank: zRank === undefined ? 0 : card - zRank,
    best,
    streak,
    flair,
    parBreaker,
  });
});

app.post('/api/debris', async (c) => {
  const username = requireUser();
  const body = await readJson(c);
  const scope = await currentScope();
  const { level } = scope;

  // Legacy clients may omit these; when present they must match this post.
  if (body.scope !== undefined && body.scope !== scope.key) fail(409, 'scope does not match this post');
  if (body.dateKey !== undefined && body.dateKey !== level.dayKey) fail(409, 'This puzzle has rolled over. Reload to play the current one.');
  if (body.postId !== undefined && body.postId !== (context.postId ?? '')) fail(409, 'postId does not match this post');
  requireZeroSpin(body);
  // No parts = the empty build, which the server can still re-fly honestly.
  const parts = body.parts === undefined ? [] : parseParts(body.parts, level.bounds);
  requireValidBuild(level, parts);

  // Re-fly the crash so wrecks land only where a real run ended. Same two debris sets as /api/score;
  // the client flies with community debris unless the player hid it.
  const community = await communityDebris(scope);
  let sim: SimResult | null = null;
  for (const debris of [[...level.debris, ...community], level.debris]) {
    const run = simulate({ ...level, debris }, parts);
    if (run.outcome !== 'delivered') {
      sim = run;
      break;
    }
  }
  if (!sim) return fail(422, 'This build delivers. Wreckage rejected.');
  await appendAttempt(scope.key, username, buildAttemptRow(level, sim));
  // Escaped rockets stop just past the boundary; crashes can end inside the planet or a hazard.
  const p =
    sanitizeDebrisPos(level, sim.end.x, sim.end.z, [...level.debris, ...community]) ??
    fail(422, 'No safe orbit for this debris');

  if ((await bumpDailyCounter(`debriscap:${scope.key}:${username}`)) > DEBRIS_PER_USER_PER_DAY) {
    return fail(429, `Max ${DEBRIS_PER_USER_PER_DAY} debris per day`);
  }

  const createdAt = Date.now();
  let avatarUrl: string | undefined;
  try {
    const url = await reddit.getSnoovatarUrl(username);
    if (url?.startsWith('https://')) avatarUrl = url;
  } catch {
    // No Snoovatar; the client falls back to the livery.
  }
  const { variant, accent } = debrisLivery(username);
  const epitaph = autoCauseOfDeath(level, parts, sim);
  const debris: CommunityDebris = {
    id: `${username}-${createdAt}`,
    x: p.x,
    z: p.z,
    user: username,
    variant,
    accent,
    epitaph,
    ...(avatarUrl ? { avatarUrl } : {}),
    createdAt,
  };
  const key = debrisKey(scope.key);
  await redis.zAdd(key, { member: JSON.stringify(debris), score: createdAt });
  await redis.zRemRangeByRank(key, 0, -(DEBRIS_KEEP + 1));

  try {
    // Literal (not the interface) so it satisfies realtime's JsonValue constraint. Shape = DebrisMessage.
    await realtime.send('debris_channel', {
      scope: scope.key,
      debris: { id: debris.id, x: p.x, z: p.z, user: username, variant, accent, epitaph, ...(avatarUrl ? { avatarUrl } : {}), createdAt },
    });
  } catch (err) {
    console.warn('realtime.send failed', err);
  }
  return c.json({ debris });
});

async function ensureScoreThread(postId: `t3_${string}`, heading: string): Promise<`t1_${string}`> {
  const key = `scorethread:${postId}`;
  const existing = await redis.get(key);
  if (existing && existing.startsWith('t1_')) return existing as `t1_${string}`;
  const parent = await reddit.submitComment({
    id: postId,
    text: `${heading} - **Flight Logs & Scores**\n\nAll spoiler-safe Flight Logs are posted as replies below. Discuss your orbital route and compare budgets!`,
  });
  try {
    await parent.distinguish(true);
  } catch (err) {
    console.warn('distinguish score thread failed', err);
  }
  await redis.set(key, parent.id);
  return parent.id as `t1_${string}`;
}

app.post('/api/comment', async (c) => {
  const username = requireUser();
  const postId = context.postId ?? fail(400, 'No post in context');
  const scope = await currentScope();
  const { level } = scope;

  const raw = await redis.hGet(runKey(scope.key), username);
  if (!raw) return c.json<CommentResponse>({ ok: false, status: 'Deliver the parcel first, then share your card.' }, 400);
  const run = JSON.parse(raw) as {
    score: number;
    cost: number;
    time: number;
    kinds: Partial<Record<PartKind, number>>;
    bonus?: number;
    bonusLabel?: string;
    assistedBy?: string[];
    parBreaker?: boolean;
  };

  // One card per user per puzzle keeps threads clean.
  if (!(await redis.hSetNX(`commented:${scope.key}`, username, '1'))) {
    return c.json<CommentResponse>({ ok: false, status: 'You already posted a card for this puzzle.' }, 409);
  }

  const lb = lbKey(scope.key);
  const [zRank, card, user, rawAtt] = await Promise.all([
    redis.zRank(lb, username),
    redis.zCard(lb),
    redis.hGetAll(userKey(username)),
    redis.get(attKey(scope.key, username)),
  ]);
  const attempts = parseAttempts(rawAtt);
  const partsLine = (Object.keys(PART_LABELS) as PartKind[])
    .filter((k) => run.kinds[k])
    .map((k) => `${PART_LABELS[k]} x${run.kinds[k]}`)
    .join(' · ');
  const heading = scope.ugc
    ? `**${escapeMarkdown(scope.ugc.title)}** by u/${scope.ugc.author}`
    : `**${APP_TITLE} - Day #${level.dayNumber} · ${biomeOf(level.biome).name}**`;
  const medal = run.parBreaker ? ' (PAR BREAKER)' : run.cost <= level.par ? ' (under par)' : '';
  const logRows = attempts.slice(-5).map(formatAttemptRow);
  const text = [
    heading,
    '',
    `**${username}** delivered the parcel!`, // no u/ mention: posting your own card must not ping you
    ...(logRows.length ? ['', '```', ...logRows, '```'] : []),
    '',
    '| Score | Rank | Budget | Flight | Streak |',
    '|:-:|:-:|:-:|:-:|:-:|',
    `| **${run.score}** | #${zRank === undefined ? '?' : card - zRank} of ${card} | $${run.cost}M/$${level.budget}M USD${medal} | ${run.time.toFixed(1)}s | ${liveStreak(user)}d |`,
    '',
    `Parts: ${partsLine || 'none'}`,
    ...(run.bonus ? ['', `Daily Bonus: ${run.bonusLabel} (+${run.bonus})`] : []),
    ...(run.assistedBy?.length ? ['', `Ricochet assist: ${run.assistedBy.slice(0, 2).map((u) => `**${u}**`).join(', ')}`] : []),
    '',
    '^(Placements stay hidden so nobody gets spoiled. Can you beat it?)',
  ].join('\n');

  try {
    const threadId = await ensureScoreThread(postId, heading);
    await reddit.submitComment({ id: threadId, text });
    return c.json<CommentResponse>({ ok: true, status: 'Flight log posted to thread!' });
  } catch (err) {
    console.warn('submitComment failed', err);
    await redis.hDel(`commented:${scope.key}`, [username]);
    return c.json<CommentResponse>({ ok: false, status: 'Reddit did not accept the comment. Try again later.' }, 502);
  }
});

app.post('/api/ugc/publish', async (c) => {
  const username = requireUser();
  const body = await readJson(c);
  const rawTitle = typeof body.title === 'string' ? body.title.replace(CONTROL_CHARS_RE, '').replace(/\s+/g, ' ').trim() : '';
  const title = str(rawTitle, TITLE_MAX, 'title');
  const level = parseLevel(body.level, dayKeyOf());
  const parts = parseParts(body.parts, level.bounds);
  requireValidBuild(level, parts, 'Proof build: ');
  const cost = partsCost(parts);

  // The proof checks below fly dozens of simulations; cap tries before burning that CPU.
  if ((await bumpDailyCounter(`ugctry:${username}`)) > UGC_TRIES_PER_USER_PER_DAY) {
    return fail(429, 'Too many publish attempts today. Try again tomorrow.');
  }
  // Every checked planet spin, so the course cannot be farmed with a 0-part build.
  if (!unassistedSafe(level)) fail(422, 'The rocket delivers with no parts. Make it a puzzle!');
  if (simulate(level, parts).outcome !== 'delivered') fail(422, 'Your proof build does not deliver. Beat your own level first.');
  level.par = cost;

  if ((await bumpDailyCounter(`ugccap:${username}`)) > UGC_PER_USER_PER_DAY) {
    return fail(429, `Max ${UGC_PER_USER_PER_DAY} published levels per day`);
  }

  const post = await reddit.submitCustomPost({
    title: `${title} - a custom orbit by u/${username}`,
    postData: { ugc: true },
    textFallback: { text: `A custom ${APP_TITLE} level by u/${username}. Open on new Reddit or the app to play.` },
  });
  const record: UgcRecord = { level: { ...level, id: `ugc-${post.id}` }, author: username, title, rotSteps: ROT_STEPS };
  await redis.set(ugcKey(post.id), JSON.stringify(record));
  return c.json<UgcPublishResponse>({ postId: post.id, url: post.url });
});

app.post('/internal/scheduler/daily-post', async (c) => {
  await ensureDailyPost(dayKeyOf());
  return c.json({});
});

app.post('/internal/on-app-install', async (c) => {
  await ensureDailyPost(dayKeyOf());
  return c.json({});
});

app.post('/internal/menu/post-create', async (c) => {
  try {
    return c.json({ navigateTo: await ensureDailyPost(dayKeyOf(), true) });
  } catch (err) {
    console.error('menu post-create failed', err);
    return c.json({ showToast: 'Could not create the post. Check the app logs.' });
  }
});

serve({ fetch: app.fetch, createServer, port: getServerPort() });
