import { QueryClient } from '@tanstack/react-query';
import { ApiClientError } from '../lib/api-client.ts';

const TRANSIENT = new Set(['NETWORK', 'SERVICE_UNAVAILABLE']);

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (failures, error) => failures < 2 && error instanceof ApiClientError && TRANSIENT.has(error.code),
      },
    },
  });
}
