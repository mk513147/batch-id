import type { Plan } from '@batch-id/contracts';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { formatBytes, formatDays } from '../../lib/format.ts';
import { accountQuery, choosePlan, plansQuery } from './account-api.ts';

function planDetails(plan: Plan): [string, string][] {
  return [
    ['Photos per batch', String(plan.maxImagesPerBatch)],
    ['Photos per month', String(plan.maxImagesPerPeriod)],
    ['Largest photo', formatBytes(plan.maxFileBytes)],
    ['Upload per batch', formatBytes(plan.maxUploadBytes)],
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
      <h1 className="text-2xl font-semibold">Plans</h1>
      {choose.error && (
        <div className="mt-4">
          <ErrorNotice error={choose.error} />
        </div>
      )}
      <ul className="mt-6 grid gap-4 md:grid-cols-3">
        {plans.map((plan) => (
          <li key={plan.id} className="flex flex-col rounded-lg border border-slate-300 p-4">
            <h2 className="text-xl font-semibold">{plan.name}</h2>
            <dl className="mt-3 grow space-y-1">
              {planDetails(plan).map(([term, value]) => (
                <div key={term} className="flex justify-between gap-2">
                  <dt className="text-slate-600">{term}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4">
              {plan.id === account.plan.id ? (
                <p className="font-medium text-green-800">Your current plan</p>
              ) : plan.selfService ? (
                <Button disabled={choose.isPending} onClick={() => choose.mutate(plan.id)}>
                  Switch to {plan.name}
                </Button>
              ) : (
                <p className="text-slate-600">Assigned by an administrator</p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
