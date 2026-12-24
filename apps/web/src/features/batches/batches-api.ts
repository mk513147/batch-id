import { batchHistorySchema, batchSchema } from '@batch-id/contracts';
import { infiniteQueryOptions } from '@tanstack/react-query';
import { apiRequest } from '../../lib/api-client.ts';

const POLL_MS = 5_000;

export const historyQuery = infiniteQueryOptions({
  queryKey: ['batches'],
  queryFn: ({ pageParam, signal }) =>
    apiRequest(`/api/batches${pageParam ? `?before=${pageParam}` : ''}`, batchHistorySchema, { signal }),
  initialPageParam: null as string | null,
  getNextPageParam: (page) => page.next,
  // Batches change on their own: they are processed, expire and are deleted.
  staleTime: 0,
  refetchInterval: (query) => {
    const batches = query.state.data?.pages.flatMap((page) => page.batches) ?? [];
    return batches.some((batch) => batch.status === 'deleting' || batch.processing > 0) ? POLL_MS : false;
  },
});

export const deleteBatch = (batchId: string) =>
  apiRequest(`/api/batches/${encodeURIComponent(batchId)}`, batchSchema, { method: 'DELETE' });
