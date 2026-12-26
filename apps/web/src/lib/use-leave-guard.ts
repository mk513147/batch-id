import { useEffect, useEffectEvent } from 'react';
import { useBlocker } from 'react-router';
import { confirm, type Question } from './confirm.ts';

/** While `active`, asks before the user leaves the page. Reloading or closing it shows the browser's own question. */
export function useLeaveGuard(active: boolean, question: Question, onLeave?: () => void): void {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);

  const blocker = useBlocker(active);
  const ask = useEffectEvent(() => confirm(question));
  const leave = useEffectEvent(() => onLeave?.());
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    let outdated = false;
    void ask().then((yes) => {
      if (outdated) return;
      if (!yes) return blocker.reset();
      leave();
      blocker.proceed();
    });
    return () => {
      outdated = true;
    };
  }, [blocker]);
}
