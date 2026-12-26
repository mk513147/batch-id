import type { Plan } from '@batch-id/contracts';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Icon } from '../../components/Icon.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
import { formatBytes, formatDays } from '../../lib/format.ts';
import { accountQuery, choosePlan, plansQuery } from './account-api.ts';

function planDetails(plan: Plan): [string, string][] {
  return [
    ['Photos per batch', String(plan.maxImagesPerBatch)],
    ['Largest photo', formatBytes(plan.maxFileBytes)],
    ['Storage per batch', formatBytes(plan.maxUploadBytes)],
    ['Photos kept for', formatDays(plan.retentionDays)],
    ['Output', plan.outputFormats.map((format) => format.toUpperCase()).join(', ')],
  ];
}

export function PlansPage() {
  const queryClient = useQueryClient();
  const { data: plans } = useSuspenseQuery(plansQuery);
  const { data: account } = useSuspenseQuery(accountQuery);
  const choose = useMutation({
    mutationFn: choosePlan,
    onSuccess: (updated) => queryClient.setQueryData(accountQuery.queryKey, updated),
  });

  return (
    <>
      <PageHeader title="Plans" text="All plans use the same face alignment." />
      {choose.error && (
        <div className="mt-6">
          <ErrorNotice error={choose.error} />
        </div>
      )}
      <ul className="mt-8 grid gap-4 lg:grid-cols-3">
        {plans.map((plan) => {
          const current = plan.id === account.plan.id;
          return (
            <li key={plan.id} className={`flex flex-col rounded-panel p-6 sm:p-8 ${current ? 'bg-sky' : 'bg-mist'}`}>
              <h2 className="text-xl font-bold tracking-tight">{plan.name}</h2>
              <p className="mt-6 text-6xl leading-none font-bold tracking-[-0.045em] tabular-nums">
                {plan.maxImagesPerPeriod.toLocaleString()}
              </p>
              <p className="mt-2 text-graphite">photos per month</p>
              <dl className="mt-8 grow border-t border-ink/15">
                {planDetails(plan).map(([term, value]) => (
                  <div key={term} className="flex justify-between gap-3 border-b border-ink/15 py-2.5">
                    <dt className="text-graphite">{term}</dt>
                    <dd className="text-right font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-6 flex min-h-12 items-center">
                {current ? (
                  <p className="flex items-center gap-2 font-semibold">
                    <Icon name="check" className="size-5 text-cobalt" />
                    <span>Your current plan</span>
                  </p>
                ) : plan.selfService ? (
                  <Button
                    className="w-full"
                    disabled={choose.isPending}
                    busy={choose.isPending && choose.variables === plan.id && 'Switching…'}
                    onClick={() => choose.mutate(plan.id)}
                  >
                    Switch to {plan.name}
                  </Button>
                ) : (
                  <p className="text-graphite">Assigned by an administrator</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
