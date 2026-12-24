import { useRegisterSW } from 'virtual:pwa-register/react';

const CHECK_EVERY_MS = 60 * 60 * 1000;

/** Registers the service worker and offers new versions. */
export function UpdateNotice() {
  const {
    needRefresh: [updateReady, setUpdateReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, registration) => {
      // An installed application can stay open for days. While offline, the check simply fails.
      if (registration) setInterval(() => void registration.update().catch(() => undefined), CHECK_EVERY_MS);
    },
  });
  const update = async () => {
    // A page opened before the first service worker is not told when the new one takes over.
    const controlled = Boolean(navigator.serviceWorker.controller);
    await updateServiceWorker(true);
    if (!controlled) window.location.reload();
  };
  if (!updateReady) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-6 gap-y-1 bg-blue-100 px-6 py-2 text-blue-950">
      <span>A new version is ready. Finish uploads and save changes first.</span>
      <button type="button" className="underline" onClick={() => void update()}>
        Update now
      </button>
      <button type="button" className="underline" onClick={() => setUpdateReady(false)}>
        Later
      </button>
    </div>
  );
}
