import { useMutation } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router';
import { AuthForm } from './AuthForm.tsx';
import { signUp } from './auth-api.ts';
import { CheckEmail } from './CheckEmail.tsx';
import { EmailField, NewPasswordField } from './fields.tsx';

export function SignUpPage() {
  const mutation = useMutation({ mutationFn: signUp });

  if (mutation.data?.status === 'signed_in') return <Navigate to="/dashboard" replace />;
  if (mutation.data) {
    return (
      <CheckEmail>
        We sent a confirmation link. Open it in this browser to finish. If you already have an account, sign in instead.
      </CheckEmail>
    );
  }

  return (
    <>
      <h1 className="text-title font-bold">Create an account</h1>
      <AuthForm
        submitLabel="Create account"
        busyLabel="Creating your account…"
        pending={mutation.isPending}
        error={mutation.error}
        onSubmit={(field) => mutation.mutate({ email: field('email'), password: field('password') })}
      >
        <EmailField />
        <NewPasswordField label="Password" />
      </AuthForm>
      <p className="mt-6 text-graphite">
        Already have an account?{' '}
        <Link className="text-link text-ink" to="/sign-in">
          Sign in
        </Link>
      </p>
    </>
  );
}
