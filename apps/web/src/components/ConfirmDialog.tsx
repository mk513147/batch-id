import { useEffect, useRef, useSyncExternalStore } from 'react';
import { questions } from '../lib/confirm.ts';
import { Button } from './Button.tsx';

/** Shows the questions asked with `confirm`. Escape and a click outside mean no. */
export function ConfirmDialog() {
  const question = useSyncExternalStore(questions.subscribe, questions.get);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!question || !element) return;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [question]);

  if (!question) return null;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="question-title"
      aria-describedby="question-text"
      className="m-auto w-[min(30rem,calc(100%-2rem))] animate-pop rounded-panel bg-white p-6 text-ink shadow-2xl sm:p-8"
      onCancel={(event) => {
        event.preventDefault();
        question.answer(false);
      }}
      onClick={(event) => {
        // Only the backdrop reports the dialog itself with a point outside its box.
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
        if (!inside) question.answer(false);
      }}
    >
      <h2 id="question-title" className="text-2xl leading-tight font-bold tracking-tight">
        {question.title}
      </h2>
      <p id="question-text" className="mt-3 text-graphite">
        {question.text}
      </p>
      <div className="mt-7 flex flex-wrap justify-end gap-3">
        <Button look="quiet" autoFocus onClick={() => question.answer(false)}>
          {question.no ?? 'Cancel'}
        </Button>
        <Button look={question.danger ? 'danger' : 'primary'} onClick={() => question.answer(true)}>
          {question.yes}
        </Button>
      </div>
    </dialog>
  );
}
