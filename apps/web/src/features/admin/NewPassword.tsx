import type { NewPasswordResult } from '@batch-id/contracts';
import { useState } from 'react';
import { Button } from '../../components/Button.tsx';
import { Icon } from '../../components/Icon.tsx';

/** What to send to someone who signs in with a password. The password cannot be shown again. */
export function NewPassword({ result, onClose }: { result: NewPasswordResult; onClose: () => void }) {
  const [copied, setCopied] = useState<'yes' | 'failed'>();
  const { user, password } = result;
  const address = `${window.location.origin}/sign-in`;
  const copy = () =>
    navigator.clipboard.writeText(`Sign in to Batch ID: ${address}\nEmail: ${user.email}\nPassword: ${password}`).then(
      () => setCopied('yes'),
      () => setCopied('failed'),
    );
  return (
    <div role="status" className="animate-enter rounded-panel bg-butter p-6">
      <p className="font-semibold">Send this to the user now. The password is shown only once.</p>
      <dl className="mt-4 grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt>Address</dt>
        <dd className="font-semibold break-all">{address}</dd>
        <dt>Email</dt>
        <dd className="font-semibold break-all">{user.email}</dd>
        <dt>Password</dt>
        <dd className="font-mono text-lg font-semibold">{password}</dd>
      </dl>
      <p className="mt-4 text-sm">They can choose their own password on the Account page.</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Button look="inverse" onClick={() => void copy()}>
          <Icon name={copied === 'yes' ? 'check' : 'copy'} />
          {copied === 'yes' ? 'Copied' : 'Copy all'}
        </Button>
        <Button look="inverse" onClick={onClose}>
          Done
        </Button>
      </div>
      {copied === 'failed' && <p className="mt-3 text-sm">Copying is blocked in this browser. Select the text and copy it by hand.</p>}
    </div>
  );
}
