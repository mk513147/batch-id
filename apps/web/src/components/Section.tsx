import type { ReactNode } from 'react';

/** A heading in the left columns of the grid, with its content to the right. */
export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-6 gap-y-4 border-t border-line py-8 md:grid-cols-12 md:py-10" aria-labelledby={id}>
      <h2 id={id} className="text-xl font-bold tracking-tight md:col-span-4">
        {title}
      </h2>
      <div className="max-w-prose md:col-span-7">{children}</div>
    </section>
  );
}
