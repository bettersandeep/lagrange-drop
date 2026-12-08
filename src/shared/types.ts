export interface Vec2 {
  x: number;
  z: number;
}

export interface Circle extends Vec2 {
  radius: number;
}

export type PartKind = 'ring' | 'buoy' | 'sail' | 'repulsor' | 'nebula';

export const PART_COSTS: Record<PartKind, number> = {
  ring: 35,
  buoy: 30,
  sail: 20,
  repulsor: 35,
  nebula: 15,
};

/** `rot` is an integer step of 15 degrees (0..23) on the XZ plane; see `dir()` in physics.ts. */
export interface Part extends Vec2 {
  id: string;
  kind: PartKind;
  rot: number;
}

/** 0 = snapped solar wing, 1 = cracked capsule hull, 2 = twisted dish antenna, 3 = spent booster stage. */
export type DebrisVariant = 0 | 1 | 2 | 3;

export interface Debris extends Vec2 {
  id: string;
  user: string;
  variant?: DebrisVariant;
  /** Hex livery color, e.g. `#ff6b35`. */
  accent?: string;
  /** Reddit Snoovatar URL of the user, when available. */
  avatarUrl?: string;
  /** Seeded probe wreck from the level generator, not a real player's crash. */
  isStarter?: boolean;
  /** Auto-written cause of death or moderated preset epitaph. */
  epitaph?: string;
}

export interface AttemptRow {
  squares: number;
  outcome: Outcome;
  bounced: boolean;
  km: number;
  time: number;
}

export type BiomeId = 'meadow' | 'glacier' | 'coral' | 'ember' | 'candy';

export type Difficulty = 'Cadet' | 'Director' | 'Anomaly' | 'Deep Space';

export interface LevelTheme {
  id: string;
  label: string;
  note: string;
  difficulty: Difficulty;
}

export interface DailyBonus {
  id: string;
  label: string;
  points: number;
  maxParts?: number;
  maxTime?: number;
  maxCost?: number;
}

export type AnomalyKind = 'solar-wind' | 'eclipse' | 'gravity-inversion';

export interface LevelAnomaly {
  kind: AnomalyKind;
  label: string;
  note: string;
  /** Solar wind vector (u/s^2) or inversion ring [rMin, rMax]. */
  x?: number;
  z?: number;
}

export interface Level {
  id: string;
  dayKey: string;
  dayNumber: number;
  seed: number;
  biome: BiomeId;
  /** The planet sits at the origin. `mu` = G * M. */
  planet: { radius: number; mu: number };
  /** Launch pad on the planet surface; see `snapLaunch` in physics.ts. */
  launch: Vec2 & { rot: number; speed: number };
  station: Circle;
  /** Solid colliders that also pull with gravity scaled by size; see `asteroidMu` in physics.ts. */
  asteroids: Circle[];
  debris: Debris[];
  budget: number;
  par: number;
  /** Escape radius around the origin. */
  bounds: number;
  maxTime: number;
  /** Daily mission identity. Absent on UGC and older levels. */
  theme?: LevelTheme;
  /** Optional secondary daily commendation (+100 pts) for leaderboard depth. */
  bonus?: DailyBonus;
  /** Optional daily physics anomaly (solar wind, eclipse shadow, or inversion ring). */
  anomaly?: LevelAnomaly;
  /** Parts that cannot be placed on this level. Absent = all parts allowed. */
  bannedParts?: PartKind[];
}

export type Outcome = 'delivered' | 'crashed' | 'escaped' | 'timeout';

export type SimEventType = 'ring' | 'sail' | 'nebula' | 'debris' | 'delivered' | 'crashed' | 'escaped';

export interface SimEvent extends Vec2 {
  step: number;
  type: SimEventType;
  /** Part id or debris id for interactions. */
  ref?: string;
}

export interface SimResult {
  outcome: Outcome;
  steps: number;
  time: number;
  /** Flat [x0, z0, x1, z1, ...] samples. */
  path: number[];
  events: SimEvent[];
  bounces: number;
  end: Vec2;
}

// ---- HTTP API (src/server/index.ts) ----

export interface CommunityDebris extends Debris {
  createdAt: number;
}

export interface LeaderboardEntry {
  username: string;
  score: number;
}

export type FlairLabel = 'Orbital Intern' | 'Ring Engineer' | 'Grand Architect';

export interface InitResponse {
  level: Level;
  /** Redis scope key: `daily:{dayKey}` or `ugc:{postId}`. Also tags realtime debris messages. */
  scope: string;
  postId: string | null;
  username: string | null;
  userStreak: number;
  /** How many Redditors have bounced off this player's wrecks to dock. */
  userAssists?: number;
  /** Server-saved attempt history for this puzzle so Flight Log survives reloads. */
  userAttempts?: AttemptRow[];
  /** Player's best score and 1-based rank on this puzzle, if already delivered. */
  userBest?: number | null;
  userRank?: number | null;
  leaderboard: LeaderboardEntry[];
  debris: CommunityDebris[];
  totalDeliveries: number;
  isUgcPost: boolean;
  ugcAuthor: string | null;
}

export interface ScoreRequest {
  dateKey: string;
  postId: string;
  parts: Part[];
  score: number;
  budgetUsed: number;
  timeSec: number;
  delivered: boolean;
  /** Planet rotation at lift-off in [0, 2*PI), quantized by `normalizeSpin`. Default 0. */
  launchSpin?: number;
}

export interface ScoreResponse {
  breakdown: ScoreBreakdown;
  leaderboard: LeaderboardEntry[];
  rank: number;
  best: number;
  streak: number;
  flair: FlairLabel;
  /** True when the player beat the day's Par cost (strictly cheaper than par). */
  parBreaker?: boolean;
}

/** A crashed run. The server re-flies it and places the wreck where it really ended. */
export interface DebrisRequest {
  scope: string;
  dateKey: string;
  postId: string;
  parts: Part[];
  /** Same meaning as `ScoreRequest.launchSpin`. Default 0. */
  launchSpin?: number;
  /** Optional moderated preset epitaph. */
  epitaph?: string;
}

export interface DebrisMessage {
  scope: string;
  debris: CommunityDebris;
}

export interface CommentResponse {
  ok: boolean;
  status: string;
}

export interface UgcPublishRequest {
  title: string;
  level: Level;
  parts: Part[];
}

export interface UgcPublishResponse {
  postId: string;
  url: string;
}

export interface ScoreBreakdown {
  base: number;
  budgetSaved: number;
  speed: number;
  style: number;
  bonus?: number;
  bonusLabel?: string;
  total: number;
  underPar: boolean;
}
