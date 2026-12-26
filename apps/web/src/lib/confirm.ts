/** A question that must be answered before something is lost. */
export interface Question {
  title: string;
  text: string;
  /** Names what happens, such as "Delete photos". */
  yes: string;
  no?: string;
  danger?: boolean;
}

interface OpenQuestion extends Question {
  answer: (yes: boolean) => void;
}

let current: OpenQuestion | undefined;
const listeners = new Set<() => void>();
function show(question: OpenQuestion | undefined) {
  current = question;
  for (const listener of listeners) listener();
}

export const questions = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  get: () => current,
};

/** Asks in a dialog, which ConfirmDialog shows. A new question answers an open one with no. */
export function confirm(question: Question): Promise<boolean> {
  current?.answer(false);
  return new Promise((resolve) => {
    const open: OpenQuestion = {
      ...question,
      answer: (yes) => {
        if (current === open) show(undefined);
        resolve(yes);
      },
    };
    show(open);
  });
}
