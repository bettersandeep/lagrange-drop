import type { ReactNode } from 'react';
import type { PartKind } from '../../shared/types';

/** 24x24 line icon. Inherits color from `currentColor`. */
export function Icon({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const PART_GLYPH: Record<PartKind, ReactNode> = {
  // Ion Gate: octagonal truss frame + ion aperture + forward chevron.
  ring: (
    <>
      <path d="M6 2.5h5l3.5 3.5v12L11 21.5H6L2.5 18V6Z" />
      <path d="M2.5 6 6 9.5M14.5 6 11 9.5M2.5 18 6 14.5M14.5 18 11 14.5" strokeWidth={1.25} />
      <circle cx="8.5" cy="12" r="3" />
      <path d="M17.5 8.5 21 12l-3.5 3.5" />
    </>
  ),
  // Moonlet: cratered rocky micro-moon + dashed gravity well.
  buoy: (
    <>
      <circle cx="12" cy="12" r="10" strokeDasharray="2 3" strokeWidth={1.25} />
      <path d="M12 5.5 16.5 7.5 18.5 12 16.5 16.5 12 18.5 7.5 16.5 5.5 12 7.5 7.5Z" />
      <circle cx="10" cy="10.5" r="1.5" />
      <circle cx="14.25" cy="14" r="1" />
    </>
  ),
  // Solar Sail: angled foil panel framed by cross booms.
  sail: (
    <>
      <path d="M12 2.5 21.5 12 12 21.5 2.5 12Z" />
      <path d="M12 2.5v19M2.5 12h19" strokeWidth={1.25} />
      <path d="M12 7.5 16.5 12 12 16.5 7.5 12Z" strokeWidth={1.25} />
    </>
  ),
  // Pulsar: bright core + twin angled emission rings + polar beams.
  repulsor: (
    <>
      <circle cx="12" cy="12" r="2.25" fill="currentColor" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.5" transform="rotate(-30 12 12)" />
      <ellipse cx="12" cy="12" rx="9.5" ry="3.5" transform="rotate(30 12 12)" />
      <path d="M12 1.5v5M12 17.5v5" />
    </>
  ),
};

export const UI_GLYPH = {
  sound: (
    <>
      <path d="M4 9.5h3l4.5-4v13l-4.5-4H4Z" />
      <path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" />
    </>
  ),
  muted: (
    <>
      <path d="M4 9.5h3l4.5-4v13l-4.5-4H4Z" />
      <path d="m16 9.5 5 5M21 9.5l-5 5" />
    </>
  ),
  music: (
    <>
      <path d="M9 17.5V5.5l11-2v12" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="15.5" r="2.5" />
    </>
  ),
  musicOff: (
    <>
      <path d="M9 17.5V5.5l11-2v12" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="15.5" r="2.5" />
      <path d="M3 3l18 18" />
    </>
  ),
  satellite: (
    <>
      <rect x="9.5" y="9.5" width="5" height="5" rx="0.5" />
      <path d="M3 9.5h4.5v5H3ZM16.5 9.5H21v5h-4.5ZM7.5 12h2M14.5 12h2M12 9.5V6.5M10.5 5h3" />
    </>
  ),
  wrench: (
    <path d="M14.5 6.5a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.3-3.3a6 6 0 0 1-7.9 7.9l-6.5 6.5a2.1 2.1 0 0 1-3-3l6.5-6.5a6 6 0 0 1 7.9-7.9Z" />
  ),
  trophy: (
    <>
      <path d="M8 4h8v5.5a4 4 0 0 1-8 0Z" />
      <path d="M8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13.5V17M8.5 20h7M10 17h4v3h-4Z" />
    </>
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.6" />
      <path d="M12 17h.01" strokeWidth={2.5} />
    </>
  ),
  trash: <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
};
