import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  text?: ReactNode;
  /** What to do here, at the end of the row. */
  children?: ReactNode;
}

export function PageHeader({ title, text, children }: PageHeaderProps) {
  return (
    <div className="flex animate-enter flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="min-w-0">
        <h1 className="text-title font-bold break-words">{title}</h1>
        {text && <div className="mt-3 text-lg break-words text-graphite">{text}</div>}
      </div>
      {children}
    </div>
  );
}
