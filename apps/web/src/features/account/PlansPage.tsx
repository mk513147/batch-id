import type { Plan } from '@batch-id/contracts';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/Button.tsx';
import { Choice } from '../../components/Choice.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Icon } from '../../components/Icon.tsx';
import { confirm } from '../../lib/confirm.ts';
import { formatBytes, formatDate, formatDays } from '../../lib/format.ts';
import { openPage } from '../../lib/open-page.ts';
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
    ['Colour for each photo', plan.singleBackgrounds ? 'Yes' : 'No'],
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

  /** Not a link, which would show the address before it is clicked. */
  const contact = (request: string) => {
    if (!contactUrl) return;
    const address = upgradeLink(contactUrl, request);
    if (contactUrl.startsWith('https:')) window.open(address, '_blank', 'noopener');
    else openPage(address);
  };

  // On computers, the plans fill the window below the header, so that all of them can be seen without scrolling.
  return (
    <div className="flex flex-col gap-4 lg:-mt-7 lg:-mb-15 lg:min-h-[min(calc(100dvh-7.125rem),50rem)]">
      <div className="flex animate-enter flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <div>
          <h1 className="text-title font-bold lg:text-4xl">Plans</h1>
          {contactUrl && <p className="text-sm text-graphite">For a paid plan, contact us. We tell you how to pay, then turn it on.</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <Choice label="Payment" options={PERIODS} value={period} onChange={setPeriod} />
          <Choice label="Currency" options={CURRENCIES} value={currency} onChange={setCurrency} />
        </div>
      </div>
      {choose.error && <ErrorNotice error={choose.error} />}
      <ul className="grid grow gap-4 lg:grid-cols-3">
        {plans.map((plan) => {
          const current = plan.id === account.plan.id;
          const prices = plan.prices[currency];
          const price = formatPrice(prices[period], currency);
          const saving = yearlySaving(prices);
          const request = `Hello, I would like the ${plan.name} plan of Batch ID, paid ${period === 'year' ? 'yearly' : 'monthly'} (${price}).\nMy account: ${account.email}`;
          return (
            <li key={plan.id} className={`flex flex-col rounded-panel p-5 ${current ? 'bg-sky' : 'bg-mist'}`}>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">{plan.name}</h2>
                  <p className="text-sm text-graphite">
                    {prices[period] === 0 ? 'free of charge' : `per ${period}`}
                    {period === 'year' && saving > 0 && `, ${saving}% less than monthly`}
                  </p>
                </div>
                <p className="text-4xl leading-none font-bold tracking-tight tabular-nums">{price}</p>
              </div>
              <dl className="mt-3 grid grow auto-rows-fr border-t border-ink/15 text-sm">
                {planDetails(plan).map(([term, value]) => (
                  <div key={term} className="flex items-center justify-between gap-3 border-b border-ink/15 py-1">
                    <dt className="text-graphite">{term}</dt>
                    <dd className="text-right font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3 flex min-h-12 items-center">
                {current ? (
                  <p className="flex items-center gap-2 font-semibold">
                    <Icon name="check" className="size-5 text-cobalt" />
                    <span>Your current plan{account.paidUntil && !plan.selfService && `, paid until ${formatDate(account.paidUntil)}`}</span>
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
                  <Button className="w-full" onClick={() => contact(request)}>
                    Contact us to get {plan.name}
                  </Button>
                ) : (
                  <p className="text-graphite">Assigned by an administrator</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
