import type { Batch, Upload } from '@batch-id/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useBlocker } from 'react-router';
import { accountQuery } from '../account/account-api.ts';
import { sendFile } from './send-file.ts';
import { batchQuery, cancelUpload } from './upload-api.ts';
import { UploadQueue } from './upload-queue.ts';

/** The upload queue of one batch page. Leaving the page stops it, after asking. */
export function useUploadQueue(batchId: string) {
  const queryClient = useQueryClient();
  const [queue] = useState(() => {
    const { queryKey } = batchQuery(batchId);
    const saveResult = (upload: Upload) => {
      // A poll that started earlier must not overwrite this newer result.
      void queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (batch: Batch | undefined) => {
        if (!batch) return batch;
        const others = batch.uploads.filter((existing) => existing.key !== upload.key);
        return { ...batch, uploads: upload.rejection === 'cancelled' ? others : [...others, upload] };
      });
      void queryClient.invalidateQueries({ queryKey: accountQuery.queryKey });
    };
    return new UploadQueue({
      send: (options) => sendFile({ ...options, batchId }),
      cancel: async (key) => {
        try {
          saveResult(await cancelUpload(batchId, key));
        } catch {
          // The upload may still hold quota. Reloading lists it as interrupted, where it can be removed.
          await queryClient.invalidateQueries({ queryKey });
        }
      },
      refreshSession: () => queryClient.fetchQuery({ ...accountQuery, staleTime: 0 }),
      onDone: saveResult,
    });
  });
  const items = useSyncExternalStore(queue.subscribe, queue.getItems);
  const active = items.some((item) => item.status === 'waiting' || item.status === 'uploading');

  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);

  const blocker = useBlocker(active);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm('Files are still uploading. Leave this page and cancel them?')) {
      void queue.cancelAll();
      blocker.proceed();
    } else {
      blocker.reset();
    }
  }, [blocker, queue]);

  return { queue, items };
}
