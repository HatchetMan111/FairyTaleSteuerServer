import { useId } from 'react';

export function LogoMark({ size = 36 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Steuererklärung"
      className="logo-mark"
    >
      <defs>
        <linearGradient id={`lg-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--logo-bg-start)" />
          <stop offset="1" stopColor="var(--logo-bg-end)" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#lg-${id})`} />
      <rect x="4.5" y="4.5" width="55" height="55" rx="11" fill="none" stroke="var(--logo-ring)" />
      <text
        x="32"
        y="43.5"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight="700"
        fontSize="39"
        fill="var(--logo-ink)"
      >
        §
      </text>
      <rect x="24" y="50" width="16" height="2.4" rx="1.2" fill="var(--logo-accent)" />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand${compact ? ' brand--compact' : ''}`}>
      <LogoMark size={compact ? 32 : 38} />
      {!compact && (
        <div className="brand-text">
          <span className="brand-name">Steuererklärung</span>
          <span className="brand-sub">Übersicht &amp; Belege</span>
        </div>
      )}
    </div>
  );
}
