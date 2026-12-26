import { useEffect, useRef } from 'react';
import { Button } from '../../components/Button.tsx';
import { Meter } from '../../components/Meter.tsx';
import { Portraits, useAlignment } from '../../components/Portraits.tsx';
import type { Task } from './workspace.ts';

const TITLES = { preparing: 'Preparing your photos…', saving: 'Saving your photos…' };

/** Estimates only once there is something to go by. */
function timeLeft({ done, total, startedAt }: Task, now: number): string | undefined {
  const elapsed = now - startedAt;
  if (done < 3 || elapsed < 3_000) return undefined;
  const seconds = ((elapsed / done) * (total - done)) / 1000;
  if (seconds < 60) return 'Less than a minute left';
  const minutes = Math.ceil(seconds / 60);
  return `About ${minutes} minutes left`;
}

/** Keeps the screen on, because a computer or phone that goes to sleep stops the work. */
function useScreenOn() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const request = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock?.request('screen');
        if (over) await lock?.release();
      } catch {
        // Refused, for example to save power. The work goes on without it.
      }
    };
    void request();
    // The browser drops it whenever the tab is hidden.
    document.addEventListener('visibilitychange', request);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release().catch(() => undefined);
    };
  }, []);
}

/** Covers the page while photos are prepared or saved. */
export function WorkScreen({ task, onCancel }: { task: Task; onCancel: () => void }) {
  const { phase, done, total } = task;
  const dialog = useRef<HTMLDialogElement>(null);
  const [aligned] = useAlignment();
  // Rendered again after every photo, which is often enough.
  // eslint-disable-next-line react-hooks/purity
  const left = timeLeft(task, Date.now());
  useScreenOn();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  // Visible from other tabs.
  useEffect(() => {
    const before = document.title;
    return () => {
      document.title = before;
    };
  }, []);
  useEffect(() => {
    document.title = `${Math.floor((done / total) * 100)}% ${TITLES[phase]}`;
  }, [phase, done, total]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="work-title"
      className="m-0 h-dvh max-h-none w-screen max-w-none animate-enter overflow-y-auto bg-white text-ink"
      // Escape should not stop the work by accident. Some browsers close the dialog all the same.
      onCancel={(event) => event.preventDefault()}
      onClose={() => dialog.current?.showModal()}
    >
      <div className="page flex min-h-full max-w-2xl flex-col items-center justify-center gap-8 py-10 text-center">
        <Portraits aligned={aligned} className="w-full rounded-panel" />
        <h1 id="work-title" className="text-title font-bold">
          {TITLES[phase]}
        </h1>
        <div className="w-full space-y-3">
          <Meter label={TITLES[phase]} value={done} max={total} className="w-full" />
          <p className="flex flex-wrap justify-between gap-x-6 tabular-nums">
            <span role="status">
              {done} of {total} {total === 1 ? 'photo' : 'photos'}
            </span>
            {left && <span className="text-graphite">{left}</span>}
          </p>
        </div>
        <p className="rounded-control bg-butter px-5 py-3 font-semibold text-pretty">
          Keep this tab open until we finish. Closing it will lose your progress.
        </p>
        <Button look="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </dialog>
  );
}
