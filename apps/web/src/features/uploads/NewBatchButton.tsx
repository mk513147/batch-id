import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { batchQuery, createBatch } from './upload-api.ts';

export function NewBatchButton() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Kept across retries, so a lost reply does not create a second batch.
  const [requestKey] = useState(() => crypto.randomUUID());
  const create = useMutation({
    mutationFn: () => createBatch(requestKey),
    onSuccess: async (batch) => {
      queryClient.setQueryData(batchQuery(batch.id).queryKey, batch);
      await navigate(`/batches/${batch.id}`);
    },
  });
  return (
    <div className="space-y-2">
      <Button disabled={create.isPending} onClick={() => create.mutate()}>
        Upload photos
      </Button>
      {create.error && <ErrorNotice error={create.error} />}
    </div>
  );
}
