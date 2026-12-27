import { Navigate } from 'react-router';
import { SignInCode } from './SignInCode.tsx';

export function ConfirmEmailPage() {
  return (
    // The address is confirmed as soon as the link is opened, so signing in normally also works.
    <SignInCode flow="signup" fallback={{ text: 'Try signing in', to: '/sign-in' }}>
      <Navigate to="/dashboard" replace />
    </SignInCode>
  );
}
