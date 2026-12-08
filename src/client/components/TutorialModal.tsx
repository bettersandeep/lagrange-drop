import { useState, type ReactNode } from 'react';

export const TUTORIAL_KEY = 'oa_seen_tutorial_v1';

const BRASS = '#e5a93b';
const INK = '#ede8dd';
const DIM = 'rgba(237,232,221,0.42)';
const TEAL = '#38d9c0';
const CYAN = '#46e2ff';
const VERMILION = '#ff4500';
const FONT = "'Geist Serif', Georgia, 'Times New Roman', serif";

/** Deep-space aurora backdrop matching the live GLSL sky dome. */
const SpaceBg = ({ id }: { id: string }) => (
  <>
    <defs>
      <linearGradient id={`bg-${id}`} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#121c2e" />
        <stop offset="55%" stopColor="#172c38" />
        <stop offset="100%" stopColor="#111622" />
      </linearGradient>
      <radialGradient id={`aur-${id}`} cx="72%" cy="28%" r="65%">
        <stop offset="0%" stopColor="#38d9c0" stopOpacity="0.22" />
        <stop offset="60%" stopColor="#3b82f6" stopOpacity="0.08" />
        <stop offset="100%" stopColor="#0f1520" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`atmo-${id}`} cx="50%" cy="50%" r="50%">
        <stop offset="72%" stopColor="#5ce1e6" stopOpacity="0" />
        <stop offset="93%" stopColor="#5ce1e6" stopOpacity="0.34" />
        <stop offset="100%" stopColor="#5ce1e6" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect x={0} y={0} width={250} height={128} fill={`url(#bg-${id})`} />
    <rect x={0} y={0} width={250} height={128} fill={`url(#aur-${id})`} />
    <g fill={INK} opacity="0.5">
      <circle cx={22} cy={16} r={0.9} />
      <circle cx={68} cy={12} r={1.1} />
      <circle cx={142} cy={18} r={0.8} />
      <circle cx={206} cy={15} r={1.0} />
      <circle cx={238} cy={98} r={0.9} />
      <circle cx={98} cy={112} r={0.8} />
      <circle cx={182} cy={116} r={1.0} />
    </g>
  </>
);

/** Round low-poly Earth with cylindrical equatorial launch pad, umbilical tower, and dashed SOI ring. */
const EarthArt = ({ cx, cy, r, id }: { cx: number; cy: number; r: number; id: string }) => (
  <g>
    {/* Dashed cyan Sphere of Influence (SOI) gravity boundary */}
    <circle cx={cx} cy={cy} r={r * 2.25} fill="none" stroke="#5ce1e6" strokeWidth={1} strokeDasharray="3 4" opacity="0.45" />
    <circle cx={cx} cy={cy} r={r * 1.24} fill={`url(#atmo-${id})`} />
    <circle cx={cx} cy={cy} r={r} fill="#214f78" />
    {/* Faceted land & polar ice cap */}
    <polygon points={`${cx - 12},${cy - 22} ${cx + 8},${cy - 25} ${cx + 15},${cy - 6} ${cx - 4},${cy + 4}`} fill="#4f9b5e" />
    <polygon points={`${cx + 6},${cy - 25} ${cx + 19},${cy - 14} ${cx + 15},${cy - 6}`} fill="#7ac274" />
    <polygon points={`${cx - 10},${cy + 6} ${cx + 11},${cy + 8} ${cx + 5},${cy + 22} ${cx - 16},${cy + 18}`} fill="#3b7c4b" />
    <polygon points={`${cx - 12},${cy - 26} ${cx + 10},${cy - 27} ${cx + 4},${cy - 18} ${cx - 9},${cy - 19}`} fill="#eef4f8" />
    {/* Cylindrical equatorial launch base & vertical umbilical tower */}
    <g transform={`translate(${cx + r - 1} ${cy - 8}) rotate(74)`}>
      <rect x={-4.5} y={-2} width={9} height={3.5} rx={1} fill="#2e2c28" stroke={VERMILION} strokeWidth={0.9} />
      <line x1={3.2} y1={-2} x2={3.2} y2={-9} stroke="#9a9386" strokeWidth={1.1} />
      <circle cx={3.2} cy={-9.5} r={1} fill={VERMILION} />
    </g>
    <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(237,232,221,0.22)" strokeWidth={1} />
  </g>
);

