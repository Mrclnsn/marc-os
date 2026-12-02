/** Stroke icons from the design canvas (24×24, currentColor). Decorative: aria-hidden. */
const paths: Record<string, React.ReactNode> = {
  overzicht: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  transacties: <path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3" />,
  beoordelen: (
    <>
      <path d="M3 13h5l1.5 3h5l1.5-3h5" />
      <path d="M5.5 5h13L21 13v6H3v-6z" />
    </>
  ),
  budgetten: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3v9l6.4 6.4" />
    </>
  ),
  regels: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  meldingen: (
    <>
      <path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z" />
      <path d="M10 21h4" />
    </>
  ),
  aangifte: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 13h6M9 17h6" />
    </>
  ),
  oog: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  oogdicht: <path d="M3 3l18 18M10.6 5.1A10.9 10.9 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.8 8.5 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2" />,
  rekeningen: <path d="M3 7h18v12H3zM3 11h18M7 15h4" />,
  bank: <path d="M3 10l9-6 9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 21h18" />,
  instellingen: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </>
  ),
  uitloggen: <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 16.5v.5" />
    </>
  ),
  check: <path d="M5 12l5 5L20 7" />,
  vastelasten: <path d="M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15M4 20v-5h5" />,
  spaardoelen: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  terug: <path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />,
  tegoeden: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="2" />
      <path d="M3 10h18M12 6v13M8.5 6C7 4 9 2.5 12 6c3-3.5 5-2 3.5 0" />
    </>
  ),
  vermogen: <path d="M4 20h16M6 20V10M10 20V6M14 20v-8M18 20V4" />,
  zelf: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M9 12l2 2 4-4M9 17h6" />
    </>
  ),
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20, strokeWidth = 1.8 }: { name: IconName; size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

/** The MLC line mark. */
export function Logo({ width = 34, height = 22 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="110 95 260 155" fill="none" stroke="currentColor" strokeWidth="19" strokeLinecap="square" strokeLinejoin="round" aria-hidden="true">
      <path d="M128.8,222.8l38.5-94.7c1.2-2.9,6.7-3.1,8.1-.4l33.2,62.4c.4.7,1.6.8,2.2.2l58.6-60.6c1.5-1.5,4.8-.9,4.9,1l3.8,105.3c0,.7,1.1,1,1.8.5l70.3-45.8" />
    </svg>
  );
}
