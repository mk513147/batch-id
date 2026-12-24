import type { Batch } from '@batch-id/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { batchQuery } from './upload-api.ts';

/** Shows a batch as the server has just returned it, or as changed by a function. */
export function useSetBatch(batchId: string) {
  const queryClient = useQueryClient();
  return useCallback(
    async (next: Batch | ((batch: Batch) => Batch)) => {
      const { queryKey } = batchQuery(batchId);
      // A poll that started earlier must not overwrite this newer result.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (batch: Batch | undefined) =>
        typeof next === 'function' ? batch && next(batch) : next,
      );
    },
    [queryClient, batchId],
  );
}
