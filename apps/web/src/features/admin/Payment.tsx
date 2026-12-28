import type { AdminUser } from '@batch-id/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { TextButton } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { formatDate, formatDays } from '../../lib/format.ts';
import { addMonths, daysUntil, today } from '../../lib/paid-days.ts';
import { recordPayment } from './admin-api.ts';

function Status({ paidUntil }: { paidUntil: string | null }) {
  if (paidUntil === null) return <span className="font-semibold text-amber-800">Not paid</span>;
  const days = daysUntil(paidUntil);
  if (days < 0) return <span className="font-semibold text-red-800">Paid time ended {formatDays(-days)} ago</span>;
  return (
    <>
      <span className="font-semibold text-green-800">Paid, {days === 0 ? 'last day today' : `${formatDays(days)} left`}</span>
      <span className="text-graphite"> (until {formatDate(paidUntil)})</span>
    </>
  );
}

interface PaymentProps {
  user: AdminUser;
  /** Only on a paid plan. After it has ended, a plan has to be chosen first. */
  canRecord: boolean;
  onRecorded: () => Promise<unknown>;
}

/** Whether a user has paid, and a form to record it. Payments are arranged outside the application. */
export function Payment({ user, canRecord, onRecorded }: PaymentProps) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const record = useMutation({
    mutationFn: recordPayment,
    onSuccess: async () => {
      await onRecorded();
      setOpen(false);
    },
  });
  // Paying early adds to the time that is left.
  const from = user.paidUntil && daysUntil(user.paidUntil) > 0 ? user.paidUntil : today();
  const save = (paidUntil: string | null) => record.mutate({ userId: user.id, paidUntil });
  return (
    <div className="text-sm">
      <p className="flex flex-wrap items-center gap-x-4">
        <span>
          <Status paidUntil={user.paidUntil} />
        </span>
        {canRecord && !open && (
          <TextButton
            aria-label={`Record a payment of ${user.email}`}
            onClick={() => {
              setDate(addMonths(from, 1));
              setOpen(true);
            }}
          >
            Record payment
          </TextButton>
        )}
      </p>
      {canRecord && open && (
        <form
          aria-label={`Payment of ${user.email}`}
          className="mt-2 animate-enter rounded-control bg-mist p-4"
          onSubmit={(event) => {
            event.preventDefault();
            save(date);
          }}
        >
          <label className="block font-semibold">
            Paid until
            <input type="date" required min={today()} className="field mt-1" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-x-5">
            <TextButton onClick={() => setDate(addMonths(from, 1))}>Add 1 month</TextButton>
            <TextButton onClick={() => setDate(addMonths(from, 12))}>Add 1 year</TextButton>
          </div>
          <p className="pb-2 text-pretty text-graphite">After this day, the user moves to the Free plan. While marked as not paid, the plan has no end.</p>
          <div className="flex flex-wrap gap-x-5 border-t border-line">
            <TextButton type="submit" busy={record.isPending && 'Saving…'}>
              Save
            </TextButton>
            {user.paidUntil && (
              <TextButton disabled={record.isPending} onClick={() => save(null)}>
                Mark as not paid
              </TextButton>
            )}
            <TextButton disabled={record.isPending} onClick={() => setOpen(false)}>
              Cancel
            </TextButton>
          </div>
          {record.error && <ErrorNotice error={record.error} />}
        </form>
      )}
    </div>
  );
}
