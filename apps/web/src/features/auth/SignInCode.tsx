import type { LinkFlow } from '@batch-id/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { buttonClass } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { ApiClientError } from '../../lib/api-client.ts';
import { completeLink } from './auth-api.ts';

const EMAIL_LINK = {
  loading: 'Checking your link…',
  title: 'This link did not work',
  unusable: 'This link has expired or was already used.',
};
const TEXTS: Record<LinkFlow, typeof EMAIL_LINK> = {
  signup: EMAIL_LINK,
  recovery: EMAIL_LINK,
  google: {
    loading: 'Signing you in…',
    title: 'You are not signed in',
    unusable: 'Signing in with Google was cancelled or did not finish. Please try again.',
  },
};

interface SignInCodeProps {
  flow: LinkFlow;
  /** What to do when the code cannot be used. */
  fallback: { text: string; to: string };
  children: ReactNode;
}

/** Signs the user in with the one-time code in the page's address, then shows its children. */
export function SignInCode({ flow, fallback, children }: SignInCodeProps) {
  const [params] = useSearchParams();
  const code = params.get('code');
  const texts = TEXTS[flow];
  // A query rather than an effect, because the code works once and queries are never sent twice.
  const link = useQuery({
    queryKey: ['sign-in-code', flow, code],
    queryFn: () => completeLink(flow, code ?? ''),
    enabled: code !== null,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  if (link.isSuccess) return children;
  if (code !== null && !link.error) return <Loading>{texts.loading}</Loading>;
  // The API speaks of links, which mean nothing to someone who came from Google.
  const showable = link.error && !(flow === 'google' && link.error instanceof ApiClientError && link.error.code.startsWith('LINK_'));
  return (
    <>
      <h1 className="mb-6 text-title font-bold">{texts.title}</h1>
      <ErrorNotice error={showable ? link.error : new ApiClientError('LINK_EXPIRED', texts.unusable)} />
      <Link className={buttonClass('quiet', 'mt-6 self-start')} to={fallback.to}>
        {fallback.text}
      </Link>
    </>
  );
}
