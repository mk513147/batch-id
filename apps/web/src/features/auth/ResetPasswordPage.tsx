import { useMutation } from '@tanstack/react-query';
import { Navigate } from 'react-router';
import { AuthForm } from './AuthForm.tsx';
import { setPassword } from './auth-api.ts';
import { SignInCode } from './SignInCode.tsx';
import { NewPasswordField } from './fields.tsx';

export function ResetPasswordPage() {
  const mutation = useMutation({ mutationFn: setPassword });
  if (mutation.isSuccess) return <Navigate to="/dashboard" replace />;

  return (
    <SignInCode flow="recovery" fallback={{ text: 'Request a new link', to: '/forgot-password' }}>
      <h1 className="text-title font-bold">Set a new password</h1>
      <AuthForm
        submitLabel="Save password"
        busyLabel="Saving…"
        pending={mutation.isPending}
        error={mutation.error}
        onSubmit={(field) => mutation.mutate(field('password'))}
      >
        <NewPasswordField label="New password" />
      </AuthForm>
    </SignInCode>
  );
}
