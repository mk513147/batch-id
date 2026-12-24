import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { errorMessage } from '../../lib/api-client.ts';
import { accountQuery } from '../account/account-api.ts';

interface DownloadLinkProps {
  href: string;
  label?: string;
  className?: string;
  children: ReactNode;
}

/** Downloads a private file. A download cannot renew an expired session, so that happens first. */
export function DownloadLink({ href, label, className = 'text-blue-700 underline', children }: DownloadLinkProps) {
  const queryClient = useQueryClient();
  const start = useMutation({
    mutationFn: async () => {
      await queryClient.fetchQuery({ ...accountQuery, staleTime: 0 });
      const link = document.createElement('a');
      link.href = href;
      link.download = '';
      link.click();
    },
  });
  return (
    <>
      <a
        className={className}
        href={href}
        aria-label={label}
        download
        onClick={(event) => {
          event.preventDefault();
          if (!start.isPending) start.mutate();
        }}
      >
        {children}
      </a>
      {start.error && (
        <span role="alert" className="block text-red-800">
          {errorMessage(start.error)}
        </span>
      )}
    </>
  );
}
