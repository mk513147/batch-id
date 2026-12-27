import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { authOptionsQuery } from './auth-api.ts';

/** How to get help while nobody can be sent an email. Shows nothing if there is no way to contact us. */
export function ContactNote({ question, children }: { question: string; children: ReactNode }) {
  const { data } = useQuery(authOptionsQuery);
  if (!data?.contactUrl || data.emailEnabled) return null;
  // Only a web page opens beside this one. The others open a mail or phone app.
  const newTab = data.contactUrl.startsWith('https:') && { target: '_blank', rel: 'noopener noreferrer' };
  return (
    <p className="mt-6 animate-enter rounded-panel bg-mist px-5 py-4 text-pretty text-graphite">
      <span className="font-semibold text-ink">{question}</span>{' '}
      <a className="text-link text-ink" href={data.contactUrl} {...newTab}>
        Contact us
      </a>{' '}
      {children}
    </p>
  );
}
