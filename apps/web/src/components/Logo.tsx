import { Link } from 'react-router';

export function Logo({ to, className = '' }: { to: string; className?: string }) {
  return (
    <Link to={to} className={`group inline-flex min-h-11 items-center gap-2.5 text-lg font-bold tracking-tight ${className}`}>
      <svg viewBox="0 0 28 28" aria-hidden="true" className="size-7" fill="none" stroke="currentColor" strokeWidth="2.5">
        <path
          d="M2 8V2h6M20 2h6v6M26 20v6h-6M8 26H2v-6"
          className="origin-center transition-transform duration-300 ease-snap group-hover:scale-90"
        />
        <circle cx="14" cy="11.5" r="3.5" fill="currentColor" stroke="none" />
        <path d="M7.5 21.5a6.5 5 0 0 1 13 0z" fill="currentColor" stroke="none" />
      </svg>
      Batch ID
    </Link>
  );
}
