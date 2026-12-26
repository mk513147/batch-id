/** Says what is happening, next to a pulsing dot. */
export function Loading({ children, className = '' }: { children: string; className?: string }) {
  return (
    <p role="status" className={`flex items-center gap-3 text-graphite ${className}`}>
      <span aria-hidden="true" className="size-2.5 shrink-0 animate-working rounded-full bg-cobalt" />
      {children}
    </p>
  );
}