/** Sleek ISRO LVM3 / NASA-inspired slender multi-stage orbital launcher with twin solid boosters. */
const LvmRocketArt = ({ x, y, deg, scale = 1 }: { x: number; y: number; deg: number; scale?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${deg}) scale(${scale})`}>
    {/* Focused mach-diamond exhaust plume */}
    <path d="M-11 0 L-20 -2 L-16.5 0 L-20 2 Z" fill={BRASS} opacity="0.92" />
    <path d="M-11 0 L-15 -1 L-15 1 Z" fill="#fff7e6" />
    {/* Twin slim solid strap-on boosters (S200 style) */}
    <rect x={-10} y={-4.6} width={9} height={2} rx={0.6} fill="#e8e5de" />
    <path d="M-1 -4.6 L1.5 -3.6 L-1 -2.6 Z" fill="#d4d0c7" />
    <rect x={-10} y={2.6} width={9} height={2} rx={0.6} fill="#e8e5de" />
    <path d="M-1 2.6 L1.5 3.6 L-1 4.6 Z" fill="#d4d0c7" />
    {/* Slender porcelain-white core stage */}
    <rect x={-10.5} y={-2.3} width={15} height={4.6} rx={0.8} fill="#f5f4f0" />
    {/* Graphite interstage bands & mission livery stripe */}
    <rect x={-5.5} y={-2.3} width={1.6} height={4.6} fill="#2b2926" />
    <rect x={0.5} y={-2.3} width={1.4} height={4.6} fill={VERMILION} />
    {/* Dark engine nozzle */}
    <rect x={-11.8} y={-1.4} width={1.5} height={2.8} fill="#2b2926" />
    {/* Slender pointed ogive payload fairing */}
    <path d="M4.5 -2.3 Q9.5 -2.1 13 0 Q9.5 2.1 4.5 2.3 Z" fill="#f5f4f0" />
    <path d="M10.2 -1.1 L13 0 L10.2 1.1 Z" fill={VERMILION} />
  </g>
);

/** Authentic ISS / Lunar Gateway modular orbital station with 4 sapphire solar wings & truss spine. */
const IssStationArt = ({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${scale})`}>
    {/* Subtle hairline dashed capture radius */}
    <circle cx={0} cy={0} r={20} fill="none" stroke={TEAL} strokeWidth={1} strokeDasharray="3 4" opacity="0.45" />
    {/* Horizontal titanium truss spine */}
    <line x1={-22} y1={0} x2={22} y2={0} stroke="#6b7280" strokeWidth={2} />
    {/* 4 paired sapphire/gold solar array wings */}
    {[-17, -10, 10, 17].map((wx) => (
      <g key={wx}>
        <rect x={wx - 2.3} y={-11} width={4.6} height={9.5} rx={0.6} fill="#1d4d82" stroke="#60a5fa" strokeWidth={0.7} />
        <line x1={wx} y1={-11} x2={wx} y2={-1.5} stroke="#e5a93b" strokeWidth={0.5} opacity="0.7" />
        <rect x={wx - 2.3} y={1.5} width={4.6} height={9.5} rx={0.6} fill="#1d4d82" stroke="#60a5fa" strokeWidth={0.7} />
        <line x1={wx} y1={1.5} x2={wx} y2={11} stroke="#e5a93b" strokeWidth={0.5} opacity="0.7" />
      </g>
    ))}
    {/* Cross-shaped pressurized white habitat modules */}
    <rect x={-3} y={-9} width={6} height={18} rx={2} fill="#ede8dd" stroke="#9ca3af" strokeWidth={0.7} />
    <rect x={-5.5} y={-2.5} width={11} height={5} rx={1.5} fill="#e2ddd2" stroke="#9ca3af" strokeWidth={0.7} />
    {/* Cupola dome + emerald docking beacon */}
    <circle cx={0} cy={0} r={2.2} fill="#fbbf24" stroke="#374151" strokeWidth={0.7} />
    <circle cx={0} cy={-9.5} r={1.8} fill={TEAL} />
  </g>
);

