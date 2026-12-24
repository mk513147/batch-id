import { useSyncExternalStore } from 'react';

/** Sent by Chromium browsers when the application can be installed. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

let offer: InstallPromptEvent | undefined;
const listeners = new Set<() => void>();
function setOffer(event: InstallPromptEvent | undefined) {
  offer = event;
  for (const listener of listeners) listener();
}

/** Call once at startup: the browser may send its offer before any page is shown. */
export function watchForInstallOffer(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    setOffer(event as InstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => setOffer(undefined));
}

/** A function that asks the user to install the application, or undefined if that is not possible. */
export function useInstall(): (() => void) | undefined {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => offer,
  );
  if (!current) return undefined;
  return () => {
    // An offer can be used only once.
    setOffer(undefined);
    void current.prompt();
  };
}
