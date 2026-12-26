import {
  fitCrop,
  hasEnoughPixels,
  largestCropHeight,
  normalAngle,
  type Batch,
  type Crop,
  type CropEdit,
  type Photo,
  type Preset,
  type Size,
} from '@batch-id/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Icon, type IconName } from '../../components/Icon.tsx';
import { Loading } from '../../components/Loading.tsx';
import { Toggle } from '../../components/Toggle.tsx';
import { confirm } from '../../lib/confirm.ts';
import { useLeaveGuard } from '../../lib/use-leave-guard.ts';
import { batchQuery } from '../uploads/upload-api.ts';
import { useSetBatch } from '../uploads/use-set-batch.ts';
import { CropStage, zoomCrop } from './CropStage.tsx';
import { Filmstrip } from './Filmstrip.tsx';
import { alignPhoto, applyToAll, photoFile, resetCrop, saveCrop, skipPhoto, withPhoto } from './photo-api.ts';
import { TOO_FEW_PIXELS, warnings } from './photo-status.ts';
import { millimetres } from './SizePreview.tsx';

export function EditorPage() {
  const { batchId = '', photoId = '' } = useParams();
  const { data: batch, error } = useQuery(batchQuery(batchId));
  if (!batch) return error ? <ErrorNotice error={error} /> : <Loading>Loading…</Loading>;
  const index = batch.photos.findIndex((photo) => photo.id === photoId);
  const photo = batch.photos[index];
  if (!photo) return <p>This photo does not exist.</p>;

  const neighbour = (offset: number, label: string) => {
    const other = batch.photos[index + offset];
    return (
      other && (
        <Link className="text-link inline-flex min-h-11 items-center" to={`/batches/${batchId}/photos/${other.id}`}>
          {label}
        </Link>
      )
    );
  };
  return (
    <div className="space-y-5">
      <nav aria-label="Photos" className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-6">
          <Link className="group inline-flex min-h-11 items-center gap-2 font-semibold hover:text-cobalt" to={`/batches/${batchId}`}>
            <Icon name="back" className="size-5 transition-transform duration-200 ease-snap group-hover:-translate-x-1" />
            All photos
          </Link>
          <span className="ml-auto text-graphite tabular-nums">
            {index + 1} of {batch.photos.length}
          </span>
          {neighbour(-1, 'Previous')}
          {neighbour(1, 'Next')}
        </div>
        <Filmstrip batch={batch} currentId={photo.id} />
      </nav>
      <h1 className="text-3xl leading-tight font-bold tracking-tight break-all">{photo.name}</h1>
      {error && <ErrorNotice error={error} />}
      <EditorBody batch={batch} photo={photo} />
    </div>
  );
}

function EditorBody({ batch, photo }: { batch: Batch; photo: Photo }) {
  if (photo.status === 'processing') return <Loading className="py-10 text-lg">Looking for the face…</Loading>;
  if (!photo.crop || !photo.size || !batch.preset) return <p>This file could not be processed.</p>;
  if (photo.status === 'skipped') return <SkippedPhoto batchId={batch.id} photo={photo} />;
  return <Editor key={`${photo.id} ${batch.preset.id}`} batch={batch} photo={photo} size={photo.size} saved={photo.crop} preset={batch.preset} />;
}

/** Puts a changed photo into the loaded batch. */
function useSavePhoto(batchId: string) {
  const setBatch = useSetBatch(batchId);
  return useCallback((photo: Photo) => setBatch((batch) => withPhoto(batch, photo)), [setBatch]);
}

function SkippedPhoto({ batchId, photo }: { batchId: string; photo: Photo }) {
  const savePhoto = useSavePhoto(batchId);
  const restore = useMutation({ mutationFn: () => skipPhoto(batchId, photo.id, false), onSuccess: savePhoto });
  return (
    <div className="space-y-4">
      <p>This photo is left out of the final photos.</p>
      <Button disabled={restore.isPending} onClick={() => restore.mutate()}>
        Bring it back
      </Button>
      {restore.error && <ErrorNotice error={restore.error} />}
    </div>
  );
}

/** The next photo that still needs a look, after this one and then from the start. */
function nextToCheck(batch: Batch, current: Photo): Photo | undefined {
  const index = batch.photos.findIndex((photo) => photo.id === current.id);
  const others = [...batch.photos.slice(index + 1), ...batch.photos.slice(0, index)];
  return others.find((photo) => photo.status === 'needs_review');
}