/** 3D-perspective octagonal titanium Ion Accelerator Gate with twin glowing cyan rings & plasma core. */
const IonGateArt = ({ x, y, deg = 0, scale = 1 }: { x: number; y: number; deg?: number; scale?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${deg}) scale(${scale})`}>
    {/* Glowing cyan plasma tunnel core */}
    <ellipse cx={0} cy={0} rx={7} ry={13} fill={CYAN} opacity="0.16" />
    {/* Rear titanium & cyan accelerator ring */}
    <ellipse cx={-5.5} cy={0} rx={5.5} ry={13.5} fill="none" stroke="#475569" strokeWidth={2.6} />
    <ellipse cx={-5.5} cy={0} rx={4.5} ry={11.5} fill="none" stroke={CYAN} strokeWidth={1.6} opacity="0.85" />
    {/* Connecting top & bottom structural truss rails */}
    <line x1={-5.5} y1={-13.5} x2={5.5} y2={-13.5} stroke="#64748b" strokeWidth={2} strokeLinecap="round" />
    <line x1={-5.5} y1={13.5} x2={5.5} y2={13.5} stroke="#64748b" strokeWidth={2} strokeLinecap="round" />
    <line x1={-2} y1={-12} x2={2} y2={-12} stroke="#94a3b8" strokeWidth={1} />
    <line x1={-2} y1={12} x2={2} y2={12} stroke="#94a3b8" strokeWidth={1} />
    {/* Front titanium & cyan accelerator ring */}
    <ellipse cx={5.5} cy={0} rx={5.5} ry={13.5} fill="none" stroke="#64748b" strokeWidth={2.8} />
    <ellipse cx={5.5} cy={0} rx={4.5} ry={11.5} fill="none" stroke={CYAN} strokeWidth={1.8} />
    {/* Twin forward ion thrust chevrons */}
    <path d="M-2 -4 L2 0 L-2 4" stroke="#cffafe" strokeWidth={1.5} fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.7" />
    <path d="M3 -4.5 L7.5 0 L3 4.5" stroke="#ffffff" strokeWidth={1.7} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </g>
);

/** Visibly broken wreckage satellite with crooked snapped wing & orange spark. */
const WreckArt = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y}) rotate(-20)`}>
    <rect x={-16} y={-3.5} width={8.5} height={7} fill="#253852" stroke="#6b8aad" strokeWidth={0.9} />
    <rect x={-5.5} y={-4.5} width={11} height={9} rx={1.4} fill="#2c2925" stroke="#d97757" strokeWidth={1.1} />
    <rect x={-1.5} y={-4.5} width={2.8} height={9} fill="#f97316" opacity="0.85" />
    <g transform="translate(7 1) rotate(30)">
      <path d="M0 -3.5 L9.5 -2.5 L8 3.5 L0 2.5 Z" fill="#1e2d42" stroke="#6b8aad" strokeWidth={0.9} />
    </g>
    <path d="M6 -3.5 L9.5 -7 M8 -1.5 L11.5 -2.5" stroke="#fb923c" strokeWidth={1.2} strokeLinecap="round" />
  </g>
);

