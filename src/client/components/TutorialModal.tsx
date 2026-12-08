import { useState, type ReactNode } from 'react';

export const TUTORIAL_KEY = 'oa_seen_tutorial_v1';

const BRASS = '#e5a93b';
const INK = '#ede8dd';
const DIM = 'rgba(237,232,221,0.38)';
const TEAL = '#38d9c0';
const CYAN = '#46e2ff';
const VERMILION = '#ff4500';
const MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

/** Subtle deep-space backdrop with tiny stars & faint aurora band inside each diagram. */
const SpaceBg = ({ id }: { id: string }) => (
  <>
    <defs>
      <radialGradient id={`bg-${id}`} cx="68%" cy="22%" r="80%">
        <stop offset="0%" stopColor="#1b3544" stopOpacity="0.55" />
        <stop offset="55%" stopColor="#121c29" stopOpacity="0.4" />
        <stop offset="100%" stopColor="#0b0c0e" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`atmo-${id}`} cx="50%" cy="50%" r="50%">
        <stop offset="70%" stopColor="#4cc9f0" stopOpacity="0" />
        <stop offset="92%" stopColor="#4cc9f0" stopOpacity="0.32" />
        <stop offset="100%" stopColor="#4cc9f0" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect x={0} y={0} width={250} height={128} fill={`url(#bg-${id})`} />
    <g fill={INK} opacity="0.45">
      <circle cx={26} cy={18} r={0.9} />
      <circle cx={72} cy={14} r={1.1} />
      <circle cx={158} cy={20} r={0.8} />
      <circle cx={216} cy={16} r={1.0} />
      <circle cx={238} cy={98} r={0.9} />
      <circle cx={96} cy={108} r={0.8} />
      <circle cx={178} cy={112} r={1.0} />
    </g>
  </>
);

/** Illustrated low-poly home planet (ocean, continents, snow cap, pine & atmosphere). */
const PlanetArt = ({ cx, cy, r, id }: { cx: number; cy: number; r: number; id: string }) => (
  <g>
    <circle cx={cx} cy={cy} r={r * 1.24} fill={`url(#atmo-${id})`} />
    <circle cx={cx} cy={cy} r={r} fill="#255783" />
    {/* Faceted ocean highlight & continents */}
    <path d={`M${cx - r * 0.55} ${cy - r * 0.65} L${cx + r * 0.15} ${cy - r * 0.78} L${cx + r * 0.45} ${cy - r * 0.25} L${cx - r * 0.15} ${cy + r * 0.05} Z`} fill="#4d9a5b" />
    <path d={`M${cx + r * 0.1} ${cy - r * 0.78} L${cx + r * 0.52} ${cy - r * 0.48} L${cx + r * 0.45} ${cy - r * 0.25} Z`} fill="#7ec472" />
    <path d={`M${cx - r * 0.3} ${cy + r * 0.15} L${cx + r * 0.35} ${cy + r * 0.22} L${cx + r * 0.2} ${cy + r * 0.75} L${cx - r * 0.45} ${cy + r * 0.6} Z`} fill="#3b7d4c" />
    {/* Snow-capped ridge */}
    <path d={`M${cx - r * 0.35} ${cy - r * 0.9} L${cx + r * 0.22} ${cy - r * 0.92} L${cx + r * 0.08} ${cy - r * 0.68} L${cx - r * 0.24} ${cy - r * 0.72} Z`} fill="#e9f2f7" />
    {/* Miniature gantry pad on planet rim */}
    <rect x={cx + r - 3} y={cy - 14} width={6} height={8} rx={1} fill="#36322d" stroke={VERMILION} strokeWidth={1} transform={`rotate(24 ${cx + r} ${cy - 10})`} />
    <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(237,232,221,0.22)" strokeWidth={1} />
  </g>
);

