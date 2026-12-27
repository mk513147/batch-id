import type { Preset } from '@batch-id/contracts';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
import { confirm } from '../../lib/confirm.ts';
import { formatDateTime, formatPhotos } from '../../lib/format.ts';
import { accountQuery } from '../account/account-api.ts';
import { DeleteBatchButton } from '../batches/DeleteBatchButton.tsx';
import { BackgroundPicker } from '../photos/BackgroundPicker.tsx';
import { BackgroundProgress } from '../photos/BackgroundProgress.tsx';
import { backgroundName } from '../photos/backgrounds.ts';
import { ExportPanel } from '../photos/ExportPanel.tsx';
import { PhotoGrid } from '../photos/PhotoGrid.tsx';
import { SizeForm } from '../photos/SizeForm.tsx';
import { backgroundOf, unsavedPhotos } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { FileList } from './FileList.tsx';
import { FilePicker } from './FilePicker.tsx';
import { Steps } from './Steps.tsx';

export function BatchPage() {
  const { photos } = useWorkspace();
  return photos.every((photo) => photo.status === 'waiting' && !photo.finished) ? <AddPhotos /> : <YourPhotos />;
}

/** The first page of a batch: choose photos and a size. */
function AddPhotos() {
  const { batch, workspace, state, photos, preset } = useWorkspace();
  const { plan } = useSuspenseQuery(accountQuery).data;
  const checking = state.files.some((file) => file.status === 'checking');
  const refused = state.files.reduce((sum, file) => sum + (file.reason ? 1 : 0) + file.rejected.length, 0);
  return (
    <div className="space-y-8">
      <Steps step="Add" />
      <PageHeader
        title="Add photos"
        text={
          <>
            Up to {plan.maxImagesPerBatch} photos in this batch. Deleted automatically {formatDateTime(batch.expiresAt)}.
          </>
        }
      />
      <div className="grid gap-x-8 gap-y-8 lg:grid-cols-12">
        <div className="min-w-0 space-y-6 lg:col-span-7">
          <FilePicker onFiles={(files) => void workspace.add(files)} />
          <p role="status" className="text-graphite">
            <span className="font-bold text-ink tabular-nums">{photos.length}</span> added,{' '}
            <span className="font-bold text-ink tabular-nums">{refused}</span> not added
          </p>
          <FileList files={state.files} canRemove onRemove={(key) => workspace.removeFile(key)} />
        </div>
        <div className="min-w-0 space-y-8 lg:col-span-5">
          {photos.length > 0 && (
            <SizeForm
              current={preset}
              onChoose={(chosen) => void workspace.prepare(chosen)}
              submitLabel={`Prepare ${formatPhotos(photos.length)}`}
              note={checking ? 'Wait until all files have been checked.' : 'This happens on your computer. You can still add photos and change the size later.'}
              disabled={checking}
            >
              <BackgroundPicker />
            </SizeForm>
          )}
          {state.problem && <Problem text={state.problem} />}
          {photos.length > 0 && <DeleteBatchButton batchId={batch.id} />}
        </div>
      </div>
    </div>
  );
}

const Problem = ({ text }: { text: string }) => (
  <p role="alert" className="font-medium text-red-800">
    {text}
  </p>
);

/** Everything after that: check, save and download. */
function YourPhotos() {
  const { batch, workspace, state, photos, preset } = useWorkspace();
  const waiting = photos.filter((photo) => photo.status === 'waiting').length;
  const isDone = photos.some((photo) => photo.finished) && unsavedPhotos(photos).length === 0;

  const changeSize = async (chosen: Preset) => {
    const finished = photos.filter((photo) => photo.finished);
    const closed = finished.filter((photo) => !photo.prepared).length;
    const sure = await confirm({
      title: `Change the size to ${chosen.name}?`,
      text: [
        'All photos are cropped again, which replaces your changes.',
        finished.length > 0 && 'Photos already saved in the old size are removed when you save in the new one.',
        closed > 0 && `The originals of ${formatPhotos(closed)} are not open here, so choose them again before you save.`,
      ]
        .filter(Boolean)
        .join(' '),
      yes: 'Change size',
    });
    if (sure) await workspace.prepare(chosen);
  };
  const addFiles = async (files: File[]) => {
    await workspace.add(files);
    if (preset) await workspace.prepare(preset);
  };

  return (
    <div className="space-y-8">
      <Steps step={isDone ? 'Download' : 'Check'} />
      <PageHeader title="Your photos" text={`Deleted automatically ${formatDateTime(batch.expiresAt)}.`} />
      {state.problem && <Problem text={state.problem} />}
      {waiting > 0 && preset && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-panel bg-butter p-5">
          <p className="font-semibold">{formatPhotos(waiting)} not prepared yet.</p>
          <Button onClick={() => void workspace.prepare(preset)}>Prepare {formatPhotos(waiting)}</Button>
        </div>
      )}
      <BackgroundProgress />
      {/* On wide screens the photos fill the left, next to what can be done with them. */}
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12 lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 empty:hidden lg:col-span-4 lg:col-start-9">
          <ExportPanel />
        </div>
        <div className="min-w-0 lg:col-span-8 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <PhotoGrid />
        </div>
        <div className="min-w-0 lg:col-span-4 lg:col-start-9 lg:row-start-2">
          {photos.some((photo) => photo.prepared) && (
            <details className="disclosure border-t border-line">
              <summary>Change the background: {backgroundName(backgroundOf(batch, state))}</summary>
              <div className="pb-5">
                <BackgroundPicker />
              </div>
            </details>
          )}
          <details className="disclosure border-t border-line">
            <summary>Change the photo size: {preset?.name}</summary>
            <div className="pb-5">
              <SizeForm
                key={preset?.id}
                current={preset}
                isChange
                onChoose={(chosen) => void changeSize(chosen)}
                submitLabel="Change size"
                note="Crops all photos again. This replaces your changes."
              />
            </div>
          </details>
          <details className="disclosure border-y border-line" open={photos.some((photo) => photo.status === 'missing') || undefined}>
            <summary>Add photos</summary>
            <div className="space-y-4 pb-5">
              <p className="text-graphite">
                Also for a photo from this batch that you want to change: choose its original again, and your crop comes back.
              </p>
              <FilePicker compact onFiles={(files) => void addFiles(files)} />
              <FileList files={state.files} canRemove={false} onRemove={(key) => workspace.removeFile(key)} />
            </div>
          </details>
          <div className="mt-6">
            <DeleteBatchButton batchId={batch.id} />
          </div>
        </div>
      </div>
    </div>
  );
}
