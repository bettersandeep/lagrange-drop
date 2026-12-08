// Typed client for the Devvit Web server (src/server/index.ts).
// On localhost (plain `vite` dev server) /api/init fails, and every call switches to a local mock
// backed by the shared level generator, physics, and localStorage. Inside Reddit a failed init throws.

import { generateDailyLevel, unassistedSafe } from '../shared/levelGen';
import { normalizeSpin, partsCost, sanitizeDebrisPos, scoreRun, simulate } from '../shared/physics';
import { dayKeyOf } from '../shared/prng';
import type {
  CommentResponse,
  CommunityDebris,
  DebrisMessage,
  DebrisRequest,
  FlairLabel,
  InitResponse,
  LeaderboardEntry,
  Level,
  ScoreBreakdown,
  ScoreRequest,
  ScoreResponse,
  UgcPublishRequest,
  UgcPublishResponse,
} from '../shared/types';

type DevvitClient = typeof import('@devvit/web/client');

let devvit: DevvitClient | null = null;
// Loaded once up front so gesture-bound calls (requestExpandedMode) stay synchronous.
const devvitReady = import('@devvit/web/client').then(
  (m) => (devvit = m),
  () => null,
);

let local = false;
export const isLocal = () => local;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(
    path,
    body === undefined
      ? undefined
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  );
  const data = (await res.json().catch(() => null)) as (T & { error?: string; status?: string }) | null;
  if (!res.ok || data === null) {
    throw new ApiError(data?.error ?? data?.status ?? `Request failed (${res.status})`, res.status);
  }
  return data;
}

// ---------- public API ----------

const onLocalhost = () => ['localhost', '127.0.0.1'].includes(window.location.hostname);

export async function init(): Promise<InitResponse> {
  await devvitReady;
  try {
    return await call<InitResponse>('/api/init');
  } catch (err) {
    // Inside Reddit a fake "LocalPilot" session would lose every score; surface the failure instead.
    if (!onLocalhost()) throw err;
    console.info('[api] /api/init unavailable, using local mock mode', err);
    local = true;
    return mock.init();
  }
}

export const submitScore = (req: ScoreRequest): Promise<ScoreResponse> =>
  local ? Promise.resolve(mock.score(req)) : call<ScoreResponse>('/api/score', req);

export const postDebris = (req: DebrisRequest): Promise<CommunityDebris> =>
  local ? Promise.resolve(mock.debris(req)) : call<{ debris: CommunityDebris }>('/api/debris', req).then((r) => r.debris);

export async function postComment(): Promise<CommentResponse> {
  if (local) return mock.comment();
  try {
    return await call<CommentResponse>('/api/comment', {});
  } catch (err) {
    return { ok: false, status: err instanceof Error ? err.message : 'Could not post the comment.' };
  }
}

export const publishUgc = (req: UgcPublishRequest): Promise<UgcPublishResponse> =>
  local ? Promise.resolve(mock.publish(req)) : call<UgcPublishResponse>('/api/ugc/publish', req);

// ---------- Devvit Web helpers ----------

/** True when Reddit already shows the post in expanded mode (skip the feed splash). */
export function isExpanded(): boolean {
  if (local || !devvit) return true;
  try {
    return devvit.getWebViewMode() === 'expanded';
  } catch {
    return false;
  }
}

/** Must run inside a trusted click handler. No-op outside Reddit. */
export function tryExpandMode(e: MouseEvent): void {
  if (local || !devvit) return;
  try {
    devvit.requestExpandedMode(e, 'default');
  } catch (err) {
    console.warn('[api] requestExpandedMode failed', err);
  }
}

export function openUrl(url: string): void {
  if (devvit && !local) devvit.navigateTo(url);
  else window.open(url, '_blank', 'noopener');
}

/** Live community debris for this scope. Returns an unsubscribe function. */
export function subscribeDebris(scope: string, onDebris: (d: CommunityDebris) => void): () => void {
  if (local || !devvit) return () => undefined;
  const client = devvit;
  try {
    client.connectRealtime({
      channel: 'debris_channel',
      onMessage: (data) => {
        const msg = data as unknown as DebrisMessage;
        if (msg?.scope === scope && msg.debris) onDebris(msg.debris);
      },
    });
    return () => client.disconnectRealtime('debris_channel');
  } catch (err) {
    console.warn('[api] connectRealtime failed', err);
    return () => undefined;
  }
}

// ---------- local mock ----------

const LOCAL_USER = 'LocalPilot';

const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`oa:${key}`);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(`oa:${key}`, JSON.stringify(value));
    } catch {
      // Private mode or quota: the mock simply forgets.
    }
  },
};

interface MockUser {
  streak: number;
  lastDay: string;
  deliveries: number;
}

const prevDay = (dayKey: string) => dayKeyOf(new Date(Date.parse(dayKey) - 86_400_000));

// Mirrors flairFor() in src/server/index.ts.
const flairFor = (deliveries: number, streak: number): FlairLabel =>
  deliveries >= 15 || streak >= 7 ? 'Grand Architect' : deliveries >= 5 || streak >= 3 ? 'Ring Engineer' : 'Orbital Intern';

