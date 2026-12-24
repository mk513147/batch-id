import { Navigate } from 'react-router';
import { EmailLink } from './EmailLink.tsx';

export function ConfirmEmailPage() {
  return (
    // The address is confirmed as soon as the link is opened, so signing in normally also works.
    <EmailLink flow="signup" fallback={{ text: 'Try signing in', to: '/sign-in' }}>
      <Navigate to="/dashboard" replace />
    </EmailLink>
  );
}
