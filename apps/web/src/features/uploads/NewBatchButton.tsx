import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, type ButtonLook } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Icon } from '../../components/Icon.tsx';
import { batchQuery, createBatch } from './upload-api.ts';

export function NewBatchButton({ look }: { look?: ButtonLook }) {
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
    <div className="space-y-3">
      <Button look={look} busy={create.isPending && 'Opening…'} onClick={() => create.mutate()}>
        <Icon name="upload" />
        Add photos
      </Button>
      {create.error && <ErrorNotice error={create.error} />}
    </div>
  );
}
