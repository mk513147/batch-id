/** Drawn on a grid of 20 with one line width, so they sit well next to text. */
const PATHS = {
  arrow: 'M4 10h12M11 5l5 5-5 5',
  back: 'M16 10H4M9 5l-5 5 5 5',
  check: 'M4 10.5l4 4 8-9',
  alert: 'M10 5.5v5.5M10 14.2v.3',
  close: 'M5 5l10 10M15 5L5 15',
  download: 'M10 3v10M5.5 9l4.5 4.5L14.5 9M4 17h12',
  upload: 'M10 14V4M5.5 8L10 3.5 14.5 8M4 17h12',
  turnLeft: 'M4 4v4.5h4.5M4.5 8.5A6.5 6.5 0 1 1 4 12',
  turnRight: 'M16 4v4.5h-4.5M15.5 8.5A6.5 6.5 0 1 0 16 12',
  face: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4M7.5 8.5v.5M12.5 8.5v.5M7.5 12.5c1.5 1.3 3.5 1.3 5 0',
  copy: 'M7 7h10v10H7zM13 7V3H3v10h4',
  reset: 'M4 4v4.5h4.5M4.5 8.5A6.5 6.5 0 1 1 5.4 14.6',
  hide: 'M4 4l12 12M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14',
  dashboard: 'M3 3h6v8H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 13h6v4H3z',
  batches: 'M3 6h11v11H3zM6 3h11v11',
  plans: 'M3 5h14M3 10h10M3 15h6',
  account: 'M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M3.5 17c.5-3 3-4.5 6.5-4.5s6 1.5 6.5 4.5',
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, className = 'size-5' }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
