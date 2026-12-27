import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { openPage } from '../../lib/open-page.ts';
import { startGoogleSignIn } from './auth-api.ts';
import { destinationOf, saveDestination } from './destination.ts';

/** Signs in with a Google account, and creates the Batch ID account on first use. */
export function GoogleButton() {
  const { state } = useLocation();
  const start = useMutation({
    mutationFn: startGoogleSignIn,
    onSuccess: ({ url }) => {
      saveDestination(destinationOf(state));
      openPage(url);
    },
  });
  // The browser may show this page again as it was when someone goes back, with the button still waiting.
  const { reset } = start;
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [reset]);

  return (
    <div className="mt-8 space-y-5">
      {start.error && <ErrorNotice error={start.error} />}
      {/* Stays busy after the answer, until Google's page is here. */}
      <Button
        look="quiet"
        className="w-full"
        busy={(start.isPending || start.isSuccess) && 'Opening Google…'}
        onClick={() => start.mutate()}
      >
        <GoogleLogo />
        Continue with Google
      </Button>
    </div>
  );
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="size-5 shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** Separates it from signing in with a password. */
export function OrDivider() {
  return (
    <p className="mt-8 flex items-center gap-4 text-sm text-graphite before:h-px before:grow before:bg-line after:h-px after:grow after:bg-line">
      or with a password
    </p>
  );
}