/** Illustrated porcelain-white & orangered rocket with subtle antenna orb. */
const RocketArt = ({ x, y, deg }: { x: number; y: number; deg: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${deg})`}>
    {/* Exhaust plume */}
    <path d="M-10 0 L-19 -2.5 L-16 0 L-19 2.5 Z" fill={BRASS} opacity="0.9" />
    {/* Swept orangered fins */}
    <path d="M-9 -3 L-12 -8 L-4 -3 Z" fill={VERMILION} />
    <path d="M-9 3 L-12 8 L-4 3 Z" fill={VERMILION} />
    {/* Porcelain white body */}
    <rect x={-9} y={-3.5} width={12} height={7} rx={1.5} fill="#f4f2ec" />
    <rect x={-9} y={-3.5} width={2.5} height={7} fill="#3a3630" />
    {/* Porthole */}
    <circle cx={-1.5} cy={0} r={1.6} fill="#38bdf8" stroke="#2c2a26" strokeWidth={0.8} />
    {/* Orangered nosecone */}
    <path d="M3 -3.5 L11 0 L3 3.5 Z" fill={VERMILION} />
    {/* Subtle bent antenna + glowing orb */}
    <path d="M11 0 L13.5 -2.2 L15.5 -1.4" stroke={INK} strokeWidth={0.9} fill="none" />
    <circle cx={16} cy={-1.2} r={1.3} fill="#fff3e0" stroke={VERMILION} strokeWidth={0.6} />
  </g>
);

/** Illustrated octagonal titanium Ion Gate with cyan plasma rails. */
const IonGateArt = ({ x, y, deg = 0, scale = 1 }: { x: number; y: number; deg?: number; scale?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${deg}) scale(${scale})`}>
    <polygon points="-7,-15 7,-15 11,-9 11,9 7,15 -7,15 -11,9 -11,-9" fill="#1e2229" stroke="#5f6b7a" strokeWidth={1.6} />
    <line x1={-5} y1={-11} x2={-5} y2={11} stroke={CYAN} strokeWidth={2.2} strokeLinecap="round" />
    <line x1={5} y1={-11} x2={5} y2={11} stroke={CYAN} strokeWidth={2.2} strokeLinecap="round" />
    <path d="M-2 -5 L4 0 L-2 5" stroke="#c8f8ff" strokeWidth={1.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </g>
);

/** Illustrated rotating golden-white O'Neill Ring Space Station with emerald docking beacon. */
const StationArt = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    {/* Twin solar arrays */}
    <rect x={-21} y={-4} width={8} height={8} rx={1} fill="#1f4e78" stroke="#60a5fa" strokeWidth={0.9} />
    <rect x={13} y={-4} width={8} height={8} rx={1} fill="#1f4e78" stroke="#60a5fa" strokeWidth={0.9} />
    {/* Emerald docking beacon */}
    <circle cx={0} cy={0} r={14} fill="none" stroke={TEAL} strokeWidth={1.2} strokeDasharray="3 3" opacity="0.8" />
    {/* Golden-white habitation ring */}
    <circle cx={0} cy={0} r={10} fill="none" stroke="#e8dec8" strokeWidth={3.2} />
    {/* Spokes + central hub */}
    <line x1={-8} y1={0} x2={8} y2={0} stroke="#b8ae99" strokeWidth={1.2} />
    <line x1={0} y1={-8} x2={0} y2={8} stroke="#b8ae99" strokeWidth={1.2} />
    <circle cx={0} cy={0} r={3.6} fill={BRASS} stroke="#141311" strokeWidth={0.9} />
  </g>
);

