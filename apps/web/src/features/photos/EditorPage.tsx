import { fitCrop, hasEnoughPixels, normalAngle, type Crop, type CropEdit, type Preset, type Size } from '@batch-id/contracts';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Icon, type IconName } from '../../components/Icon.tsx';
import { Spinner } from '../../components/Spinner.tsx';
import { Toggle } from '../../components/Toggle.tsx';
import { confirm } from '../../lib/confirm.ts';
import { DownloadLink } from '../batches/DownloadLink.tsx';
import { FileList } from '../uploads/FileList.tsx';
import { FilePicker } from '../uploads/FilePicker.tsx';
import { REJECTION_TEXT } from '../uploads/rejections.ts';
import { isSameCrop, type PhotoView, type Prepared } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { BackgroundActions } from './BackgroundActions.tsx';
import { CutoutImage } from './PhotoImage.tsx';
import { nearestQuarter, tiltFrom, zoomScale } from './crop-controls.ts';
import { CropStage } from './CropStage.tsx';
import { Filmstrip } from './Filmstrip.tsx';
import { finishedFile } from './photo-api.ts';
import { TOO_FEW_PIXELS, warnings } from './photo-status.ts';
import { PhotoPicture } from './PhotoPicture.tsx';
import { millimetres } from './SizePreview.tsx';

export function EditorPage() {
  // The fingerprint of the original, so the address stays the same when the photo is saved.
  const { photoId: fingerprint = '' } = useParams();
  const { batch, photos } = useWorkspace();
  const index = photos.findIndex((photo) => photo.fingerprint === fingerprint);
  const photo = photos[index];

  const neighbour = (offset: number, label: string) => {
    const other = photos[index + offset];
    return (
      other && (
        <Link className="text-link inline-flex min-h-11 items-center" to={`/batches/${batch.id}/photos/${other.fingerprint}`}>
          {label}
        </Link>
      )
    );
  };
  return (
    <div className="space-y-5">
      <nav aria-label="Photos" className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-6">
          <Link className="group inline-flex min-h-11 items-center gap-2 font-semibold hover:text-cobalt" to={`/batches/${batch.id}`}>
            <Icon name="back" className="size-5 transition-transform duration-200 ease-snap group-hover:-translate-x-1" />
            All photos
          </Link>
          {photo && (
            <>
              <span className="ml-auto text-graphite tabular-nums">
                {index + 1} of {photos.length}
              </span>
              {neighbour(-1, 'Previous')}
              {neighbour(1, 'Next')}
            </>
          )}
        </div>
        <Filmstrip current={fingerprint} />
      </nav>
      {photo ? (
        <>
          <h1 className="text-3xl leading-tight font-bold tracking-tight break-all">{photo.name}</h1>
          <EditorBody key={fingerprint} photo={photo} />
        </>
      ) : (
        <p>This photo is not in the batch. If you reloaded the page before saving, add it again.</p>
      )}
    </div>
  );
}

function EditorBody({ photo }: { photo: PhotoView }) {
  const { workspace, preset } = useWorkspace();
  if (photo.failure) return <p>{REJECTION_TEXT[photo.failure]}.</p>;
  if (!photo.prepared || !preset) return <ClosedPhoto photo={photo} />;
  if (photo.status === 'skipped') {
    return (
      <div className="space-y-4">
        <p>This photo is left out of the finished photos.</p>
        <Button onClick={() => workspace.bringBack(photo.fingerprint)}>Bring it back</Button>
      </div>
    );
  }
  return <Editor key={preset.id} photo={photo} prepared={photo.prepared} preset={preset} />;
}

/** A photo whose original is not open in this tab, for example after a reload. */
function ClosedPhoto({ photo }: { photo: PhotoView }) {
  const { batch, workspace, state, preset } = useWorkspace();
  const leaveOut = useMutation({ mutationFn: () => workspace.skip(photo.fingerprint) });
  const addFiles = async (files: File[]) => {
    await workspace.add(files);
    if (preset) await workspace.prepare(preset);
  };
  return (
    <div className="grid gap-x-8 gap-y-6 lg:grid-cols-12">
      {preset && photo.finished && (
        <div className="grid place-items-center rounded-panel bg-mist p-6 lg:col-span-7">
          <div className="relative h-[min(48vh,30rem)] max-w-full" style={{ aspectRatio: preset.width / preset.height }}>
            <PhotoPicture batchId={batch.id} photo={photo} alt={photo.name} />
          </div>
        </div>
      )}
      <div className="space-y-5 lg:col-span-5">
        {photo.finished && (
          <DownloadLink href={finishedFile(batch.id, photo.finished.photoId)} className="text-link inline-flex min-h-11 items-center">
            Download this photo
          </DownloadLink>
        )}
        <p className="text-pretty">
          Only the finished photo is stored. To change it, choose <strong className="break-all">{photo.name}</strong> on your computer
          again. Your crop comes back with it, and saving it again does not count as another photo.
        </p>
        <FilePicker compact onFiles={(files) => void addFiles(files)} />
        <FileList files={state.files} canRemove={false} onRemove={(key) => workspace.removeFile(key)} />
        {photo.finished && (
          <Button look="quiet" busy={leaveOut.isPending && 'Leaving it out…'} onClick={() => leaveOut.mutate()}>
            <Icon name="hide" />
            Leave this photo out
          </Button>
        )}
        {leaveOut.error && <ErrorNotice error={leaveOut.error} />}
      </div>
    </div>
  );
}