const STEPS: { title: string; body: string; art: ReactNode }[] = [
  {
    title: 'Build the Orbital Route',
    body: 'Your launcher lifts straight off the planet and pitches into a gravity turn. Pick a space part below, tap empty space to place it, and guide the craft past the dashed gravity ring into the orbital station.',
    art: (
      <>
        <SpaceBg id="s1" />
        <EarthArt cx={28} cy={102} r={28} id="s1" />
        {/* Vertical lift-off curving into gravity turn through Ion Gate to ISS Station */}
        <path d="M58 88 Q 74 72, 92 60 Q 112 52, 128 52 L 194 46" stroke={CYAN} strokeWidth={1.5} strokeDasharray="3 4" fill="none" opacity="0.85" />
        <LvmRocketArt x={74} y={71} deg={-42} scale={0.92} />
        <IonGateArt x={128} y={52} deg={-5} scale={0.92} />
        <IssStationArt x={208} y={46} scale={0.92} />
      </>
    ),
  },
  {
    title: 'Aim & Adjust Parts',
    body: 'Select any Ion Gate or Solar Sail, then drag its golden aim handle (or use the angle slider and Q / E keys) to bend your 5.5-second trajectory preview right onto target.',
    art: (
      <>
        <SpaceBg id="s2" />
        <circle cx={92} cy={64} r={44} stroke={DIM} strokeWidth={1} strokeDasharray="2 4" fill="none" />
        <path d="M18 74 Q 56 68, 92 64 Q 140 50, 224 22" stroke={CYAN} strokeWidth={1.5} strokeDasharray="3 4" fill="none" opacity="0.75" />
        <IonGateArt x={92} y={64} deg={-22} scale={1.12} />
        <line x1={108} y1={58} x2={127} y2={50} stroke={BRASS} strokeWidth={3} strokeLinecap="round" />
        <path d="M123 45 L137 46 L128 56 Z" fill={BRASS} />
        <circle cx={144} cy={43} r={8} fill={BRASS} stroke={INK} strokeWidth={1.8} />
        <circle cx={144} cy={43} r={2.4} fill="#141311" />
        <path d="M161 28 a 23 23 0 0 1 5 28" stroke={INK} strokeWidth={1.3} fill="none" opacity="0.8" />
        <path d="M162 52 l4 5 4-5" stroke={INK} strokeWidth={1.3} fill="none" opacity="0.8" />
        <rect x={178} y={33} width={44} height={22} rx={3} fill="#1c1a17" stroke="rgba(237,232,221,0.22)" strokeWidth={1} />
        <text x={200} y={48} textAnchor="middle" fill={INK} fontSize={11} fontWeight={600} fontFamily={FONT}>
          045°
        </text>
      </>
    ),
  },
  {
    title: 'Beat Par & Use Wreckage',
    body: 'Deliver under the daily $M USD Par budget for Gold. Watch for offline hardware (OFF) on themed weekdays, and bounce off floating Community Wreckage to save mission budget.',
    art: (
      <>
        <SpaceBg id="s3" />
        <text x={18} y={34} fill={DIM} fontSize={9} fontWeight={600} fontFamily={FONT} letterSpacing="0.08em">
          $45M / $100M USD
        </text>
        <rect x={18} y={41} width={116} height={8} rx={1.5} fill="#1c1a17" stroke="rgba(237,232,221,0.16)" strokeWidth={1} />
        <rect x={19} y={42} width={52} height={6} rx={1} fill={TEAL} />
        <rect x={82} y={37} width={2} height={16} fill={BRASS} />
        <text x={83} y={64} textAnchor="middle" fill={BRASS} fontSize={9} fontWeight={700} fontFamily={FONT}>
          PAR $55M
        </text>
        <path d="M108 112 L170 72 L218 52" stroke={CYAN} strokeWidth={1.5} strokeDasharray="3 4" fill="none" opacity="0.85" />
        <LvmRocketArt x={134} y={95} deg={-33} scale={0.85} />
        <WreckArt x={172} y={68} />
        <IssStationArt x={222} y={44} scale={0.62} />
        <rect x={144} y={92} width={64} height={17} rx={2.5} fill="#141311" stroke="rgba(237,232,221,0.2)" strokeWidth={1} />
        <circle cx={153} cy={100.5} r={3.5} fill="#f97316" />
        <text x={160} y={103.5} fill={INK} fontSize={8.5} fontWeight={600} fontFamily={FONT}>
          u/pilot
        </text>
      </>
    ),
  },
];

export function TutorialModal({ shots, onClose }: { shots?: [string, string, string]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const step = STEPS[i]!;
  const last = i === STEPS.length - 1;
  const photo = shots?.[i];
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal panel tutorial" role="dialog" aria-label="How to play" onClick={(e) => e.stopPropagation()}>
        <div className="tut-art">
          {photo ? (
            <img src={photo} alt={step.title} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          ) : (
            <svg viewBox="0 0 250 128" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              {step.art}
            </svg>
          )}
        </div>
        <div className="tut-step">
          Step {i + 1} of {STEPS.length}
        </div>
        <h2>{step.title}</h2>
        <p className="tut-body">{step.body}</p>
        <div className="tut-dots" aria-hidden="true">
          {STEPS.map((_, j) => (
            <span key={j} className={j === i ? 'on' : ''} />
          ))}
        </div>
        <div className="tut-actions">
          <button className="link-quiet" onClick={onClose}>
            Skip
          </button>
          <button className="btn btn-primary" onClick={() => (last ? onClose() : setI(i + 1))} autoFocus>
            {last ? 'Start Building' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
