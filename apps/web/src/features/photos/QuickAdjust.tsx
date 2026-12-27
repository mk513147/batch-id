import { fitCrop, moveCrop, normalAngle, type Crop, type CropEdit, type Preset } from '@batch-id/contracts';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Link } from 'react-router';
import { CropMarks } from '../../components/CropMarks.tsx';
import { Icon, type IconName } from '../../components/Icon.tsx';
import { Spinner } from '../../components/Spinner.tsx';
import { errorMessage } from '../../lib/api-client.ts';
import { isSameCrop, needsCutout, type PhotoView, type Prepared } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { nearestQuarter, tiltFrom, zoomScale } from './crop-controls.ts';
import { Guide } from './CropStage.tsx';
import { CutoutImage, PhotoImage } from './PhotoImage.tsx';

/** A mouse that moves less than this has clicked. */
const DRAG_FROM_PIXELS = 4;
/** Just under half a quarter turn, where it would be unclear which one the tilt is measured from. */
const MAX_TILT = 44.9;

interface Drag {
  x: number;
  y: number;
  crop: Crop;
  /** Pixels of the photo per pixel on screen. */
  scale: number;
  moving: boolean;
}

interface QuickAdjustProps {
  batchId: string;
  photo: PhotoView;
  prepared: Prepared;
  preset: Preset;
  /** Called before each change is kept. */
  onAdjust: () => void;
}

/**
 * A photo in the grid that can be moved, tilted and zoomed right there. A click still opens the editor.
 * Changes are shown at once, but kept only when the mouse or key is released, so the other photos are not
 * drawn again for every step.
 */
export function QuickAdjust({ batchId, photo, prepared, preset, onAdjust }: QuickAdjustProps) {
  const { workspace } = useWorkspace();
  const { size, crop: kept } = prepared;
  const { fingerprint, name } = photo;
  const aspect = preset.width / preset.height;
  const fit = (crop: CropEdit) => fitCrop(size, aspect, crop);

  /**
   * What the user asked for. Tilting can force a smaller crop, and keeping the request lets it grow back.
   * `during` is the kept crop that an unfinished change started from. A crop changed elsewhere wins.
   */
  const [asked, setAsked] = useState<{ crop: CropEdit; during: Crop | null }>();
  const base = asked && (asked.during === kept || isSameCrop(fit(asked.crop), kept)) ? asked.crop : kept;
  const crop = fit(base);
  // Also when the edge of the photo stops the movement, so the user sees that dragging works.
  const changing = asked?.during === kept;

  const preview = (next: CropEdit) => setAsked({ crop: next, during: kept });
  const keep = (next: CropEdit) => {
    onAdjust();
    setAsked({ crop: next, during: null });
    workspace.setCrop(fingerprint, fit(next));
  };

  const drag = useRef<Drag>(undefined);
  const dragged = useRef(false);
  const cropAt = ({ x, y, crop: start, scale }: Drag, event: PointerEvent) =>
    fit(moveCrop(start, (x - event.clientX) * scale, (y - event.clientY) * scale));
  const press = (event: PointerEvent) => {
    dragged.current = false;
    // On touch screens, moving a finger over the photos scrolls the page.
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const scale = crop.height / event.currentTarget.getBoundingClientRect().height;
    drag.current = { x: event.clientX, y: event.clientY, crop, scale, moving: false };
  };
  const move = (event: PointerEvent) => {
    const now = drag.current;
    if (!now) return;
    if (!now.moving) {
      if (Math.hypot(event.clientX - now.x, event.clientY - now.y) < DRAG_FROM_PIXELS) return;
      now.moving = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    preview(cropAt(now, event));
  };
  const release = (event: PointerEvent) => {
    const now = drag.current;
    drag.current = undefined;
    if (!now?.moving) return;
    dragged.current = true;
    keep(cropAt(now, event));
  };
  const abandon = () => {
    drag.current = undefined;
    setAsked(undefined);
  };

  const { zoom, closest, heightAt } = zoomScale(size, crop);
  const quarter = nearestQuarter(kept.angle);
  const tilt = tiltFrom(quarter, crop.angle);
  const tilted = (value: number): CropEdit => ({ ...base, angle: normalAngle(quarter - value) });
  const zoomed = (value: number): CropEdit => ({ ...crop, height: heightAt(value) });
  const turn = (degrees: number) => keep({ ...base, angle: normalAngle(crop.angle - degrees) });

  // Asks the server only if the photo has been saved.
  const leaveOut = useMutation({ mutationFn: () => workspace.skip(fingerprint) });

  const editor = `/batches/${batchId}/photos/${fingerprint}`;
  return (
    <>
      <Link
        to={editor}
        aria-label={`Edit ${name}`}
        className="group relative block pointer-fine:cursor-grab pointer-fine:active:cursor-grabbing"
        draggable={false}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={abandon}
        onClick={(event) => {
          // Letting go after dragging also counts as a click. One made with the Enter key has no detail.
          if (dragged.current && event.detail > 0) event.preventDefault();
          dragged.current = false;
        }}
      >
        <CropMarks snap />
        <div className="@container-size relative overflow-hidden bg-mist" style={{ aspectRatio: aspect }}>
          {photo.cutout && photo.background && !changing && isSameCrop(photo.cutout.crop, crop) ? (
            <CutoutImage src={photo.cutout.preview} alt="" colour={photo.background.colour} />
          ) : (
            <PhotoImage src={prepared.preview} alt="" size={size} crop={crop} />
          )}
          {needsCutout(photo) && !changing && (
            <span className="absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-white" title="Background still to be removed">
              <Spinner className="size-4" />
            </span>
          )}
          {changing && <Guide preset={preset} />}
        </div>
        {photo.status === 'needs_review' && (
          <span className="absolute top-2 left-2 grid size-7 animate-pop place-items-center rounded-full bg-butter text-ink">
            <Icon name="alert" />
          </span>
        )}
      </Link>
      <div className="mt-2 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 text-sm font-semibold">
        <span aria-hidden="true">Tilt</span>
        <Slider
          label={`Tilt ${name}`}
          text={`${tilt.toFixed(1)}°`}
          min={-MAX_TILT}
          max={MAX_TILT}
          step={0.1}
          value={tilt}
          onPreview={(value) => preview(tilted(value))}
          onKeep={(value) => keep(tilted(value))}
        />
        <Value>{`${tilt.toFixed(1)}°`}</Value>
        <span aria-hidden="true">Zoom</span>
        <Slider
          label={`Zoom ${name}`}
          text={`${(2 ** zoom).toFixed(1)}×`}
          min={0}
          max={closest}
          step={0.01}
          value={zoom}
          onPreview={(value) => preview(zoomed(value))}
          onKeep={(value) => keep(zoomed(value))}
        />
        <Value>{`${(2 ** zoom).toFixed(1)}×`}</Value>
      </div>
      <div className="mt-1 grid grid-cols-5 gap-1">
        <Tool icon="turnLeft" label={`Turn ${name} left`} onClick={() => turn(-90)} />
        <Tool icon="turnRight" label={`Turn ${name} right`} onClick={() => turn(90)} />
        <Tool
          icon="reset"
          label={`Reset ${name} to the automatic crop`}
          disabled={!photo.edited}
          onClick={() => {
            onAdjust();
            setAsked(undefined);
            workspace.resetCrop(fingerprint);
          }}
        />
        <Link to={editor} aria-label={`Open ${name} in the editor`} title="Open in the editor" className={TOOL}>
          <Icon name="open" />
        </Link>
        <Tool icon="hide" label={`Leave ${name} out`} busy={leaveOut.isPending} onClick={() => leaveOut.mutate()} />
      </div>
      {leaveOut.error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {errorMessage(leaveOut.error)}
        </p>
      )}
    </>
  );
}

