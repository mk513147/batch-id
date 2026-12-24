import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router';
import { TextField } from '../../components/TextField.tsx';
import { AuthForm } from './AuthForm.tsx';
import { signIn } from './auth-api.ts';
import { EmailField } from './fields.tsx';

export function SignInPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: signIn,
    onSuccess: () => {
      // Drops anything loaded for a previous user.
      queryClient.clear();
      const from: unknown = location.state?.from;
      navigate(typeof from === 'string' ? from : '/dashboard', { replace: true });
    },
  });

  return (
    <>
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <AuthForm
        submitLabel="Sign in"
        pending={mutation.isPending}
        error={mutation.error}
        onSubmit={(field) => mutation.mutate({ email: field('email'), password: field('password') })}
      >
        <EmailField />
        <TextField label="Password" name="password" type="password" autoComplete="current-password" />
      </AuthForm>
      <p className="mt-4 flex justify-between">
        <Link className="text-blue-700 underline" to="/sign-up">
          Create an account
        </Link>
        <Link className="text-blue-700 underline" to="/forgot-password">
          Forgot password?
        </Link>
      </p>
    </>
  );
}
