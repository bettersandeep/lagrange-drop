import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { autoCauseOfDeath, buildAttemptRow } from '../shared/flightLog';
import { partsCost, scoreRun } from '../shared/physics';
import type {
  AttemptRow,
  CommunityDebris,
  InitResponse,
  Level,
  Part,
  PartKind,
  ScoreBreakdown,
  ScoreResponse,
  SimResult,
} from '../shared/types';
import * as api from './api';
import { isMusicEnabled, isMuted, playNebula, setMusicBiome, setMusicEnabled, startMusic, toggleMute, unlockAudio } from './audio/synth';
import { FeedSplash } from './components/FeedSplash';
import { GameHUD, PART_INFO, type Phase } from './components/GameHUD';
import { TUTORIAL_KEY, TutorialModal } from './components/TutorialModal';
import { UgcEditor } from './components/UgcEditor';
import { LeaderboardTable, WinModal } from './components/WinModal';
import { OrbitalScene, type DebrisHover } from './scene/OrbitalScene';

interface Win {
  cost: number;
  time: number;
  breakdown: ScoreBreakdown;
  bounces: number;
  bouncedWrecks: string[];
  attempts: AttemptRow[];
  kinds: Partial<Record<PartKind, number>>;
  response: ScoreResponse | null;
  error: string | null;
}

interface Ugc {
  level: Level;
  /** Parts of the last delivered test flight. Any edit clears it. */
  proof: Part[] | null;
  /** Daily build to restore on exit. */
  saved: Part[];
}

interface Handlers {
  partsChange: (parts: Part[]) => void;
  simEnd: (r: SimResult) => void;
  levelEdit: (level: Level) => void;
  key: (e: KeyboardEvent) => void;
}

const KINDS = Object.keys(PART_INFO) as PartKind[];

const MAX_CLIENT_DEBRIS = 40;
const addUnique = (list: CommunityDebris[], d: CommunityDebris) =>
  list.some((x) => x.id === d.id)
    ? list
    : [...list, d].sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_CLIENT_DEBRIS);

