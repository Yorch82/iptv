import { Link } from 'react-router-dom';

export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Butaca"
      className="brand-mark"
    >
      <rect width="64" height="64" rx="16" fill="var(--brand-surface)" />
      <rect x="1" y="1" width="62" height="62" rx="15" fill="none" stroke="var(--brand-border)" strokeWidth="1.5" />
      <circle cx="32" cy="31" r="18" fill="var(--logo-circle)" />
      <path
        d="M24.5 19.5h11.2c4.7 0 8 2.5 8 6.5 0 2.5-1.3 4.3-3.4 5.2 3 0.8 4.9 2.9 4.9 5.9 0 4.4-3.5 7.2-8.7 7.2H24.5V19.5Zm5.7 5v5.9h4.8c1.9 0 3-1 3-2.9 0-1.9-1.1-3-3-3h-4.8Zm0 10.6v6.1h5.3c2.2 0 3.5-1.1 3.5-3 0-2-1.3-3.1-3.5-3.1h-5.3Z"
        fill="var(--brand-ink)"
      />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link to="/directo" className="brand" aria-label="Butaca, ir a Directo">
      <LogoMark size={compact ? 32 : 38} />
      <span className="brand-text">
        <span className="brand-name">Butaca</span>
        {!compact && <span className="brand-tag">IPTV local</span>}
      </span>
    </Link>
  );
}
