import { Spinner } from './Spinner.tsx';

/** Says what is happening, next to a spinner. */
export function Loading({ children, className = '' }: { children: string; className?: string }) {
  return (
    <p role="status" className={`flex items-center gap-3 text-graphite ${className}`}>
      <Spinner className="size-5 text-cobalt" />
      {children}
    </p>
  );
}