/** Illustrated visibly broken wreckage satellite with crooked snapped solar wing & spark. */
const WreckArt = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y}) rotate(-22)`}>
    {/* Intact stub wing */}
    <rect x={-19} y={-4} width={10} height={8} fill="#253852" stroke="#6b8aad" strokeWidth={1} />
    {/* Charred fuselage */}
    <rect x={-6} y={-5} width={12} height={10} rx={1.5} fill="#2c2925" stroke="#d97757" strokeWidth={1.2} />
    <rect x={-2} y={-5} width={3} height={10} fill="#f97316" opacity="0.85" />
    {/* Snapped crooked solar wing */}
    <g transform="translate(8 1) rotate(28)">
      <path d="M0 -4 L11 -3 L9 4 L0 3 Z" fill="#1e2d42" stroke="#6b8aad" strokeWidth={1} />
    </g>
    {/* Tiny orange electrical spark */}
    <path d="M7 -4 L11 -8 M9 -2 L13 -3" stroke="#fb923c" strokeWidth={1.3} strokeLinecap="round" />
  </g>
);

const STEPS: { title: string; body: string; art: ReactNode }[] = [
  {
    title: 'Build the Route',
    body: 'Your planet rotates continuously - build your orbital route, then hit LAUNCH when your rocket lines up! Pick a space part below (Ion Gate, Moonlet, Solar Sail, Pulsar, or Aerobrake), then tap space to place it. Guide the rocket into the station.',
    art: (
      <>
        <SpaceBg id="s1" />
        <PlanetArt cx={26} cy={104} r={32} id="s1" />
        <path d="M62 78 C 86 64, 102 58, 126 56 S 182 64, 204 60" stroke={CYAN} strokeWidth={1.6} strokeDasharray="3 4" fill="none" opacity="0.85" />
        <RocketArt x={66} y={76} deg={-26} />
        <IonGateArt x={128} y={56} deg={-6} />
        <StationArt x={214} y={60} />
      </>
    ),
  },
  {
    title: 'Aim & Adjust',
    body: 'Select any Ion Gate or Solar Sail, then drag its golden aim handle — or use the angle slider and Q / E keys — to steer the rocket.',
    art: (
      <>
        <SpaceBg id="s2" />
        <circle cx={96} cy={64} r={46} stroke={DIM} strokeWidth={1} strokeDasharray="2 4" fill="none" />
        <path d="M22 72 Q 60 66, 96 64 Q 144 50, 224 24" stroke={CYAN} strokeWidth={1.5} strokeDasharray="3 4" fill="none" opacity="0.7" />
        <IonGateArt x={96} y={64} deg={-22} scale={1.15} />
        {/* Aim arrow + draggable knob */}
        <line x1={112} y1={58} x2={132} y2={50} stroke={BRASS} strokeWidth={3.2} strokeLinecap="round" />
        <path d="M128 45 L142 46 L133 56 Z" fill={BRASS} />
        <circle cx={149} cy={43} r={8.5} fill={BRASS} stroke={INK} strokeWidth={2} />
        <circle cx={149} cy={43} r={2.6} fill="#141311" />
        {/* Curved rotate hint */}
        <path d="M166 28 a 24 24 0 0 1 5 28" stroke={INK} strokeWidth={1.4} fill="none" opacity="0.8" />
        <path d="M167 52 l4 5 4-5" stroke={INK} strokeWidth={1.4} fill="none" opacity="0.8" />
        <rect x={182} y={33} width={44} height={22} rx={3} fill="#1c1a17" stroke="rgba(237,232,221,0.22)" strokeWidth={1} />
        <text x={204} y={48} textAnchor="middle" fill={INK} fontSize={11} fontWeight={600} fontFamily={MONO}>
          045°
        </text>
      </>
    ),
  },
  {
    title: 'Beat Par & Bounce Off Wreckage',
    body: 'Deliver under the Par budget for Gold. Failed launches become floating Community Wreckage that everyone can bounce off to save mission budget.',
    art: (
      <>
        <SpaceBg id="s3" />
        {/* Mechanical budget bar with Par notch */}
        <text x={20} y={28} fill={DIM} fontSize={9.5} fontWeight={600} fontFamily={MONO} letterSpacing="0.1em">
          BUDGET
        </text>
        <rect x={20} y={35} width={118} height={8} rx={1.5} fill="#1c1a17" stroke="rgba(237,232,221,0.16)" strokeWidth={1} />
        <rect x={21} y={36} width={64} height={6} rx={1} fill={TEAL} />
        <rect x={96} y={31} width={2} height={16} fill={BRASS} />
        <text x={97} y={58} textAnchor="middle" fill={BRASS} fontSize={9.5} fontWeight={700} fontFamily={MONO}>
          PAR
        </text>
        {/* Rocket bouncing off community wreckage */}
        <path d="M116 112 L176 74 L232 96" stroke={CYAN} strokeWidth={1.5} strokeDasharray="3 4" fill="none" opacity="0.8" />
        <RocketArt x={144} y={94} deg={-32} />
        <WreckArt x={182} y={68} />
        <rect x={150} y={92} width={64} height={17} rx={2.5} fill="#141311" stroke="rgba(237,232,221,0.2)" strokeWidth={1} />
        <circle cx={159} cy={100.5} r={3.5} fill="#f97316" />
        <text x={166} y={103.5} fill={INK} fontSize={8.5} fontWeight={600} fontFamily={MONO}>
          u/pilot
        </text>
      </>
    ),
  },
];

export function TutorialModal({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const step = STEPS[i]!;
  const last = i === STEPS.length - 1;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal panel tutorial" role="dialog" aria-label="How to play" onClick={(e) => e.stopPropagation()}>
        <div className="tut-art">
          <svg viewBox="0 0 250 128" width="100%" height="100%" aria-hidden="true">
            {step.art}
          </svg>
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
