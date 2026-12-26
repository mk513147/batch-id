/** Four corner marks around a positioned parent. With `snap`, they close in when a `group` is hovered or focused. */
export function CropMarks({ snap = false, className = 'text-cobalt' }: { snap?: boolean; className?: string }) {
  const corner = 'absolute size-4 border-current';
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute transition-all duration-300 ease-snap ${
        snap
          ? '-inset-3 opacity-0 group-hover:-inset-1.5 group-hover:opacity-100 group-focus-visible:-inset-1.5 group-focus-visible:opacity-100'
          : '-inset-1.5'
      } ${className}`}
    >
      <span className={`${corner} top-0 left-0 border-t-2 border-l-2`} />
      <span className={`${corner} top-0 right-0 border-t-2 border-r-2`} />
      <span className={`${corner} bottom-0 left-0 border-b-2 border-l-2`} />
      <span className={`${corner} right-0 bottom-0 border-r-2 border-b-2`} />
    </span>
  );
}
