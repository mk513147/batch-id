import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { buttonClass } from '../../components/Button.tsx';
import { Loading } from '../../components/Loading.tsx';
import { AuthForm } from './AuthForm.tsx';
import { authOptionsQuery, sendRecoveryEmail } from './auth-api.ts';
import { CheckEmail } from './CheckEmail.tsx';
import { ContactNote } from './ContactNote.tsx';
import { EmailField } from './fields.tsx';

export function ForgotPasswordPage() {
  const mutation = useMutation({ mutationFn: sendRecoveryEmail });
  const options = useQuery(authOptionsQuery);

  if (mutation.isSuccess) {
    return (
      <CheckEmail>
        If that address has an account, we sent it a link to set a new password. Open it in this browser.
      </CheckEmail>
    );
  }

  if (options.isPending) return <Loading>Loading…</Loading>;
  if (options.data && !options.data.emailEnabled) {
    return (
      <>
        <h1 className="text-title font-bold">Reset your password</h1>
        <p className="mt-5 text-lg text-graphite">
          If your account uses Google, sign in with Google. It has no password here.
        </p>
        <ContactNote question="Do you sign in with a password?">and we will give you a new one.</ContactNote>
        <Link className={buttonClass('quiet', 'mt-8 self-start')} to="/sign-in">
          Go to sign in
        </Link>
      </>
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
