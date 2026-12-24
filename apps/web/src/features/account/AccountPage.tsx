import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { formatDays } from '../../lib/format.ts';
import { AuthForm } from '../auth/AuthForm.tsx';
import { setPassword } from '../auth/auth-api.ts';
import { NewPasswordField } from '../auth/fields.tsx';
import { accountQuery } from './account-api.ts';

export function AccountPage() {
  const { email, plan } = useSuspenseQuery(accountQuery).data;
  const change = useMutation({ mutationFn: setPassword });
  return (
    <div className="max-w-xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Account</h1>
        <p className="mt-1 break-all text-slate-600">{email}</p>
      </div>
      <section className="space-y-2" aria-labelledby="retention-heading">
        <h2 id="retention-heading" className="text-xl font-semibold">
          How long photos are kept
        </h2>
        <p>
          On the {plan.name} plan, a batch is deleted {formatDays(plan.retentionDays)} after you create it: originals, previews and
          final photos. You can delete a batch sooner on its page.
        </p>
        <p className="text-slate-600">
          Afterwards, only the date, photo size and number of photos remain in your history. Changing plans affects new batches only.
        </p>
        <Link className="inline-block text-blue-700 underline" to="/plans">
          Compare plans
        </Link>
      </section>
      <section aria-labelledby="password-heading">
        <h2 id="password-heading" className="text-xl font-semibold">
          Change password
        </h2>
        {change.isSuccess ? (
          <p role="status" className="mt-4 text-green-800">
            Your password was changed.
          </p>
        ) : (
          <AuthForm
            submitLabel="Save password"
            pending={change.isPending}
            error={change.error}
            onSubmit={(field) => change.mutate(field('password'))}
          >
            <NewPasswordField label="New password" />
          </AuthForm>
        )}
      </section>
    </div>
  );
}
