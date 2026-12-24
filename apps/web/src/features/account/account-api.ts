import { accountSchema, plansSchema } from '@batch-id/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client.ts';

export const accountQuery = queryOptions({
  queryKey: ['account'],
  queryFn: ({ signal }) => apiRequest('/api/account', accountSchema, { signal }),
});

export const plansQuery = queryOptions({
  queryKey: ['plans'],
  queryFn: ({ signal }) => apiRequest('/api/plans', plansSchema, { signal }),
});

export const choosePlan = (planId: string) =>
  apiRequest('/api/account/plan', accountSchema, { method: 'PUT', body: { planId } });
