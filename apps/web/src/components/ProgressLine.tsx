import { useIsFetching, useIsMutating } from '@tanstack/react-query';

/**
 * A moving line at the top of the window while something is sent, or loaded for the first time. It fades in
 * late, so quick answers do not make it flash. Data that is only refreshed in the background does not show it.
 */
export function ProgressLine() {
  const loading = useIsFetching({ predicate: (query) => query.state.status === 'pending' });
  const sending = useIsMutating();
  if (loading + sending === 0) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-50 h-1 animate-late overflow-hidden bg-sky">
      <div className="h-full w-1/3 animate-slide bg-cobalt" />
    </div>
  );
}