const isSame = (a: Crop, b: Crop) =>
  (['centreX', 'centreY', 'height', 'angle'] as const).every((key) => Math.abs(a[key] - b[key]) < 0.02);

const nearestQuarter = (angle: number) => Math.round(angle / 90) * 90;

interface EditorProps {
  batch: Batch;
  photo: Photo;
  size: Size;
  saved: Crop;
  preset: Preset;
}

function Editor({ batch, photo, size, saved, preset }: EditorProps) {
  const navigate = useNavigate();
  const setBatch = useSetBatch(batch.id);
  const savePhoto = useSavePhoto(batch.id);
  const aspect = preset.width / preset.height;
  // What the user asked for. Turning a photo can force a smaller crop; keeping the request lets it grow back.
  const [wanted, setWanted] = useState<CropEdit>(saved);
  // The quarter turn that the fine tilt is added to.
  const [quarter, setQuarter] = useState(() => nearestQuarter(saved.angle));
  const [showGuide, setShowGuide] = useState(true);
  const crop = fitCrop(size, aspect, wanted);
  const changed = !isSame(crop, saved);

  const action = useMutation({ mutationFn: (work: () => Promise<void>) => work() });
  const startFrom = (start: Crop) => {
    setWanted(start);
    setQuarter(nearestQuarter(start.angle));
  };
  const busy = action.isPending;
  const edit = useCallback(
    (change: (current: Crop) => CropEdit) => {
      // The reply to a save replaces the crop, so changes made meanwhile would be lost.
      if (!busy) setWanted((current) => change(fitCrop(size, aspect, current)));
    },
    [size, aspect, busy],
  );
  const setAngle = (angle: number) => {
    // Not through `edit`: a crop that had to shrink must be able to grow back.
    if (!busy) setWanted((current) => ({ ...current, angle: normalAngle(angle) }));
  };
  const turnPhoto = (degrees: number) => {
    if (busy) return;
    setQuarter(quarter - degrees);
    setAngle(crop.angle - degrees);
  };

  const run = (work: () => Promise<void>) => action.mutate(work);
  /** Shows the photo as the server now has it, in place of what was being edited. */
  const accept = async (updated: Photo) => {
    await savePhoto(updated);
    if (updated.crop) startFrom(updated.crop);
  };
  const save = async () => accept(await saveCrop(batch.id, photo.id, crop));

  useLeaveGuard(changed && !busy, {
    title: 'Leave without saving?',
    text: 'Your changes to this photo will be lost.',
    yes: 'Leave without saving',
    no: 'Keep editing',
  });

  const saveAndContinue = () =>
    run(async () => {
      await save();
      const next = nextToCheck(batch, photo);
      await navigate(next ? `/batches/${batch.id}/photos/${next.id}` : `/batches/${batch.id}`);
    });
  const copyToOthers = async () => {
    const sure = await confirm({
      title: 'Apply this crop to all photos?',
      text: 'Every other photo with a face gets the same head size, position and extra tilt. This replaces their current crops.',
      yes: 'Replace their crops',
    });
    if (!sure) return;
    run(async () => {
      if (changed) await save();
      await setBatch(await applyToAll(batch.id, photo.id));
    });
  };

  // Zoom runs from the whole photo to the closest view, in equal steps to the eye.
  const largest = largestCropHeight(size, aspect, crop.angle);
  const zoom = Math.log2(largest / crop.height);
  const closest = Math.log2(largest / zoomCrop(size, crop, Infinity).height);
  // Measured from the quarter turn, and positive when the photo turns clockwise.
  const tilt = -normalAngle(crop.angle - quarter);
  const problems = warnings(photo).filter((problem) => problem !== TOO_FEW_PIXELS);

  return (
    <div className="grid gap-x-8 gap-y-5 lg:grid-cols-12 lg:grid-rows-[auto_1fr]">
      <div className="min-w-0 lg:col-span-8">
        <CropStage
          src={photoFile(batch.id, photo.id, 'preview')}
          name={photo.name}
          size={size}
          crop={crop}
          preset={preset}
          showGuide={showGuide}
          onEdit={edit}
        />
      </div>

      <div className="min-w-0 space-y-5 lg:col-span-4 lg:row-span-2">
        {problems.length > 0 && (
          <p className="animate-enter rounded-control bg-butter px-4 py-3 font-semibold text-pretty">Check: {problems.join('. ')}</p>
        )}
        <div>
          <label className="block font-semibold">
            Zoom
            <input
              type="range"
              className="slider"
              min={0}
              max={closest}
              step={0.01}
              value={zoom}
              onChange={(event) => {
                const height = largest / 2 ** Number(event.target.value);
                edit((current) => ({ ...current, height }));
              }}
            />
          </label>
          <label className="mt-2 block font-semibold tabular-nums">
            Tilt: {tilt.toFixed(1)}°
            <input
              type="range"
              className="slider"
              min={-45}
              max={45}
              step={0.1}
              value={tilt}
              onChange={(event) => setAngle(quarter - Number(event.target.value))}
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Button look="quiet" onClick={() => turnPhoto(-90)}>
            <Icon name="turnLeft" />
            Turn left
          </Button>
          <Button look="quiet" onClick={() => turnPhoto(90)}>
            <Icon name="turnRight" />
            Turn right
          </Button>
        </div>
        <Toggle checked={showGuide} onChange={setShowGuide}>
          Show face guide
        </Toggle>
        <Button className="w-full" disabled={busy} onClick={saveAndContinue}>
          {nextToCheck(batch, photo) ? 'Save and check next' : 'Save'}
        </Button>
        {action.error && <ErrorNotice error={action.error} />}
        <div className="border-t border-line">
          <ActionRow
            icon="reset"
            disabled={busy || (!changed && !photo.edited)}
            onClick={() => {
              startFrom(saved);
              if (photo.edited) run(async () => accept(await resetCrop(batch.id, photo.id)));
            }}
          >
            Reset to automatic crop
          </ActionRow>
          <ActionRow
            icon="face"
            disabled={busy}
            onClick={() => run(async () => savePhoto(await alignPhoto(batch.id, photo.id, crop)))}
          >
            Find the face in this frame
          </ActionRow>
          {batch.photos.length > 1 && (
            <ActionRow icon="copy" disabled={busy || !photo.hasFace} onClick={() => void copyToOthers()}>
              Apply to all photos
            </ActionRow>
          )}
          <ActionRow
            icon="hide"
            disabled={busy}
            onClick={() => {
              setWanted(saved);
              run(async () => savePhoto(await skipPhoto(batch.id, photo.id, true)));
            }}
          >
            Leave this photo out
          </ActionRow>
        </div>
      </div>

      {/* Below the photo on wide screens, but after the controls on phones. */}
      <div className="min-w-0 space-y-4 lg:col-span-8">
        <p className="text-sm text-graphite">
          Drag to move. Scroll or pinch to zoom.
          <span className="pointer-coarse:hidden"> The arrow keys, + and − work too.</span>
        </p>
        <PixelReport size={size} crop={crop} preset={preset} />
      </div>
    </div>
  );
}

