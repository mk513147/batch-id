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
import { useCallback, useEffect, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { batchQuery } from '../uploads/upload-api.ts';
import { useSetBatch } from '../uploads/use-set-batch.ts';
import { CropStage, zoomCrop } from './CropStage.tsx';
import { alignPhoto, applyToAll, photoFile, resetCrop, saveCrop, skipPhoto, withPhoto } from './photo-api.ts';
import { TOO_FEW_PIXELS, warnings } from './photo-status.ts';

export function EditorPage() {
  const { batchId = '', photoId = '' } = useParams();
  const { data: batch, error } = useQuery(batchQuery(batchId));
  if (!batch) return error ? <ErrorNotice error={error} /> : <p role="status">Loading…</p>;
  const index = batch.photos.findIndex((photo) => photo.id === photoId);
  const photo = batch.photos[index];
  if (!photo) return <p>This photo does not exist.</p>;

  const neighbour = (offset: number, label: string) => {
    const other = batch.photos[index + offset];
    return other && <Link className="text-blue-700 underline" to={`/batches/${batchId}/photos/${other.id}`}>{label}</Link>;
  };
  return (
    <div className="space-y-4">
      <nav aria-label="Photos" className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <Link className="text-blue-700 underline" to={`/batches/${batchId}`}>All photos</Link>
        <span>{index + 1} of {batch.photos.length}</span>
        {neighbour(-1, 'Previous')}
        {neighbour(1, 'Next')}
      </nav>
      <h1 className="text-2xl font-semibold break-all">{photo.name}</h1>
      {error && <ErrorNotice error={error} />}
      <EditorBody batch={batch} photo={photo} />
    </div>
  );
}

function EditorBody({ batch, photo }: { batch: Batch; photo: Photo }) {
  if (photo.status === 'processing') return <p role="status">Looking for the face…</p>;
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

  useEffect(() => {
    if (!changed) return;
    // Asks before the page is reloaded or closed.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  const blocker = useBlocker(changed && !busy);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm('Leave without saving your changes to this photo?')) blocker.proceed();
    else blocker.reset();
  }, [blocker]);

  const saveAndContinue = () =>
    run(async () => {
      await save();
      const next = nextToCheck(batch, photo);
      await navigate(next ? `/batches/${batch.id}/photos/${next.id}` : `/batches/${batch.id}`);
    });
  const copyToOthers = () => {
    const question =
      'Give every other photo with a face the same head size, position and extra tilt? This replaces their current crops.';
    if (!window.confirm(question)) return;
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
    <div className="space-y-4">
      {problems.length > 0 && <p className="text-amber-800">Check: {problems.join('. ')}</p>}
      <CropStage
        src={photoFile(batch.id, photo.id, 'preview')}
        name={photo.name}
        size={size}
        crop={crop}
        preset={preset}
        showGuide={showGuide}
        onEdit={edit}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          Zoom
          <input
            type="range"
            className="block w-full accent-blue-700"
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
        <label className="block">
          Tilt: {tilt.toFixed(1)}°
          <input
            type="range"
            className="block w-full accent-blue-700"
            min={-45}
            max={45}
            step={0.1}
            value={tilt}
            onChange={(event) => setAngle(quarter - Number(event.target.value))}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <TextButton onClick={() => turnPhoto(-90)}>Turn left</TextButton>
        <TextButton onClick={() => turnPhoto(90)}>Turn right</TextButton>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={showGuide} onChange={(event) => setShowGuide(event.target.checked)} />
          Show face guide
        </label>
      </div>
      <PixelReport size={size} crop={crop} preset={preset} />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Button disabled={busy} onClick={saveAndContinue}>
          {nextToCheck(batch, photo) ? 'Save and check next' : 'Save'}
        </Button>
        <TextButton
          disabled={busy || (!changed && !photo.edited)}
          onClick={() => {
            startFrom(saved);
            if (photo.edited) run(async () => accept(await resetCrop(batch.id, photo.id)));
          }}
        >
          Reset to automatic crop
        </TextButton>
        <TextButton
          disabled={busy}
          onClick={() => run(async () => savePhoto(await alignPhoto(batch.id, photo.id, crop)))}
        >
          Find the face in this frame
        </TextButton>
        {batch.photos.length > 1 && (
          <TextButton disabled={busy || !photo.hasFace} onClick={copyToOthers}>
            Apply to all photos
          </TextButton>
        )}
        <TextButton
          disabled={busy}
          onClick={() => {
            setWanted(saved);
            run(async () => savePhoto(await skipPhoto(batch.id, photo.id, true)));
          }}
        >
          Leave this photo out
        </TextButton>
      </div>
      {action.error && <ErrorNotice error={action.error} />}
    </div>
  );
}

function TextButton(props: { children: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className="text-blue-700 underline disabled:text-slate-500 disabled:no-underline" {...props} />;
}

function PixelReport({ size, crop, preset }: { size: Size; crop: Crop; preset: Preset }) {
  const millimetres = (pixels: number) => Math.round((pixels / preset.dpi) * 254) / 10;
  return (
    <div className="space-y-1 text-slate-600">
      <p>
        Original {size.width} × {size.height} pixels. This crop {Math.round(crop.width)} × {Math.round(crop.height)} pixels.
        Final photo {preset.width} × {preset.height} pixels.
      </p>
      <p>
        It prints at {millimetres(preset.width)} × {millimetres(preset.height)} mm at {preset.dpi} DPI. DPI sets the printed size
        and does not add detail.
      </p>
      {!hasEnoughPixels(crop, preset) && (
        <p className="text-amber-800">
          This crop has fewer pixels than the final photo, so the result would be enlarged and look softer. Zoom out if you can,
          or use a larger original.
        </p>
      )}
    </div>
  );
}