const TOOL =
  'grid min-h-10 place-items-center rounded-lg bg-mist transition duration-150 hover:bg-sky disabled:cursor-not-allowed disabled:text-edge disabled:hover:bg-mist';
const TOOL_TITLES = { turnLeft: 'Turn left', turnRight: 'Turn right', reset: 'Reset to automatic crop', hide: 'Leave this photo out' } satisfies Partial<Record<IconName, string>>;

interface ToolProps {
  icon: keyof typeof TOOL_TITLES;
  label: string;
  disabled?: boolean;
  busy?: boolean;
  onClick: () => void;
}

function Tool({ icon, label, disabled = false, busy = false, onClick }: ToolProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={busy || undefined}
      title={TOOL_TITLES[icon]}
      className={TOOL}
      disabled={disabled || busy}
      onClick={onClick}
    >
      {busy ? <Spinner /> : <Icon name={icon} />}
    </button>
  );
}

/** Wide enough for every value, so the sliders do not change length. The slider itself reads it out. */
const Value = ({ children }: { children: string }) => (
  <span aria-hidden="true" className="min-w-10 text-right font-normal text-graphite tabular-nums">
    {children}
  </span>
);

interface SliderProps {
  label: string;
  /** The value as read out. */
  text: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** While the slider moves. */
  onPreview: (value: number) => void;
  /** When it is let go, and after each press of a key. */
  onKeep: (value: number) => void;
}

function Slider({ label, text, value, onPreview, onKeep, ...range }: SliderProps) {
  const input = useRef<HTMLInputElement>(null);
  // React calls every step a change. The browser's own event comes only at the end.
  useEffect(() => {
    const element = input.current!;
    const finish = () => onKeep(Number(element.value));
    element.addEventListener('change', finish);
    return () => element.removeEventListener('change', finish);
  }, [onKeep]);
  return (
    <input
      ref={input}
      type="range"
      aria-label={label}
      aria-valuetext={text}
      className="slider h-9!"
      {...range}
      value={value}
      onChange={(event) => onPreview(Number(event.target.value))}
    />
  );
}
