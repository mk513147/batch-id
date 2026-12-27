import { useQuery } from '@tanstack/react-query';
import { Button } from '../components/Button.tsx';
import { ContactLink } from '../components/ContactLink.tsx';
import { authOptionsQuery } from '../features/auth/auth-api.ts';

export function SuspendedPage({ onSignOut, signingOut }: { onSignOut: () => void; signingOut: boolean }) {
  const contact = useQuery(authOptionsQuery).data?.contactUrl;
  return (
    <main className="page flex min-h-dvh animate-enter flex-col items-start justify-center py-16">
      <h1 className="text-title font-bold">Your account is suspended</h1>
      <p className="mt-4 max-w-prose text-lg text-graphite">
        You cannot use Batch ID at the moment.
        {contact && (
          <>
            {' '}
            If you think this is a mistake, write to <ContactLink url={contact} />.
          </>
        )}
      </p>
      <Button className="mt-8" busy={signingOut && 'Signing out…'} onClick={onSignOut}>
        Sign out
      </Button>
    </main>
  );
}