function ActionRow({ icon, children, ...button }: { icon: IconName; children: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="flex min-h-12 w-full items-center gap-3 border-b border-line text-left font-semibold transition-colors duration-150 not-disabled:hover:text-cobalt disabled:cursor-not-allowed disabled:text-edge"
      {...button}
    >
      <Icon name={icon} />
      {children}
    </button>
  );
}

function PixelReport({ size, crop, preset }: { size: Size; crop: Crop; preset: Preset }) {
  return (
    <div className="space-y-2 text-sm text-graphite tabular-nums">
      {!hasEnoughPixels(crop, preset) && (
        <p className="animate-enter rounded-control bg-butter px-4 py-3 text-base font-medium text-ink">
          This crop has fewer pixels than the final photo, so the result would be enlarged and look softer. Zoom out if you can,
          or use a larger original.
        </p>
      )}
      <p>
        Original {size.width} × {size.height} pixels. This crop {Math.round(crop.width)} × {Math.round(crop.height)} pixels.
        Final photo {preset.width} × {preset.height} pixels.
      </p>
      <p>
        It prints at {millimetres(preset.width, preset.dpi)} × {millimetres(preset.height, preset.dpi)} mm at {preset.dpi} DPI. DPI
        sets the printed size and does not add detail.
      </p>
    </div>
  );
}
