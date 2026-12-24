import type { Batch } from '@batch-id/contracts';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { formatDateTime } from '../../lib/format.ts';
import { accountQuery } from '../account/account-api.ts';
import { ClosedBatch } from '../batches/ClosedBatch.tsx';
import { DeleteBatchButton } from '../batches/DeleteBatchButton.tsx';
import { ExportPanel } from '../photos/ExportPanel.tsx';
import { changeSize, processBatch } from '../photos/photo-api.ts';
import { PhotoGrid } from '../photos/PhotoGrid.tsx';
import { SizeForm } from '../photos/SizeForm.tsx';
import { checkFile, kindOf } from './check-file.ts';
import { FilePicker } from './FilePicker.tsx';
import { batchQuery, cancelUpload } from './upload-api.ts';
import type { QueueItem } from './upload-queue.ts';
import { UploadList } from './UploadList.tsx';
import { useUploadQueue } from './use-upload-queue.ts';

export function BatchPage() {
  const { batchId = '' } = useParams();
  const batch = useQuery(batchQuery(batchId));
  const closed = batch.data?.status === 'deleting' || batch.data?.status === 'deleted';
  return (
    <div className="space-y-4">
      {batch.error && <ErrorNotice error={batch.error} />}
      {batch.data && (closed ? <ClosedBatch batch={batch.data} /> : <Workspace key={batchId} batch={batch.data} />)}
      {batch.isPending && <p role="status">Loading…</p>}
    </div>
  );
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

  const open = batch.status === 'open';
  const files = (
    <UploadList
      items={items}
      uploads={batch.uploads}
      onRetry={(key) => queue.retry(key)}
      onCancel={(key) => void queue.cancel(key)}
      onRemove={(key) => removeInterrupted.mutate(key)}
    />
  );
  // Photos in a ZIP that is still being opened would miss the batch.
  const settled =
    items.every((item) => item.rejection || item.status === 'failed') &&
    batch.uploads.every((upload) => upload.status !== 'extracting');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{open ? 'Upload photos' : 'Your photos'}</h1>
        <p className="mt-1 text-slate-600">
          {open && <>Up to {plan.maxImagesPerBatch} photos in this batch. </>}Deleted automatically {formatDateTime(batch.expiresAt)}.
        </p>
      </div>
      {open && <FilePicker onFiles={addFiles} />}
      <p role="status">
        <span className="font-semibold">{accepted}</span> accepted, <span className="font-semibold">{rejected}</span> rejected
      </p>
      {removeInterrupted.error && <ErrorNotice error={removeInterrupted.error} />}
      {open ? (
        <>
          {files}
          {accepted > 0 && (
            <SizeForm
              batchId={batch.id}
              action={processBatch}
              submitLabel="Process photos"
              note={settled ? 'You cannot add more photos to this batch afterwards.' : 'Wait until all files have been added.'}
              disabled={!settled}
            />
          )}
        </>
      ) : (
        <>
          <ExportPanel batch={batch} />
          <PhotoGrid batch={batch} />
          <details>
            <summary className="cursor-pointer">Change the photo size: {batch.preset?.name}</summary>
            <div className="mt-2">
              <SizeForm
                key={batch.preset?.id}
                batchId={batch.id}
                current={batch.preset}
                action={changeSize}
                submitLabel="Change size"
                note="Crops all photos again. This replaces your changes and removes final photos."
                disabled={batch.photos.some((photo) => photo.status === 'processing')}
              />
            </div>
          </details>
          <details>
            <summary className="cursor-pointer">Uploaded files</summary>
            <div className="mt-2">{files}</div>
          </details>
        </>
      )}
      <DeleteBatchButton batchId={batch.id} onStart={() => queue.cancelAll()} />
    </div>
  );
}
