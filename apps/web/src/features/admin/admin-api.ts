import {
  adminOverviewSchema,
  adminUserSchema,
  adminUsersSchema,
  deletedUserSchema,
  newPasswordResultSchema,
} from '@batch-id/contracts';
import { infiniteQueryOptions, keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client.ts';

export const ADMIN_KEY = ['admin'];

export const overviewQuery = queryOptions({
  queryKey: [...ADMIN_KEY, 'overview'],
  queryFn: ({ signal }) => apiRequest('/api/admin/overview', adminOverviewSchema, { signal }),
});

export const usersQuery = (search: string) =>
  infiniteQueryOptions({
    queryKey: [...ADMIN_KEY, 'users', search],
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ ...(search && { search }), ...(pageParam && { before: pageParam }) });
      return apiRequest(`/api/admin/users${params.size > 0 ? `?${params}` : ''}`, adminUsersSchema, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    // The list stays while the next search is running.
    placeholderData: keepPreviousData,
  });

export const createUser = (body: { email: string; planId: string }) =>
  apiRequest('/api/admin/users', newPasswordResultSchema, { method: 'POST', body });

export const replacePassword = (userId: string) =>
  apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/password`, newPasswordResultSchema, { method: 'POST', body: {} });

export const suspendUser = ({ userId, suspended }: { userId: string; suspended: boolean }) =>
  apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/suspension`, adminUserSchema, { method: 'PUT', body: { suspended } });

export const recordPayment = ({ userId, paidUntil }: { userId: string; paidUntil: string | null }) =>
  apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/payment`, adminUserSchema, { method: 'PUT', body: { paidUntil } });

export const deleteUser = (userId: string) =>
  apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, deletedUserSchema, { method: 'DELETE' });

export const assignPlan = ({ userId, planId }: { userId: string; planId: string }) =>
  apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/plan`, adminUserSchema, { method: 'PUT', body: { planId } });
