import type { Plan } from '@batch-id/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { TextField } from '../../components/TextField.tsx';
import { ADMIN_KEY, createUser } from './admin-api.ts';
import { NewPassword } from './NewPassword.tsx';

/** Creates an account for someone without a Google account. */
export function AddUser({ plans }: { plans: Plan[] }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: createUser,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ADMIN_KEY }),
  });
  const close = () => {
    create.reset();
    setOpen(false);
  };

  if (create.data) return <NewPassword result={create.data} onClose={close} />;
  if (!open) {
    return (
      <Button look="quiet" onClick={() => setOpen(true)}>
        Add a user
      </Button>
    );
  }
  return (
    <form
      aria-label="Add a user"
      className="animate-enter rounded-panel bg-mist p-6"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        create.mutate({ email: String(data.get('new-email')), planId: String(data.get('new-plan')) });
      }}
    >
      <p className="max-w-prose text-pretty">
        For people without a Google account. You get a password to send them. Everyone else can sign in with Google by themselves.
      </p>
      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <TextField label="Email address" name="new-email" type="email" autoComplete="off" autoFocus />
        <div>
          <label htmlFor="new-plan" className="block font-semibold">
            Plan
          </label>
          <select id="new-plan" name="new-plan" className="field mt-2">
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name}, {plan.maxImagesPerPeriod.toLocaleString()} photos a month
              </option>
            ))}
          </select>
        </div>
      </div>
      {create.error && (
        <div className="mt-5">
          <ErrorNotice error={create.error} />
        </div>
      )}
      <div className="mt-6 flex flex-wrap gap-3">
        <Button type="submit" busy={create.isPending && 'Creating the account…'}>
          Create account
        </Button>
        <Button look="inverse" disabled={create.isPending} onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
