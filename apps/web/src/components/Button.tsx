import type { ComponentProps } from 'react';

const LOOKS = {
  primary: 'bg-cobalt text-white hover:bg-cobalt-deep disabled:bg-line disabled:text-graphite',
  /** For coloured backgrounds. */
  inverse: 'bg-white text-ink hover:bg-sky disabled:opacity-60',
  quiet: 'bg-mist text-ink hover:bg-sky disabled:text-edge disabled:hover:bg-mist',
  danger: 'bg-white text-red-800 ring-1 ring-red-800/40 ring-inset hover:bg-red-50 hover:ring-red-800 disabled:opacity-50',
};
export type ButtonLook = keyof typeof LOOKS;

/** Also for links that look like buttons. */
export function buttonClass(look: ButtonLook = 'primary', className = ''): string {
  return `inline-flex min-h-12 items-center justify-center gap-2 rounded-control px-5 text-center leading-tight font-semibold transition duration-150 ease-snap active:not-disabled:scale-[0.97] disabled:cursor-not-allowed ${LOOKS[look]} ${className}`;
}

export function Button({ look, className, ...props }: ComponentProps<'button'> & { look?: ButtonLook }) {
  return <button type="button" className={buttonClass(look, className)} {...props} />;
}
