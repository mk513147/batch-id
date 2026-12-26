import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useBlocker } from 'react-router';
import { confirm, type Question } from './confirm.ts';

/** What to ask before going to a path, or before closing or reloading the page if there is none. */
export type QuestionBeforeLeaving = (path?: string) => Question | undefined;

let current: { question: QuestionBeforeLeaving; onLeave: (path?: string) => void } | undefined;

/** For leaving in ways other than following a link, such as signing out. */
export const leaving = {
  /** Whether something would be lost. */
  losesWork: () => current?.question() !== undefined,
  /** Asks if something would be lost. */
  ask: async () => {
    const question = current?.question();
    return question ? confirm(question) : true;
  },
  /** Gives up what would be lost, so nothing is asked again. */
  giveUp: () => current?.onLeave(),
};

/**
 * Asks before the user leaves and loses something. Reloading or closing the page shows the browser's own
 * question. React Router supports one guard at a time, so everything on a page has to share it.
 */
export function useLeaveGuard(question: QuestionBeforeLeaving, onLeave: (path?: string) => void): void {
  const latest = useRef({ question, onLeave });
  useLayoutEffect(() => {
    latest.current = { question, onLeave };
  });

  useEffect(() => {
    const guard: typeof current = {
      question: (path) => latest.current.question(path),
      onLeave: (path) => latest.current.onLeave(path),
    };
    current = guard;
    const warn = (event: BeforeUnloadEvent) => {
      if (guard.question()) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      if (current === guard) current = undefined;
    };
  }, []);

  const blocker = useBlocker(
    useCallback(({ nextLocation }) => latest.current.question(nextLocation.pathname) !== undefined, []),
  );
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    const path = blocker.location.pathname;
    let outdated = false;
    // The reason can have gone in the meantime, for example because the work has finished.
    const asked = latest.current.question(path);
    void (asked ? confirm(asked) : Promise.resolve(true)).then((yes) => {
      if (outdated) return;
      if (!yes) return blocker.reset();
      latest.current.onLeave(path);
      blocker.proceed();
    });
    return () => {
      outdated = true;
    };
  }, [blocker]);
}
