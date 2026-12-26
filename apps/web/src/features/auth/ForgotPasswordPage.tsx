import { useMutation } from '@tanstack/react-query';
import { AuthForm } from './AuthForm.tsx';
import { sendRecoveryEmail } from './auth-api.ts';
import { CheckEmail } from './CheckEmail.tsx';
import { EmailField } from './fields.tsx';

export function ForgotPasswordPage() {
  const mutation = useMutation({ mutationFn: sendRecoveryEmail });

  if (mutation.isSuccess) {
    return (
      <CheckEmail>
        If that address has an account, we sent it a link to set a new password. Open it in this browser.
      </CheckEmail>
    );
  }

  return (
    <>
      <h1 className="text-title font-bold">Reset your password</h1>
      <AuthForm
        submitLabel="Send link"
        busyLabel="Sending…"
        pending={mutation.isPending}
        error={mutation.error}
        onSubmit={(field) => mutation.mutate(field('email'))}
      >
        <EmailField />
      </AuthForm>
    </>
  );
}
