import type { Batch } from '@batch-id/contracts';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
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
import { Steps } from './Steps.tsx';
import { batchQuery, cancelUpload } from './upload-api.ts';
import type { QueueItem } from './upload-queue.ts';
import { UploadList } from './UploadList.tsx';
import { useUploadQueue } from './use-upload-queue.ts';

export function BatchPage() {
  const { batchId = '' } = useParams();
  const batch = useQuery(batchQuery(batchId));
  const closed = batch.data?.status === 'deleting' || batch.data?.status === 'deleted';
  return (
    <div className="space-y-6">
      {batch.error && <ErrorNotice error={batch.error} />}
      {batch.data && (closed ? <ClosedBatch batch={batch.data} /> : <Workspace key={batchId} batch={batch.data} />)}
      {batch.isPending && <Loading>Loading…</Loading>}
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

  const header = (
    <>
      <Steps batch={batch} />
      <PageHeader
        title={open ? 'Upload photos' : 'Your photos'}
        text={
          <>
            {open && <>Up to {plan.maxImagesPerBatch} photos in this batch. </>}Deleted automatically {formatDateTime(batch.expiresAt)}.
          </>
        }
      />
    </>
  );
  const counts = (
    <p role="status" className="text-graphite">
      <span className="font-bold text-ink tabular-nums">{accepted}</span> accepted,{' '}
      <span className="font-bold text-ink tabular-nums">{rejected}</span> rejected
    </p>
  );
  const remove = <DeleteBatchButton batchId={batch.id} onStart={() => queue.cancelAll()} />;

  if (open) {
    return (
      <div className="space-y-8">
        {header}
        <div className="grid gap-x-8 gap-y-8 lg:grid-cols-12">
          <div className="min-w-0 space-y-6 lg:col-span-7">
            <FilePicker onFiles={addFiles} />
            {counts}
            {removeInterrupted.error && <ErrorNotice error={removeInterrupted.error} />}
            {files}
          </div>
          <div className="min-w-0 space-y-8 lg:col-span-5">
            {accepted > 0 && (
              <SizeForm
                batchId={batch.id}
                action={processBatch}
                submitLabel="Process photos"
                note={settled ? 'You cannot add more photos to this batch afterwards.' : 'Wait until all files have been added.'}
                disabled={!settled}
              />
            )}
            {remove}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-8">
      {header}
      {/* On wide screens the photos fill the left, next to what can be done with them. */}
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12 lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 empty:hidden lg:col-span-4 lg:col-start-9">
          <ExportPanel batch={batch} />
        </div>
        <div className="min-w-0 lg:col-span-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <PhotoGrid batch={batch} />
        </div>
        <div className="min-w-0 lg:col-span-4 lg:col-start-9 lg:row-start-2">
          <details className="disclosure border-t border-line">
            <summary>Change the photo size: {batch.preset?.name}</summary>
            <div className="pb-5">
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
          <details className="disclosure border-y border-line">
            <summary>Uploaded files</summary>
            <div className="space-y-4 pb-5">
              {counts}
              {removeInterrupted.error && <ErrorNotice error={removeInterrupted.error} />}
              {files}
            </div>
          </details>
          <div className="mt-6">{remove}</div>
        </div>
      </div>
    </div>
  );
}
