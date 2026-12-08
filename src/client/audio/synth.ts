import type { BiomeId } from '../../shared/types';

// Zero-asset procedural sound effects on the Web Audio API.
// The AudioContext is created lazily and resumed on the first user gesture (autoplay policy).

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let muted = false;

const MASTER_GAIN = 0.5;

function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_GAIN;
    // Gentle compression keeps stacked sounds from clipping.
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  return { ctx, out: master! };
}

/**
 * Call once at startup: unlocks audio on the first pointer or key gesture. Music does not start
 * here (a tap on the feed splash must stay silent); the app calls `startMusic` on entering the game.
 */
export function unlockAudio(): void {
  const unlock = () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
    const a = audio();
    if (!a) return;
    // Music started before this gesture was scheduled on a suspended (frozen) clock, so it stays
    // silent. Once the browser really unlocks the context, re-sync the scheduler and fade it in.
    a.ctx
      .resume()
      .then(() => {
        if (!musicOn || !timer || !music || !ctx) return;
        const now = ctx.currentTime;
        nextTime = now + 0.05;
        const g = music.gain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(MUSIC_GAIN, now + 0.8);
      })
      .catch(() => undefined);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

export const isMuted = () => muted;

export function setMuted(m: boolean): void {
  muted = m;
  if (ctx && master) master.gain.setTargetAtTime(m ? 0 : MASTER_GAIN, ctx.currentTime, 0.02);
}

export const toggleMute = () => {
  setMuted(!muted);
  return muted;
};

interface ToneOpts {
  type?: OscillatorType;
  freq: number;
  freqEnd?: number;
  /** Seconds from now. */
  at?: number;
  dur: number;
  gain?: number;
  attack?: number;
  detune?: number;
  /** Destination node. Defaults to the SFX master. */
  dest?: AudioNode;
}

function tone({ type = 'sine', freq, freqEnd, at = 0, dur, gain = 0.3, attack = 0.005, detune = 0, dest }: ToneOpts): void {
  const a = audio();
  if (!a || muted) return;
  const t0 = a.ctx.currentTime + at;
  const osc = a.ctx.createOscillator();
  const env = a.ctx.createGain();
  osc.type = type;
  osc.detune.value = detune;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 1), t0 + dur);
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(env).connect(dest ?? a.out);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

interface NoiseOpts {
  at?: number;
  dur: number;
  gain?: number;
  filter?: BiquadFilterType;
  freq: number;
  freqEnd?: number;
  q?: number;
  attack?: number;
  dest?: AudioNode;
}

