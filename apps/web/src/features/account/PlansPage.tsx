import type { Plan } from '@batch-id/contracts';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, buttonClass } from '../../components/Button.tsx';
import { Choice } from '../../components/Choice.tsx';
import { ContactLink } from '../../components/ContactLink.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Icon } from '../../components/Icon.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
import { confirm } from '../../lib/confirm.ts';
import { formatBytes, formatDays } from '../../lib/format.ts';
import { authOptionsQuery } from '../auth/auth-api.ts';
import { accountQuery, choosePlan, plansQuery } from './account-api.ts';
import { formatPrice, likelyCurrency, upgradeLink, yearlySaving, type Currency, type Period } from './pricing.ts';

const PERIODS = [
  ['year', 'Yearly'],
  ['month', 'Monthly'],
] as const;
const CURRENCIES = [
  ['inr', '₹ INR'],
  ['usd', '$ USD'],
] as const;

function planDetails(plan: Plan): [string, string][] {
  return [
    ['Photos per month', plan.maxImagesPerPeriod.toLocaleString()],
    ['Photos per batch', plan.maxImagesPerBatch.toLocaleString()],
    ['New backgrounds', plan.maxBackgroundsPerPeriod === null ? 'All photos' : `${plan.maxBackgroundsPerPeriod} per month`],
    ['Background colours', plan.fullBackgrounds ? 'Any, transparent' : 'White'],
    ['Improved cutouts', plan.fullBackgrounds ? 'Yes' : 'No'],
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
  const contactUrl = useQuery(authOptionsQuery).data?.contactUrl;
  const [period, setPeriod] = useState<Period>('year');
  const [currency, setCurrency] = useState<Currency>(likelyCurrency);
  const choose = useMutation({
    mutationFn: choosePlan,
    onSuccess: (updated) => queryClient.setQueryData(accountQuery.queryKey, updated),
  });
  const askToSwitch = async (plan: Plan) => {
    const sure = await confirm({
      title: `Switch to the ${plan.name} plan?`,
      text: `You leave the ${account.plan.name} plan at once and cannot switch back yourself. You can then save ${plan.maxImagesPerPeriod.toLocaleString()} photos a month, up to ${plan.maxImagesPerBatch} in a batch.`,
      yes: 'Switch plan',
      danger: true,
    });
    if (sure) choose.mutate(plan.id);
  };

  return (
    <>
      <PageHeader title="Plans" text="All plans use the same face alignment." />
      <div className="mt-6 flex flex-wrap gap-3">
        <Choice label="Payment" options={PERIODS} value={period} onChange={setPeriod} />
        <Choice label="Currency" options={CURRENCIES} value={currency} onChange={setCurrency} />
      </div>
      {choose.error && (
        <div className="mt-6">
          <ErrorNotice error={choose.error} />
        </div>
      )}
      <ul className="mt-6 grid gap-4 lg:grid-cols-3">
        {plans.map((plan) => {
          const current = plan.id === account.plan.id;
          const prices = plan.prices[currency];
          const price = formatPrice(prices[period], currency);
          const saving = yearlySaving(prices);
          const request = `Hello, I would like the ${plan.name} plan of Batch ID, paid ${period === 'year' ? 'yearly' : 'monthly'} (${price}).\nMy account: ${account.email}`;
          return (
            <li key={plan.id} className={`flex flex-col rounded-panel p-6 sm:p-8 ${current ? 'bg-sky' : 'bg-mist'}`}>
              <h2 className="text-xl font-bold tracking-tight">{plan.name}</h2>
              <p className="mt-6 text-6xl leading-none font-bold tracking-tight tabular-nums">{price}</p>
              <p className="mt-2 text-graphite">
                {prices[period] === 0 ? 'free of charge' : `per ${period}`}
                {period === 'year' && saving > 0 && `, ${saving}% less than monthly`}
              </p>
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
                    look="inverse"
                    className="w-full"
                    disabled={choose.isPending}
                    busy={choose.isPending && choose.variables === plan.id && 'Switching…'}
                    onClick={() => void askToSwitch(plan)}
                  >
                    Switch to {plan.name}
                  </Button>
                ) : contactUrl ? (
                  <a
                    className={buttonClass('primary', 'w-full')}
                    href={upgradeLink(contactUrl, request)}
                    {...(contactUrl.startsWith('https:') && { target: '_blank', rel: 'noopener noreferrer' })}
                  >
                    Contact us to get {plan.name}
                  </a>
                ) : (
                  <p className="text-graphite">Assigned by an administrator</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {contactUrl && (
        <p className="mt-6 max-w-prose text-pretty text-graphite">
          To get a paid plan, write to <ContactLink url={contactUrl} /> and name the plan and your account, {account.email}. We tell you
          how to pay, and then turn on the plan.
        </p>
      )}
    </>
  );
}
