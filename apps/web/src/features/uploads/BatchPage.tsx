import type { Batch } from '@batch-id/contracts';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { formatDateTime } from '../../lib/format.ts';
import { accountQuery } from '../account/account-api.ts';
import { checkFile, kindOf } from './check-file.ts';
import { FilePicker } from './FilePicker.tsx';
import { batchQuery, cancelUpload } from './upload-api.ts';
import type { QueueItem } from './upload-queue.ts';
import { UploadList } from './UploadList.tsx';
import { useUploadQueue } from './use-upload-queue.ts';

export function BatchPage() {
  const { batchId = '' } = useParams();
  const batch = useQuery(batchQuery(batchId));
  if (batch.data) return <Workspace key={batchId} batch={batch.data} />;
  if (batch.error) return <ErrorNotice error={batch.error} />;
  return <p role="status">Loading…</p>;
}

function countRejected(batch: Batch, items: readonly QueueItem[]): number {
  const recorded = batch.uploads.map((upload) => {
    // A refused ZIP counts as the files inside it, or as one file if it could not be read.
    if (upload.rejectedFiles.length > 0) return upload.rejectedFiles.length;
    return upload.status === 'rejected' ? 1 : 0;
  });
  return recorded.reduce<number>((sum, count) => sum + count, 0) + items.filter((item) => item.rejection).length;
}

function Workspace({ batch }: { batch: Batch }) {
  const queryClient = useQueryClient();
  const { plan } = useSuspenseQuery(accountQuery).data;
  const { queue, items } = useUploadQueue(batch.id);
  const removeInterrupted = useMutation({
    mutationFn: (key: string) => cancelUpload(batch.id, key),
    onSettled: () => queryClient.invalidateQueries({ queryKey: batchQuery(batch.id).queryKey }),
  });

  const accepted = batch.uploads.reduce((sum, upload) => sum + upload.acceptedCount, 0);
  const rejected = countRejected(batch, items);

  const addFiles = (files: File[]) => {
    const queuedPhotos = queue.getItems().filter((item) => item.status !== 'rejected' && kindOf(item) === 'photo').length;
    let left = plan.maxImagesPerBatch - accepted - queuedPhotos;
    queue.add(
      files.map((file) => {
        const rejection = checkFile(file, plan);
        if (rejection || kindOf(file) === 'archive') return { file, rejection };
        return { file, rejection: left-- > 0 ? undefined : 'batch_limit' };
      }),
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Upload photos</h1>
        <p className="mt-1 text-slate-600">
          Up to {plan.maxImagesPerBatch} photos in this batch. It is available until {formatDateTime(batch.expiresAt)}.
        </p>
      </div>
      {batch.status === 'open' && <FilePicker onFiles={addFiles} />}
      <p role="status">
        <span className="font-semibold">{accepted}</span> accepted, <span className="font-semibold">{rejected}</span> rejected
      </p>
      {removeInterrupted.error && <ErrorNotice error={removeInterrupted.error} />}
      <UploadList
        items={items}
        uploads={batch.uploads}
        onRetry={(key) => queue.retry(key)}
        onCancel={(key) => void queue.cancel(key)}
        onRemove={(key) => removeInterrupted.mutate(key)}
      />
    </div>
  );
}