const mock = (() => {
  let level: Level | null = null;
  let scope = '';
  const user = (): MockUser => store.get<MockUser>('user', { streak: 0, lastDay: '', deliveries: 0 });
  const liveStreak = (u: MockUser) => {
    const today = dayKeyOf();
    return u.lastDay === today || u.lastDay === prevDay(today) ? u.streak : 0;
  };
  const board = () => store.get<LeaderboardEntry[]>(`lb:${scope}`, []);
  // Mirrors communityDebris() on the server: legacy wrecks pop out to safe orbit on read.
  const community = () =>
    store.get<CommunityDebris[]>(`debris:${scope}`, []).flatMap((d) => {
      const p = level && sanitizeDebrisPos(level, d.x, d.z);
      return p ? [{ ...d, ...p }] : [];
    });

  return {
    init(): InitResponse {
      const dayKey = dayKeyOf();
      level = generateDailyLevel(dayKey).level;
      scope = `local:${dayKey}`;
      return {
        level,
        scope,
        postId: null,
        username: LOCAL_USER,
        userStreak: liveStreak(user()),
        leaderboard: board(),
        debris: community(),
        totalDeliveries: board().length,
        isUgcPost: false,
        ugcAuthor: null,
      };
    },

    score(req: ScoreRequest): ScoreResponse {
      const lvl = level!;
      // Same best-of-two debris sets as the server.
      let breakdown: ScoreBreakdown | null = null;
      const launchSpin = normalizeSpin(req.launchSpin ?? 0);
      for (const debris of [lvl.debris, [...lvl.debris, ...community()]]) {
        const run = simulate({ ...lvl, debris }, req.parts, { launchSpin });
        const b = scoreRun(lvl, req.parts, run);
        if (run.outcome === 'delivered' && (!breakdown || b.total > breakdown.total)) breakdown = b;
      }
      if (!breakdown) throw new ApiError('Replay did not deliver. Score rejected.', 422);

      const rows = board();
      const prev = rows.find((r) => r.username === LOCAL_USER);
      const best = Math.max(prev?.score ?? 0, breakdown.total);
      const next = [...rows.filter((r) => r.username !== LOCAL_USER), { username: LOCAL_USER, score: best }].sort(
        (a, b) => b.score - a.score,
      );
      store.set(`lb:${scope}`, next);

      const u = user();
      if (!prev) {
        u.deliveries++;
        const today = dayKeyOf();
        if (u.lastDay !== today) {
          u.streak = u.lastDay === prevDay(today) ? u.streak + 1 : 1;
          u.lastDay = today;
        }
        store.set('user', u);
      }
      const streak = liveStreak(u);
      return {
        breakdown,
        leaderboard: next,
        rank: next.findIndex((r) => r.username === LOCAL_USER) + 1,
        best,
        streak,
        flair: flairFor(u.deliveries, streak),
      };
    },

    // Mirrors POST /api/debris: re-fly the crash and place the wreck where it really ended.
    debris(req: DebrisRequest): CommunityDebris {
      const lvl = level!;
      const launchSpin = normalizeSpin(req.launchSpin ?? 0);
      const run = [[...lvl.debris, ...community()], lvl.debris]
        .map((debris) => simulate({ ...lvl, debris }, req.parts, { launchSpin }))
        .find((r) => r.outcome !== 'delivered');
      if (!run) throw new ApiError('This build delivers. Wreckage rejected.', 422);
      const p = sanitizeDebrisPos(lvl, run.end.x, run.end.z, [...lvl.debris, ...community()]);
      if (!p) throw new ApiError('No safe orbit for this debris', 422);
      const createdAt = Date.now();
      const d: CommunityDebris = { id: `${LOCAL_USER}-${createdAt}`, x: p.x, z: p.z, user: LOCAL_USER, createdAt };
      store.set(`debris:${scope}`, [...community(), d].slice(-40));
      return d;
    },

    comment(): CommentResponse {
      if (!board().some((r) => r.username === LOCAL_USER)) {
        return { ok: false, status: 'Deliver the parcel first, then share your card.' };
      }
      const key = `commented:${scope}`;
      if (store.get(key, false)) return { ok: false, status: 'You already posted a card for this puzzle.' };
      store.set(key, true);
      return { ok: true, status: 'Blueprint card posted! (local mock)' };
    },

    publish(req: UgcPublishRequest): UgcPublishResponse {
      if (partsCost(req.parts) > req.level.budget) throw new ApiError('Proof build is over budget', 400);
      if (req.parts.some((p) => req.level.bannedParts?.includes(p.kind))) {
        throw new ApiError('Proof build uses a blocked part', 400);
      }
      if (!unassistedSafe(req.level)) {
        throw new ApiError('The rocket delivers with no parts. Make it a puzzle!', 422);
      }
      if (simulate(req.level, req.parts).outcome !== 'delivered') {
        throw new ApiError('Your proof build does not deliver. Beat your own level first.', 422);
      }
      return { postId: 'local-ugc', url: '' };
    },
  };
})();
