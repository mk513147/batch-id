const KEY = 'after-sign-in';

/** The page that sent someone to sign in, taken from the router's state. */
export function destinationOf(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' ? from : '/dashboard';
}

/** Keeps it while this tab is at Google. */
export const saveDestination = (path: string) => sessionStorage.setItem(KEY, path);
export const readDestination = () => sessionStorage.getItem(KEY) ?? '/dashboard';