export function App() {
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OrbitalScene | null>(null);
  const handlers = useRef<Handlers | null>(null);

  const retryInit = useRef<() => void>(() => undefined);

  const [init, setInit] = useState<InitResponse | null>(null);
  const [initError, setInitError] = useState(false);
  const [splash, setSplash] = useState(true);
  const [phase, setPhase] = useState<Phase>('build');
  const [parts, setParts] = useState<Part[]>([]);
  const partCountRef = useRef(0);
  const undoStack = useRef<Part[][]>([]);
  const redoStack = useRef<Part[][]>([]);
  const lastPartsRef = useRef<Part[]>([]);
  const [selected, setSelected] = useState<Part | null>(null);
  const [tool, setTool] = useState<PartKind | null>(null);
  const [community, setCommunity] = useState<CommunityDebris[]>([]);
  const [showDebris, setShowDebris] = useState(true);
  const [muted, setMutedState] = useState(isMuted);
  const [music, setMusic] = useState(isMusicEnabled);
  const [hover, setHover] = useState<DebrisHover | null>(null);
  const [placedOnce, setPlacedOnce] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [win, setWin] = useState<Win | null>(null);
  const [board, setBoard] = useState(false);
  const [ugc, setUgc] = useState<Ugc | null>(null);
  const [tutorial, setTutorial] = useState(false);
  const [tutorialShots, setTutorialShots] = useState<[string, string, string] | undefined>(undefined);
  const [pan, setPan] = useState(0);
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const telemetryRef = useRef<HTMLSpanElement>(null);
  const toastTimer = useRef<number | null>(null);

  // The scene lives outside React: created once, never re-rendered. Its callbacks go through
  // `handlers`, which always points at the latest render's closures.
  useEffect(() => {
    unlockAudio();
    const scene = new OrbitalScene(host.current!, {
      onPartsChange: (p) => handlers.current?.partsChange(p),
      onSelectPart: setSelected,
      onHoverDebris: setHover,
      onRocketEvent: (e) => {
        if (e.type === 'nebula') playNebula();
      },
      onSimEnd: (r) => handlers.current?.simEnd(r),
      onLevelEdit: (l) => handlers.current?.levelEdit(l),
      onTelemetry: (t) => {
        const el = telemetryRef.current;
        if (!el) return;
        if (!t) {
          el.textContent = '';
          el.style.display = 'none';
        } else {
          el.textContent = `T+${t.time.toFixed(1)}s · ${t.speed.toFixed(1)} km/s`;
          el.style.display = 'inline-flex';
        }
      },
      onBlockedPlace: (reason) => {
        setStatus(reason);
        if (toastTimer.current) window.clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setStatus((s) => (s === reason ? null : s)), 2000);
      },
      onFlightCallout: (text) => {
        setStatus(text);
        if (toastTimer.current) window.clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setStatus((s) => (s === text ? null : s)), 1600);
      },
    });
    sceneRef.current = scene;
    scene.setSplashMode(true);

    let alive = true;
    let unsubscribe: () => void = () => {};
    const load = () => {
      setInitError(false);
      api.init().then(
        (data) => {
          if (!alive) return;
          scene.loadLevel(data.level);
          setInit(data);
          setCommunity(data.debris);
          if (data.userAttempts?.length) setAttempts(data.userAttempts);
          setSplash(!api.isExpanded());
          unsubscribe = api.subscribeDebris(data.scope, (d) => setCommunity((c) => addUnique(c, d)));
        },
        (err: unknown) => {
          console.warn('[app] init failed', err);
          if (alive) setInitError(true);
        },
      );
    };
    retryInit.current = load;
    load();

    const onKey = (e: KeyboardEvent) => handlers.current?.key(e);
    window.addEventListener('keydown', onKey);
    return () => {
      alive = false;
      unsubscribe();
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      window.removeEventListener('keydown', onKey);
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => sceneRef.current?.setSplashMode(splash), [splash]);

  // Music waits until the player enters the game; taps on the inline feed splash stay silent.
  useEffect(() => {
    if (init && !splash) startMusic();
  }, [init, splash]);

  // Switch the procedural soundtrack's key, tempo & timbre whenever the active planet biome changes.
  const activeBiome = ugc?.level.biome ?? init?.level.biome;
  useEffect(() => {
    if (activeBiome) setMusicBiome(activeBiome);
  }, [activeBiome]);

  const closeTutorial = () => {
    setTutorial(false);
    try {
      localStorage.setItem(TUTORIAL_KEY, '1');
    } catch {
      // See seenTutorial.
    }
  };

  // Starter debris belongs to the level and always flies; the toggle only hides community debris.
  // This keeps the client flight identical to one of the server's two replay candidates.
  const inUgc = ugc !== null;
  useEffect(() => {
    if (!init || inUgc) return;
    sceneRef.current?.setDebris(showDebris ? [...init.level.debris, ...community] : init.level.debris);
  }, [init?.level, community, showDebris, inUgc]);

  const scene = () => sceneRef.current!;

  // Capture the 3 real 3D onboarding photos once per open, instead of re-rendering every frame.
  useEffect(() => {
    if (!tutorial || splash) return;
    try {
      setTutorialShots(sceneRef.current?.captureTutorialShots());
    } catch {
      setTutorialShots(undefined);
    }
  }, [tutorial, splash]);

  const pickTool = (k: PartKind | null) => {
    const active = ugc?.level ?? init?.level;
    if (k && active?.bannedParts?.includes(k)) return; // offline today or blocked in builder
    // After a crash, escape, or timeout, picking a part goes straight back to building.
    if (k && phase === 'ended' && !win) reset();
    setTool(k);
    scene().setActiveTool(k);
  };

  const loadInto = (level: Level, keep: Part[]) => {
    const s = scene();
    s.loadLevel(level);
    s.setParts(keep);
    undoStack.current = [];
    redoStack.current = [];
    lastPartsRef.current = keep;
    partCountRef.current = keep.length;
    setParts(keep);
    setSelected(null);
    setPhase('build');
    setStatus(null);
  };

  const launch = () => {
    if (!sceneRef.current?.launch()) return;
    setPhase('flying');
    setStatus(null);
    setHover(null);
  };

  const reset = () => {
    scene().reset();
    setPhase('build');
    setStatus(null);
    setWin(null);
  };

  const panTo = (v: number) => {
    setPan(v);
    scene().setPanX(v);
  };

  const mute = () => setMutedState(toggleMute());
  const toggleMusic = () => {
    setMusicEnabled(!music);
    setMusic(!music);
  };

  const dropDebris = () => {
    // Anonymous viewers cannot post. The server re-flies the crash and places the wreck itself.
    if (!init?.username) return;
    api
      .postDebris({
        scope: init.scope,
        dateKey: init.level.dayKey,
        postId: init.postId ?? '',
        parts: scene().getParts(),
      })
      .then((d) => {
        setCommunity((c) => addUnique(c, d));
        setStatus((s) => s && `${s} Your wreck is now community debris.`);
      })
      .catch(() => undefined); // Daily cap or offline: the wreck just does not persist.
  };

  const submitScore = (r: SimResult, nextAttempts: AttemptRow[]) => {
    const level = init!.level;
    const flown = scene().getParts();
    const cost = partsCost(flown);
    const breakdown = scoreRun(level, flown, r);
    const kinds: Partial<Record<PartKind, number>> = {};
    for (const p of flown) kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
    const allDebris = [...level.debris, ...community];
    const bouncedWrecks = Array.from(
      new Set(
        r.events
          .filter((e) => e.type === 'debris' && e.ref)
          .map((e) => {
            const d = allDebris.find((x) => x.id === e.ref);
            return d ? (d.isStarter ? d.user : `u/${d.user}`) : null;
          })
          .filter((x): x is string => x !== null),
      ),
    );
    setWin({ cost, time: r.time, breakdown, bounces: r.bounces, bouncedWrecks, attempts: nextAttempts, kinds, response: null, error: null });
    api
      .submitScore({
        dateKey: level.dayKey,
        postId: init!.postId ?? '',
        parts: flown,
        budgetUsed: cost,
        delivered: true,
      })
      .then((res) => {
        setWin((w) => w && { ...w, response: res });
        setInit((i) => i && { ...i, leaderboard: res.leaderboard, userStreak: res.streak, userBest: res.best, userRank: res.rank });
      })
      .catch((err: unknown) => {
        const error =
          err instanceof api.ApiError && err.status === 401
            ? 'Log in to Reddit to save your score.'
            : err instanceof api.ApiError && err.status === 422
              ? 'Debris shifted in orbit. Relaunch to verify your score.'
              : err instanceof Error
                ? err.message
                : 'Could not save your score.';
        setWin((w) => w && { ...w, error });
      });
  };

  const enterBuilder = () => {
    if (!init) return;
    // Custom courses have no daily theme, anomaly, bonus, or hardware bans.
    const { theme: _theme, anomaly: _anomaly, bonus: _bonus, bannedParts: _banned, ...daily } = structuredClone(init.level);
    const level: Level = { ...daily, id: 'ugc-draft', dayNumber: 0, debris: [], par: 0 };
    setWin(null);
    setBoard(false);
    setUgc({ level, proof: null, saved: scene().getParts() });
    scene().setUgcMode(true);
    loadInto(level, []);
  };

  const exitBuilder = () => {
    const saved = ugc?.saved ?? [];
    scene().setUgcMode(false);
    setUgc(null);
    loadInto(init!.level, saved);
  };

  const editUgcLevel = (level: Level) => {
    setUgc((u) => u && { ...u, level, proof: null });
    const allowed = scene()
      .getParts()
      .filter((p) => !level.bannedParts?.includes(p.kind));
    if (tool && level.bannedParts?.includes(tool)) {
      setTool(null);
      scene().setActiveTool(null);
    }
    loadInto(level, allowed);
  };

  handlers.current = {
    partsChange: (p) => {
      const added = p.length > partCountRef.current;
      undoStack.current = [...undoStack.current, lastPartsRef.current].slice(-30);
      redoStack.current = [];
      lastPartsRef.current = p;
      partCountRef.current = p.length;
      setParts(p);
      setStatus(null);
      if (added) {
        setPlacedOnce(true);
        setTool(null);
        scene().setActiveTool(null);
      }
      if (ugc?.proof) setUgc({ ...ugc, proof: null });
    },
    simEnd: (r) => {
      setPhase('ended');
      const activeLevel = ugc?.level ?? init!.level;
      const flown = scene().getParts();
      if (ugc) {
        if (r.outcome === 'delivered') {
          setUgc({ ...ugc, proof: flown });
          setStatus('Delivered. Your course is verified solvable.');
        } else setStatus(`${autoCauseOfDeath(activeLevel, flown, r)}. Adjust parts and retry.`);
        return;
      }
      const row = buildAttemptRow(activeLevel, r);
      const nextAttempts = [...attempts, row].slice(-6);
      setAttempts(nextAttempts);
      if (r.outcome === 'delivered') submitScore(r, nextAttempts);
      else {
        setStatus(`${autoCauseOfDeath(activeLevel, flown, r)}. Adjust parts and retry.`);
        dropDebris();
      }
    },
    levelEdit: (level) => {
      // The scene already rebuilt its meshes and reset to the pad.
      setUgc((u) => u && { ...u, level, proof: null });
      setPhase('build');
      setStatus(null);
    },
    key: (e) => {
      const t = e.target;
      if (splash || !init || win || board || tutorial || e.altKey) return;
      if (t instanceof HTMLInputElement || (t instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter'))) return;
      const k = e.key.toLowerCase();
      // Undo / Redo (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Ctrl+Y) in Build Mode.
      if ((e.metaKey || e.ctrlKey) && phase === 'build') {
        if (k === 'z' && !e.shiftKey) {
          e.preventDefault();
          const prev = undoStack.current.pop();
          if (prev) {
            redoStack.current.push(lastPartsRef.current);
            lastPartsRef.current = prev;
            partCountRef.current = prev.length;
            setParts(prev);
            scene().setParts(prev);
          }
          return;
        }
        if ((k === 'z' && e.shiftKey) || k === 'y') {
          e.preventDefault();
          const next = redoStack.current.pop();
          if (next) {
            undoStack.current.push(lastPartsRef.current);
            lastPartsRef.current = next;
            partCountRef.current = next.length;
            setParts(next);
            scene().setParts(next);
          }
          return;
        }
      }
      if (e.metaKey || e.ctrlKey) return;
      const n = Number(k);
      if (k === ' ') {
        e.preventDefault();
        if (phase === 'build') launch();
        else reset();
      } else if (k === 'q' || k === 'e' || k === 'arrowleft' || k === 'arrowright') {
        e.preventDefault();
        const sign = k === 'q' || k === 'arrowleft' ? -1 : 1;
        scene().rotateSelected(sign * (e.shiftKey ? 3 : 1));
      } else if (k === 'delete' || k === 'backspace') {
        e.preventDefault();
        scene().deleteSelected();
      }
      else if (n >= 1 && n <= KINDS.length) pickTool(KINDS[n - 1]!);
      else if (k === 'escape') pickTool(null);
      else if (k === 'm') mute();
      else if (k === 'd' && !ugc) setShowDebris((v) => !v);
    },
  };

  const play = (e: MouseEvent<HTMLButtonElement>) => {
    api.tryExpandMode(e.nativeEvent);
    setSplash(false);
  };

  const level = ugc?.level ?? init?.level;
  const title = ugc
    ? 'LD-BUILD'
    : init?.isUgcPost
      ? `u/${init.ugcAuthor ?? 'unknown'}`
      : `LD-${String(init?.level.dayNumber ?? 0).padStart(2, '0')}`;

  return (
    <div className="app">
      <div ref={host} className="stage" />

      {!init &&
        (initError ? (
          <div className="loading load-error" onClick={() => retryInit.current()}>
            <div>
              <p>Could not reach Reddit. Tap to retry.</p>
              <button className="btn btn-primary">Retry</button>
            </div>
          </div>
        ) : (
          <div className="loading">Warming up the thrusters…</div>
        ))}

      {init && splash && <FeedSplash init={init} onPlay={play} />}

      {init && level && !splash && (
        <GameHUD
          level={level}
          title={title}
          parts={parts}
          selected={parts.find((q) => q.id === selected?.id) ?? null}
          tool={tool}
          phase={phase}
          status={status}
          muted={muted}
          music={music}
          showDebris={showDebris}
          hover={hover}
          showHint={!placedOnce}
          ugc={inUgc}
          pan={pan}
          telemetryRef={telemetryRef}
          onPan={panTo}
          onZoom={(f) => scene().zoomBy(f)}
          onTool={pickTool}
          onRotate={(steps) => scene().rotateSelected(steps)}
          onAngle={(deg) => scene().setSelectedAngle((deg * Math.PI) / 180)}
          onDelete={() => scene().deleteSelected()}
          onLaunch={launch}
          onReset={reset}
          onMute={mute}
          onMusic={toggleMusic}
          onToggleDebris={() => setShowDebris((v) => !v)}
          onBuilder={inUgc ? exitBuilder : enterBuilder}
          onBoard={() => setBoard(true)}
          onHelp={() => setTutorial(true)}
        />
      )}

      {ugc && !splash && (
        <UgcEditor
          level={ugc.level}
          verified={ugc.proof !== null}
          onLevel={editUgcLevel}
          onPublish={(t) => api.publishUgc({ title: t, level: ugc.level, parts: ugc.proof ?? [] })}
          onOpen={api.openUrl}
          onExit={exitBuilder}
        />
      )}

      {win && init && (
        <WinModal
          level={init.level}
          cost={win.cost}
          time={win.time}
          breakdown={win.breakdown}
          bounces={win.bounces}
          bouncedWrecks={win.bouncedWrecks}
          attempts={win.attempts}
          kinds={win.kinds}
          response={win.response}
          error={win.error}
          leaderboard={init.leaderboard}
          username={init.username}
          isUgc={init.isUgcPost}
          onComment={api.postComment}
          onAgain={reset}
          onBuild={() => {
            reset();
            enterBuilder();
          }}
        />
      )}

      {tutorial && !splash && <TutorialModal shots={tutorialShots} onClose={closeTutorial} />}

      {board && init && (
        <div className="modal-backdrop" onClick={() => setBoard(false)}>
          <div className="modal panel" role="dialog" aria-label="Leaderboard" onClick={(e) => e.stopPropagation()}>
            <h2>{init.isUgcPost ? 'Course Leaderboard' : 'Daily Leaderboard'}</h2>
            <div className="board-wrap">
              <LeaderboardTable rows={init.leaderboard} me={init.username} />
            </div>
            <button className="btn btn-wide" onClick={() => setBoard(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
