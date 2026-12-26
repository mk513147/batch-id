import type { LinkFlow } from '@batch-id/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { buttonClass } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { ApiClientError } from '../../lib/api-client.ts';
import { completeLink } from './auth-api.ts';

interface EmailLinkProps {
  flow: LinkFlow;
  /** What to do when the link cannot be used. */
  fallback: { text: string; to: string };
  children: ReactNode;
}

/** Signs the user in with the one-time code from an emailed link, then shows its children. */
export function EmailLink({ flow, fallback, children }: EmailLinkProps) {
  const [params] = useSearchParams();
  const code = params.get('code');
  // A query rather than an effect, because the code works once and queries are never sent twice.
  const link = useQuery({
    queryKey: ['email-link', flow, code],
    queryFn: () => completeLink(flow, code ?? ''),
    enabled: code !== null,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  if (link.isSuccess) return children;
  if (code !== null && !link.error) return <Loading>Checking your link…</Loading>;
  return (
    <>
      <h1 className="mb-6 text-title font-bold">This link did not work</h1>
      <ErrorNotice
        error={link.error ?? new ApiClientError('LINK_EXPIRED', 'This link has expired or was already used.')}
      />
      <Link className={buttonClass('quiet', 'mt-6 self-start')} to={fallback.to}>
        {fallback.text}
      </Link>
    </>
  );
}