function noise({ at = 0, dur, gain = 0.3, filter = 'lowpass', freq, freqEnd, q = 1, attack = 0.005, dest }: NoiseOpts): void {
  const a = audio();
  if (!a || muted) return;
  if (!noiseBuf) {
    noiseBuf = a.ctx.createBuffer(1, a.ctx.sampleRate, a.ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t0 = a.ctx.currentTime + at;
  const src = a.ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = a.ctx.createBiquadFilter();
  f.type = filter;
  f.Q.value = q;
  f.frequency.setValueAtTime(freq, t0);
  if (freqEnd !== undefined) f.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
  const env = a.ctx.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(env).connect(dest ?? a.out);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
}

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** C-major pentatonic scale harmonized with the Rhodes Fmaj7-Em7-Dm9-Cmaj7 progression. */
const ORBIT_SCALE = [72, 74, 76, 79, 81, 84, 86, 88, 91];
let orbitStep = 0;

/** Reset the melodic combo counter at each liftoff. */
export function resetOrbitMelody(): void {
  orbitStep = 0;
}

/** Plays the next ascending pentatonic bell note for Musical Orbits (transposed to active planet key). */
function nextOrbitNote(gain = 0.14): void {
  const tr = BIOME_MUSIC[activeBiome].transpose;
  const n = ORBIT_SCALE[Math.min(orbitStep++, ORBIT_SCALE.length - 1)]! + tr;
  tone({ type: 'triangle', freq: midi(n), dur: 0.34, gain });
  tone({ type: 'sine', freq: midi(n + 12), dur: 0.22, gain: gain * 0.35, at: 0.01 });
}

/** Crisp pneumatic clack + cold-gas puff for twin SRB booster separation. */
export function playStageSep(): void {
  tone({ type: 'triangle', freq: 340, freqEnd: 110, dur: 0.09, gain: 0.18 });
  noise({ dur: 0.22, gain: 0.14, filter: 'highpass', freq: 1800, freqEnd: 4200, attack: 0.01 });
}

/** Cinematic Doppler whoosh for an asteroid near-miss. */
export function playNearMiss(): void {
  noise({ dur: 0.36, gain: 0.18, filter: 'bandpass', freq: 420, freqEnd: 1800, q: 2.2, attack: 0.04 });
  tone({ type: 'sine', freq: 280, freqEnd: 140, dur: 0.32, gain: 0.09, at: 0.05 });
}

/** Soft snap-click. */
export function playPlace(): void {
  tone({ type: 'triangle', freq: 520, freqEnd: 880, dur: 0.09, gain: 0.25 });
  noise({ dur: 0.03, gain: 0.12, filter: 'highpass', freq: 3000 });
}

/** Short mechanical tick. */
export function playRotate(): void {
  tone({ type: 'square', freq: 1400, freqEnd: 1100, dur: 0.035, gain: 0.07 });
}

/** Downward bloop. */
export function playDelete(): void {
  tone({ type: 'sine', freq: 520, freqEnd: 140, dur: 0.18, gain: 0.28 });
}

/** Thruster rumble with a rising whoosh. */
export function playLaunch(): void {
  noise({ dur: 0.9, gain: 0.35, freq: 180, freqEnd: 1600, attack: 0.06 });
  tone({ type: 'sawtooth', freq: 70, freqEnd: 160, dur: 0.7, gain: 0.08, attack: 0.05 });
  tone({ type: 'sine', freq: 90, freqEnd: 45, dur: 0.5, gain: 0.3 });
}

/** Bright rising arpeggio + next Musical Orbit note. */
export function playBoost(): void {
  nextOrbitNote(0.16);
  [72, 76, 79, 84].forEach((n, i) => tone({ type: 'triangle', freq: midi(n), at: i * 0.045, dur: 0.14, gain: 0.12 }));
  noise({ dur: 0.25, gain: 0.08, filter: 'bandpass', freq: 2000, freqEnd: 6000, q: 2 });
}

/** Warm wobbling hum. */
export function playBuoy(): void {
  tone({ type: 'sine', freq: 196, freqEnd: 220, dur: 0.6, gain: 0.22, attack: 0.08 });
  tone({ type: 'sine', freq: 294, freqEnd: 330, dur: 0.6, gain: 0.1, attack: 0.08, detune: 8 });
}

/** Metallic ping with harmonized Musical Orbit bell. */
export function playSail(): void {
  nextOrbitNote(0.18);
  tone({ type: 'sine', freq: 1568, dur: 0.45, gain: 0.14 });
  tone({ type: 'sine', freq: 1568 * 2.76, dur: 0.22, gain: 0.05 });
  tone({ type: 'triangle', freq: 1568 * 1.5, dur: 0.3, gain: 0.04 });
}

/** Descending sci-fi push. */
export function playRepulsor(): void {
  tone({ type: 'sawtooth', freq: 440, freqEnd: 110, dur: 0.3, gain: 0.1 });
  tone({ type: 'sine', freq: 660, freqEnd: 220, dur: 0.3, gain: 0.12 });
}

/** Airy filtered-noise swell with a warm Fmaj9 shimmer: aerobraking through a nebula. */
export function playNebula(): void {
  noise({ dur: 0.9, gain: 0.14, filter: 'bandpass', freq: 600, freqEnd: 2400, q: 0.8, attack: 0.18 });
  noise({ dur: 0.7, gain: 0.04, filter: 'highpass', freq: 6000, attack: 0.25 });
  [65, 69, 72, 76, 79].forEach((n, i) =>
    tone({ type: 'sine', freq: midi(n), at: i * 0.05, dur: 0.9, gain: 0.05, attack: 0.15, detune: (i % 2 ? 1 : -1) * 7 }),
  );
}

/** Springy boing + Musical Orbit chime. */
export function playDebrisBounce(): void {
  nextOrbitNote(0.18);
  tone({ type: 'triangle', freq: 300, freqEnd: 700, dur: 0.14, gain: 0.2 });
  tone({ type: 'sine', freq: 2400, dur: 0.12, gain: 0.07, at: 0.01 });
}

/** Soft thud and crumble. */
export function playCrash(): void {
  tone({ type: 'sine', freq: 140, freqEnd: 40, dur: 0.45, gain: 0.45 });
  noise({ dur: 0.6, gain: 0.35, freq: 1400, freqEnd: 120 });
  noise({ at: 0.08, dur: 0.3, gain: 0.08, filter: 'bandpass', freq: 3000, q: 3 });
}

/** I - IV - V - I chord fanfare with a sparkle on top. */
export function playVictory(): void {
  duckMusic();
  const chords = [
    [60, 64, 67],
    [65, 69, 72],
    [67, 71, 74],
    [72, 76, 79, 84],
  ];
  chords.forEach((chord, i) => {
    const at = i * 0.17;
    const last = i === chords.length - 1;
    chord.forEach((n, j) =>
      tone({ type: 'triangle', freq: midi(n), at: at + j * 0.015, dur: last ? 1.1 : 0.22, gain: 0.12 }),
    );
    tone({ type: 'sine', freq: midi(chord[0]! - 12), at, dur: last ? 1.1 : 0.2, gain: 0.15 });
  });
  [96, 100, 103, 108].forEach((n, i) => tone({ type: 'sine', freq: midi(n), at: 0.55 + i * 0.06, dur: 0.3, gain: 0.04 }));
}

// ---------- Space-lofi music ----------
// Lookahead scheduler: a coarse setInterval queues 16th-note steps against ctx.currentTime,
// so timing comes from the audio clock and never drifts with JS timer jitter.

const MUSIC_KEY = 'oa_music_v1';
const MUSIC_GAIN = 0.55;
const LOOKAHEAD = 0.15;

interface BiomeSoundscape {
  bpm: number;
  transpose: number;
  chimeChance: number;
  cutoff: number;
  /** [bass root, voicing A, voicing B] per bar (4-bar loop). */
  prog: [number, number[], number[]][];
}

const BIOME_MUSIC: Record<BiomeId, BiomeSoundscape> = {
  // Earth: warm 76 BPM C-major Rhodes space-lofi
  meadow: {
    bpm: 76,
    transpose: 0,
    chimeChance: 0.05,
    cutoff: 2000,
    prog: [
      [41, [53, 57, 60, 64], [57, 60, 64, 67]],
      [40, [52, 55, 59, 62], [55, 59, 62, 66]],
      [38, [50, 53, 57, 60, 64], [53, 57, 60, 64, 67]],
      [36, [48, 52, 55, 59], [52, 55, 59, 62]],
    ],
  },
  // Europa: slower 68 BPM icy A-minor ambient pad
  glacier: {
    bpm: 68,
    transpose: -3,
    chimeChance: 0,
    cutoff: 2200,
    prog: [
      [45, [57, 60, 64, 67, 71], [60, 64, 67, 71]],
      [41, [53, 57, 60, 64], [57, 60, 64, 69]],
      [43, [55, 59, 62, 64], [59, 62, 64, 67]],
      [40, [52, 55, 59, 62], [55, 59, 62, 64]],
    ],
  },
  // Kepler-22b: breezy 82 BPM G-major ocean-bossa groove
  coral: {
    bpm: 82,
    transpose: 7,
    chimeChance: 0.07,
    cutoff: 2300,
    prog: [
      [48, [60, 64, 67, 71], [64, 67, 71, 74]],
      [47, [59, 62, 66, 69], [62, 66, 69, 71]],
      [45, [57, 60, 64, 67, 71], [60, 64, 67, 71]],
      [43, [55, 59, 62, 66], [59, 62, 66, 69]],
    ],
  },
  // Io: driving 88 BPM D-minor volcanic synth pulse
  ember: {
    bpm: 88,
    transpose: 2,
    chimeChance: 0.04,
    cutoff: 1700,
    prog: [
      [38, [50, 53, 57, 60, 64], [53, 57, 60, 64]],
      [34, [46, 50, 53, 57], [50, 53, 57, 60]],
      [43, [55, 58, 62, 65], [58, 62, 65, 67]],
      [45, [57, 62, 64, 67], [57, 61, 64, 67]],
    ],
  },
  // Enceladus: dreamy 72 BPM Eb-major cryo-plume lullaby
  candy: {
    bpm: 72,
    transpose: 3,
    chimeChance: 0,
    cutoff: 2100,
    prog: [
      [44, [56, 60, 63, 67], [60, 63, 67, 70]],
      [43, [55, 58, 62, 65], [58, 62, 65, 67]],
      [41, [53, 56, 60, 63, 67], [56, 60, 63, 67]],
      [39, [51, 55, 58, 62], [55, 58, 62, 65]],
    ],
  },
};
const PENTATONIC = [84, 86, 88, 91, 93, 96];
let activeBiome: BiomeId = 'meadow';

/** Switches the procedural soundtrack's key, tempo & timbre with a clean crossfade so keys never clash. */
export function setMusicBiome(biome: BiomeId): void {
  if (biome === activeBiome) return;
  activeBiome = biome;
  if (ctx && music && timer) {
    const now = ctx.currentTime;
    const g = music.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0.0001, now + 0.16);
    g.linearRampToValueAtTime(MUSIC_GAIN, now + 0.65);
    step = 0;
    nextTime = now + 0.2;
  }
}

let musicOn = (() => {
  try {
    return localStorage.getItem(MUSIC_KEY) !== '0';
  } catch {
    return true;
  }
})();
let music: { ctx: AudioContext; bus: GainNode; send: GainNode; gain: GainNode } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let nextTime = 0;
let step = 0;

/** bus/send -> warm lowpass -> musicGain -> master. send also feeds a filtered ping-pong delay. */
function musicBus() {
  const a = audio();
  if (!a) return null;
  if (music) return music;
  const c = a.ctx;
  const bus = c.createGain();
  const send = c.createGain();
  send.gain.value = 0.4;
  const warm = c.createBiquadFilter();
  warm.type = 'lowpass';
  warm.frequency.value = 2200;
  warm.Q.value = 0.5;
  const gain = c.createGain();
  gain.gain.value = 0;
  bus.connect(warm).connect(gain).connect(a.out);

  // Ping-pong: L echoes at 0.37s, R at 0.74s, then the loop feeds back through a lowpass.
  const dl = c.createDelay(1);
  const dr = c.createDelay(1);
  dl.delayTime.value = dr.delayTime.value = 0.37;
  const fbFilter = c.createBiquadFilter();
  fbFilter.type = 'lowpass';
  fbFilter.frequency.value = 1600;
  const fb = c.createGain();
  fb.gain.value = 0.3;
  const merge = c.createChannelMerger(2);
  send.connect(dl).connect(dr).connect(fbFilter).connect(fb).connect(dl);
  dl.connect(merge, 0, 0);
  dr.connect(merge, 0, 1);
  merge.connect(warm);

  music = { ctx: c, bus, send, gain };
  return music;
}

/** Electric-piano chord: detuned sine + triangle pairs through a closing lowpass, with a slow wobble. */
function rhodes(c: AudioContext, notes: number[], t0: number, dur: number, bus: AudioNode, send: AudioNode, cutoff = 2000): void {
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(cutoff, t0);
  f.frequency.exponentialRampToValueAtTime(600, t0 + dur);
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(0.05, t0 + 0.03);
  env.gain.exponentialRampToValueAtTime(0.02, t0 + dur * 0.5);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  f.connect(env);
  env.connect(bus);
  env.connect(send);

  const lfo = c.createOscillator();
  const depth = c.createGain();
  lfo.frequency.value = 4.2;
  depth.gain.value = 6; // cents
  lfo.connect(depth);
  const end = t0 + dur + 0.05;
  lfo.start(t0);
  lfo.stop(end);

  notes.forEach((n, i) => {
    const at = t0 + i * 0.02; // soft strum
    for (const [type, cents, g] of [['sine', -4, 1], ['triangle', 4, 0.35]] as const) {
      const o = c.createOscillator();
      const vg = c.createGain();
      o.type = type;
      o.frequency.value = midi(n);
      o.detune.value = cents;
      depth.connect(o.detune);
      vg.gain.value = g;
      o.connect(vg).connect(f);
      o.start(at);
      o.stop(end);
    }
  });
}

function scheduleStep(c: AudioContext, t: number, s: number, bus: AudioNode, send: AudioNode): void {
  if (muted) return;
  const bm = BIOME_MUSIC[activeBiome];
  const stepSec = 60 / bm.bpm / 4;
  const swingSec = stepSec * 0.3;
  const beat = s % 16;
  const bar = Math.floor(s / 16);
  const [root, a, b] = bm.prog[bar % 4]!;
  const variant = Math.floor(bar / 8) % 2; // new voicing every 2 loops
  const at = t - c.currentTime;
  const swung = beat % 4 === 2 ? at + swingSec : at;

  if (beat === 0) rhodes(c, variant ? b : a, t, stepSec * 16 * 1.05, bus, send, bm.cutoff);
  if (beat === 0 || beat === 10) tone({ freq: midi(root), at, dur: stepSec * 6, gain: 0.16, attack: 0.04, dest: bus });

  // Muffled kick, brushed snare, quiet ticks.
  if (beat === 0 || beat === 7 || beat === 10) tone({ freq: 110, freqEnd: 45, at, dur: 0.32, gain: beat === 7 ? 0.1 : 0.18, dest: bus });
  if (beat === 4 || beat === 12) noise({ at, dur: 0.22, gain: 0.045, filter: 'bandpass', freq: 1700, freqEnd: 900, q: 0.7, attack: 0.01, dest: bus });
  if (beat % 2 === 0) noise({ at: swung, dur: 0.05, gain: beat % 4 === 0 ? 0.012 : 0.008, filter: 'highpass', freq: 5000, dest: bus });

  // Sparse starlight chimes into the delay (transposed to the active planet's key).
  if (beat % 2 === 0 && Math.random() < bm.chimeChance) {
    const n = PENTATONIC[Math.floor(Math.random() * PENTATONIC.length)]! + bm.transpose;
    tone({ freq: midi(n), at: swung, dur: 1.6, gain: 0.025, dest: send });
    tone({ freq: midi(n), at: swung, dur: 1.2, gain: 0.02, dest: bus });
    tone({ freq: midi(n) * 2.76, at: swung, dur: 0.4, gain: 0.006, dest: send });
  }
}

function tick(): void {
  const m = musicBus();
  if (!m) return;
  const now = m.ctx.currentTime;
  const stepSec = 60 / BIOME_MUSIC[activeBiome].bpm / 4;
  // Throttled background tab: skip missed steps instead of firing them in a burst.
  if (nextTime < now) nextTime = now + 0.05;
  while (nextTime < now + LOOKAHEAD) {
    scheduleStep(m.ctx, nextTime, step++, m.bus, m.send);
    nextTime += stepSec;
  }
}

export function startMusic(): void {
  if (!musicOn || timer) return;
  const m = musicBus();
  if (!m) return;
  const now = m.ctx.currentTime;
  m.gain.gain.cancelScheduledValues(now);
  m.gain.gain.setValueAtTime(m.gain.gain.value, now);
  m.gain.gain.linearRampToValueAtTime(MUSIC_GAIN, now + 2.5);
  nextTime = now + 0.1;
  step = 0;
  tick();
  timer = setInterval(tick, 25);
}

export function stopMusic(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (ctx && music) {
    const g = music.gain.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setTargetAtTime(0, ctx.currentTime, 0.3);
  }
}

export const isMusicEnabled = () => musicOn;

export function setMusicEnabled(enabled: boolean): void {
  musicOn = enabled;
  try {
    localStorage.setItem(MUSIC_KEY, enabled ? '1' : '0');
  } catch {
    // Sandboxed storage: the choice lasts for this session only.
  }
  if (enabled) startMusic();
  else stopMusic();
}

/** Dip the music under the victory fanfare, then swell back. */
function duckMusic(): void {
  if (!ctx || !music || !timer) return;
  const g = music.gain.gain;
  const now = ctx.currentTime;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(MUSIC_GAIN * 0.25, now + 0.15);
  g.setValueAtTime(MUSIC_GAIN * 0.25, now + 1.4);
  g.linearRampToValueAtTime(MUSIC_GAIN, now + 3.5);
}

// Clean up any active scheduler interval during Vite HMR in local dev so loops never double up.
(import.meta as { hot?: { dispose: (cb: () => void) => void } }).hot?.dispose(() => stopMusic());
