import { photosLeft } from '@batch-id/contracts';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageHeader } from '../../components/PageHeader.tsx';
import { formatDate, formatDays } from '../../lib/format.ts';
import { daysUntil } from '../../lib/paid-days.ts';
import { RecentBatches } from '../batches/RecentBatches.tsx';
import { NewBatchButton } from '../uploads/NewBatchButton.tsx';
import { accountQuery } from './account-api.ts';
import { QuotaGrid } from './QuotaGrid.tsx';

export function DashboardPage() {
  const account = useSuspenseQuery(accountQuery).data;
  const { plan, paidUntil, usage } = account;
  const available = Math.max(0, photosLeft(account));

  return (
    <>
      <PageHeader title="Dashboard" />
      <div className="mt-8 grid gap-4 lg:grid-cols-12">
        <section
          className="flex min-h-64 flex-col justify-between gap-10 rounded-panel bg-cobalt p-6 text-white sm:p-8 lg:col-span-5"
          aria-labelledby="start-heading"
        >
          <div>
            <h2 id="start-heading" className="text-3xl leading-tight font-bold tracking-tight">
              Start a new batch
            </h2>
            <p className="mt-3 max-w-sm text-pretty">
              Add up to {plan.maxImagesPerBatch} photos or a ZIP file. All of them get the same size and eye line.
            </p>
          </div>
          <NewBatchButton look="inverse" />
        </section>

        <section className="flex flex-col justify-between gap-8 rounded-panel bg-sky p-6 sm:p-8 lg:col-span-7" aria-labelledby="quota-heading">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
            <h2 id="quota-heading" className="font-semibold">
              Photos this month
            </h2>
            <p>Resets on {formatDate(usage.periodEnd)}</p>
          </div>
          <div>
            <p className="text-figure font-bold tabular-nums">{available} left</p>
            <p className="mt-3">
              {usage.used} of {plan.maxImagesPerPeriod} used
              {usage.reserved > 0 && `, ${usage.reserved} being saved`}
            </p>
            {plan.maxBackgroundsPerPeriod !== null && (
              <p className="mt-1">
                {Math.min(usage.backgrounds, plan.maxBackgroundsPerPeriod)} of {plan.maxBackgroundsPerPeriod} new backgrounds used
              </p>
            )}
            {usage.usedByOthers > 0 && (
              <p className="mt-2 max-w-prose text-pretty">
                {usage.usedByOthers} more used by other {plan.name} accounts in this browser. They share one allowance with yours.
              </p>
            )}
          </div>
          <QuotaGrid used={usage.used + usage.usedByOthers} reserved={usage.reserved} max={plan.maxImagesPerPeriod} />
        </section>

        <section
          className="flex flex-wrap items-center gap-x-8 gap-y-1 rounded-panel bg-mist px-6 py-4 sm:px-8 lg:col-span-12"
          aria-labelledby="plan-heading"
        >
          <h2 id="plan-heading" className="text-xl font-bold tracking-tight">
            {plan.name} plan
          </h2>
          <p className="grow text-graphite">
            Up to {plan.maxImagesPerBatch} photos per batch, kept for {formatDays(plan.retentionDays)}
            {paidUntil && !plan.selfService && `. Paid until ${formatDate(paidUntil)}`}
            {paidUntil && plan.selfService && daysUntil(paidUntil) < 0 && `. Your paid plan ended after ${formatDate(paidUntil)}`}
          </p>
          <Link className="text-link inline-flex min-h-11 items-center" to="/plans">
            Compare plans
          </Link>
        </section>
      </div>
      <RecentBatches />
    </>
  );
}
