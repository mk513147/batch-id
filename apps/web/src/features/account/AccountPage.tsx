import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageHeader } from '../../components/PageHeader.tsx';
import { Section } from '../../components/Section.tsx';
import { formatDays } from '../../lib/format.ts';
import { AuthForm } from '../auth/AuthForm.tsx';
import { setPassword } from '../auth/auth-api.ts';
import { NewPasswordField } from '../auth/fields.tsx';
import { accountQuery } from './account-api.ts';

export function AccountPage() {
  const { email, plan, hasPassword } = useSuspenseQuery(accountQuery).data;
  const change = useMutation({ mutationFn: setPassword });
  return (
    <>
      <PageHeader title="Account" text={<span className="break-all">{email}</span>} />
      <div className="mt-10">
        <Section id="retention-heading" title="How long photos are kept">
          <p>
            On the {plan.name} plan, a batch is deleted {formatDays(plan.retentionDays)} after you create it. You can delete it sooner
            on its page.
          </p>
          <p className="mt-3">
            Your originals stay on your computer. We store only the finished photos, each with its file name, crop and warnings, and a
            fingerprint that recognises the original when you choose it again. The fingerprint cannot be turned back into a photo.
          </p>
          <p className="mt-3 text-graphite">
            Afterwards, only the date, photo size and number of photos remain in your history. Changing plans affects new batches only.
          </p>
          <Link className="text-link mt-3 inline-flex min-h-11 items-center" to="/plans">
            Compare plans
          </Link>
        </Section>
        <Section id="cookies-heading" title="Cookies">
          <p>
            Batch ID uses cookies to keep you signed in, and one more that holds a random number for this browser. It stays after you
            sign out.
          </p>
          <p className="mt-3">
            We use that number only for the Free plan: Free accounts used in the same browser share one monthly allowance. There are no
            cookies for advertising or for following you on other websites.
          </p>
          <Link className="text-link mt-3 inline-flex min-h-11 items-center" to="/privacy">
            Privacy policy
          </Link>
        </Section>
        {hasPassword && (
          <Section id="password-heading" title="Change password">
            {change.isSuccess ? (
              <p role="status" className="animate-enter font-semibold text-green-800">
                Your password was changed.
              </p>
            ) : (
              <div className="max-w-sm *:mt-0">
                <AuthForm
                  submitLabel="Save password"
                  busyLabel="Saving…"
                  pending={change.isPending}
                  error={change.error}
                  onSubmit={(field) => change.mutate(field('password'))}
                >
                  <NewPasswordField label="New password" />
                </AuthForm>
              </div>
            )}
          </Section>
        )}
      </div>
    </>
  );
}
