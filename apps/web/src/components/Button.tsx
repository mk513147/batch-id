import type { ComponentProps } from 'react';
import { Spinner } from './Spinner.tsx';

// A button that is busy is disabled too, but keeps its colours.
const LOOKS = {
  primary: 'bg-cobalt text-white hover:bg-cobalt-deep disabled:not-aria-busy:bg-line disabled:not-aria-busy:text-graphite',
  /** For coloured backgrounds. */
  inverse: 'bg-white text-ink hover:bg-sky disabled:not-aria-busy:opacity-60',
  quiet: 'bg-mist text-ink hover:bg-sky disabled:not-aria-busy:text-edge disabled:hover:bg-mist',
  danger:
    'bg-white text-red-800 ring-1 ring-red-800/40 ring-inset hover:bg-red-50 hover:ring-red-800 disabled:not-aria-busy:opacity-50',
};
export type ButtonLook = keyof typeof LOOKS;

/** Also for links that look like buttons. */
export function buttonClass(look: ButtonLook = 'primary', className = ''): string {
  return `inline-flex min-h-12 items-center justify-center gap-2 rounded-control px-5 text-center leading-tight font-semibold transition duration-150 ease-snap active:not-disabled:scale-[0.97] disabled:not-aria-busy:cursor-not-allowed aria-busy:cursor-progress ${LOOKS[look]} ${className}`;
}

interface ButtonProps extends ComponentProps<'button'> {
  look?: ButtonLook;
  /** What is happening, such as "Saving…". While it is given, it replaces the content and the button cannot be used. */
  busy?: string | false;
}

export function Button({ look, busy, className, disabled, children, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      className={buttonClass(look, className)}
      {...props}
      disabled={disabled || Boolean(busy)}
      aria-busy={busy ? true : undefined}
    >
      {busy ? (
        <>
          <Spinner />
          {busy}
        </>
      ) : (
        children
      )}
    </button>
  );
}

/** The same for a button that looks like a link. */
export function TextButton({ busy, className = '', disabled, children, ...props }: Omit<ButtonProps, 'look'>) {
  return (
    <button
      type="button"
      className={`text-link inline-flex min-h-11 items-center gap-2 aria-busy:cursor-progress aria-busy:no-underline ${className}`}
      {...props}
      disabled={disabled || Boolean(busy)}
      aria-busy={busy ? true : undefined}
    >
      {busy ? (
        <>
          <Spinner className="size-4" />
          {busy}
        </>
      ) : (
        children
      )}
    </button>
  );
}
