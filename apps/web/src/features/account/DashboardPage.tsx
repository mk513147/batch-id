import { useSuspenseQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { formatDate, formatDays } from '../../lib/format.ts';
import { RecentBatches } from '../batches/RecentBatches.tsx';
import { NewBatchButton } from '../uploads/NewBatchButton.tsx';
import { accountQuery } from './account-api.ts';

export function DashboardPage() {
  const { plan, usage } = useSuspenseQuery(accountQuery).data;
  const available = Math.max(0, plan.maxImagesPerPeriod - usage.used - usage.reserved);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <NewBatchButton />
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <section className="rounded-lg border border-slate-300 p-4" aria-labelledby="quota-heading">
          <h2 id="quota-heading" className="font-medium">
            Photos this month
          </h2>
          <p className="mt-2 text-3xl font-semibold">{available} left</p>
          <p className="mt-1 text-slate-600">
            {usage.used} of {plan.maxImagesPerPeriod} used
            {usage.reserved > 0 && `, ${usage.reserved} uploading`}
          </p>
          <progress
            className="mt-3 h-2 w-full appearance-none overflow-hidden rounded bg-slate-200 [&::-moz-progress-bar]:bg-blue-700 [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:bg-blue-700"
            aria-label="Monthly photos used"
            value={Math.min(usage.used, plan.maxImagesPerPeriod)}
            max={plan.maxImagesPerPeriod}
          />
          <p className="mt-1 text-sm text-slate-600">Resets on {formatDate(usage.periodEnd)}</p>
        </section>
        <section className="rounded-lg border border-slate-300 p-4" aria-labelledby="plan-heading">
          <h2 id="plan-heading" className="font-medium">
            Your plan
          </h2>
          <p className="mt-2 text-3xl font-semibold">{plan.name}</p>
          <p className="mt-1 text-slate-600">
            Up to {plan.maxImagesPerBatch} photos per batch, kept for {formatDays(plan.retentionDays)}
          </p>
          <Link className="mt-3 inline-block text-blue-700 underline" to="/plans">
            Compare plans
          </Link>
        </section>
      </div>
      <RecentBatches />
    </>
  );
}