/** The next photo that still needs a look, after this one and then from the start. */
function nextToCheck(photos: PhotoView[], current: PhotoView): PhotoView | undefined {
  const index = photos.findIndex((photo) => photo.fingerprint === current.fingerprint);
  const others = [...photos.slice(index + 1), ...photos.slice(0, Math.max(index, 0))];
  return others.find((photo) => photo.status === 'needs_review');
}

interface EditorProps {
  photo: PhotoView;
  prepared: Prepared;
  preset: Preset;
}

function Editor({ photo, prepared, preset }: EditorProps) {
  const navigate = useNavigate();
  const { batch, workspace, photos } = useWorkspace();
  const { size, crop: saved } = prepared;
  const aspect = preset.width / preset.height;
  // What the user asked for. Turning a photo can force a smaller crop; keeping the request lets it grow back.
  const [wanted, setWanted] = useState<CropEdit>(saved);
  // The quarter turn that the fine tilt is added to.
  const [quarter, setQuarter] = useState(() => nearestQuarter(saved.angle));
  const [showGuide, setShowGuide] = useState(true);
  const crop = fitCrop(size, aspect, wanted);
  const changed = !isSameCrop(crop, saved);
  // Lets the pages around this one ask before the changes are lost.
  useEffect(() => {
    workspace.setDraft(changed);
    return () => workspace.setDraft(false);
  }, [workspace, changed]);

  const action = useMutation({ mutationFn: ({ work }: { name: 'find' | 'skip'; work: () => Promise<void> }) => work() });
  const startFrom = (start: Crop) => {
    setWanted(start);
    setQuarter(nearestQuarter(start.angle));
  };
  const busy = action.isPending;
  const edit = useCallback(
    (change: (current: Crop) => CropEdit) => {
      // The face found replaces the crop, so changes made meanwhile would be lost.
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

  const running = busy ? action.variables.name : undefined;
  const next = nextToCheck(photos, photo);
  const saveAndContinue = () => {
    workspace.setCrop(photo.fingerprint, crop);
    void navigate(next ? `/batches/${batch.id}/photos/${next.fingerprint}` : `/batches/${batch.id}`);
  };
  const copyToOthers = async () => {
    const sure = await confirm({
      title: 'Apply this crop to all photos?',
      text: 'Every other photo with a face gets the same head size, position and extra tilt. This replaces their current crops.',
      yes: 'Replace their crops',
    });
    if (!sure) return;
    if (changed) workspace.setCrop(photo.fingerprint, crop);
    workspace.applyToAll(photo.fingerprint);
  };

  const { zoom, closest, heightAt } = zoomScale(size, crop);
  const tilt = tiltFrom(quarter, crop.angle);
  const problems = warnings(photo).filter((problem) => problem !== TOO_FEW_PIXELS);

  return (
    <div className="grid gap-x-8 gap-y-5 lg:grid-cols-12 lg:grid-rows-[auto_1fr]">
      <div className="min-w-0 lg:col-span-8">
        <CropStage
          src={prepared.preview}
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
                const height = heightAt(Number(event.target.value));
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
        {photo.background && (
          <div className="flex items-center gap-4">
            <div className="relative w-24 shrink-0 bg-mist" style={{ aspectRatio: aspect }}>
              {photo.cutout && !changed && (
                <CutoutImage src={photo.cutout.preview} alt="With the new background" colour={photo.background.colour} />
              )}
            </div>
            <p className="text-sm text-pretty text-graphite">
              {photo.cutout && !changed ? 'With the new background.' : photo.cutoutFailed ? 'The background could not be removed.' : 'The new background follows after your changes.'}
            </p>
          </div>
        )}
        <BackgroundActions photo={photo} />
        <Toggle checked={showGuide} onChange={setShowGuide}>
          Show face guide
        </Toggle>
        <Button className="w-full" disabled={busy} onClick={saveAndContinue}>
          {next ? 'Done, check next' : 'Done'}
        </Button>
        {action.error && <ErrorNotice error={action.error} />}
        <div className="border-t border-line">
          <ActionRow
            icon="reset"
            disabled={busy || (!changed && !photo.edited)}
            onClick={() => {
              startFrom(workspace.resetCrop(photo.fingerprint) ?? saved);
            }}
          >
            Reset to automatic crop
          </ActionRow>
          <ActionRow
            icon="face"
            disabled={busy}
            busy={running === 'find'}
            onClick={() =>
              action.mutate({
                name: 'find',
                work: async () => startFrom((await workspace.findFaceIn(photo.fingerprint, crop)) ?? crop),
              })
            }
          >
            Find the face in this frame
          </ActionRow>
          {photos.length > 1 && (
            <ActionRow icon="copy" disabled={busy || !prepared.face} onClick={() => void copyToOthers()}>
              Apply to all photos
            </ActionRow>
          )}
          <ActionRow
            icon="hide"
            disabled={busy}
            busy={running === 'skip'}
            onClick={() => {
              setWanted(saved);
              action.mutate({ name: 'skip', work: () => workspace.skip(photo.fingerprint) });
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

interface ActionRowProps {
  icon: IconName;
  children: string;
  disabled?: boolean;
  /** Whether this action is running. */
  busy?: boolean;
  onClick: () => void;
}

function ActionRow({ icon, children, busy = false, ...button }: ActionRowProps) {
  return (
    <button
      type="button"
      className="flex min-h-12 w-full items-center gap-3 border-b border-line text-left font-semibold transition-colors duration-150 not-disabled:hover:text-cobalt disabled:not-aria-busy:cursor-not-allowed disabled:not-aria-busy:text-edge aria-busy:cursor-progress"
      aria-busy={busy || undefined}
      {...button}
    >
      {busy ? <Spinner /> : <Icon name={icon} />}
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
