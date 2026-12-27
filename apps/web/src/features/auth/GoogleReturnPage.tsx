import { Navigate } from 'react-router';
import { readDestination } from './destination.ts';
import { SignInCode } from './SignInCode.tsx';

/** Where the browser returns after signing in with Google. */
export function GoogleReturnPage() {
  return (
    <SignInCode flow="google" fallback={{ text: 'Back to sign in', to: '/sign-in' }}>
      <Navigate to={readDestination()} replace />
    </SignInCode>
  );
}
