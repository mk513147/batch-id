import {
  EYES_FROM_CROWN,
  largestCropHeight,
  MIN_CROP_HEIGHT,
  moveCrop,
  type Crop,
  type CropEdit,
  type Preset,
  type Size,
} from '@batch-id/contracts';
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { CropMarks } from '../../components/CropMarks.tsx';
import { PhotoImage } from './PhotoImage.tsx';

const MAX_ZOOM = 20;
const KEY_STEP = 0.01;

export type EditCrop = (change: (crop: Crop) => CropEdit) => void;

/** Zooms by a factor above 1 to enlarge the face, within what the photo allows. */
export function zoomCrop(size: Size, crop: Crop, factor: number): CropEdit {
  const largest = largestCropHeight(size, crop.width / crop.height, crop.angle);
  const smallest = Math.min(largest, Math.max(MIN_CROP_HEIGHT, largest / MAX_ZOOM));
  return { ...crop, height: Math.min(largest, Math.max(smallest, crop.height / factor)) };
}

/** Where the preset wants the eyes and head. Shown over the photo and not part of it. */
function Guide({ preset }: { preset: Preset }) {
  const crown = preset.eyeLine - preset.headHeight * EYES_FROM_CROWN;
  return (
    <>
      <div className="absolute inset-x-0 border-t border-dashed border-butter" style={{ top: `${preset.eyeLine * 100}%` }} />
      <div
        className="absolute left-1/2 aspect-3/4 -translate-x-1/2 rounded-[50%] border border-dashed border-butter"
        style={{ top: `${crown * 100}%`, height: `${preset.headHeight * 100}%` }}
      />
    </>
  );
}

interface CropStageProps {
  src: string;
  name: string;
  size: Size;
  crop: Crop;
  preset: Preset;
  showGuide: boolean;
  onEdit: EditCrop;
}

/** The photo behind a fixed frame. Drag to move it, scroll or pinch to zoom, or use the arrow, + and - keys. */
export function CropStage({ src, name, size, crop, preset, showGuide, onEdit }: CropStageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  // React listens for wheel events passively, which would let the page scroll as well.
  useEffect(() => {
    const element = stage.current!;
    const zoom = (event: WheelEvent) => {
      event.preventDefault();
      onEdit((current) => zoomCrop(size, current, Math.exp(-event.deltaY / 500)));
    };
    element.addEventListener('wheel', zoom, { passive: false });
    return () => element.removeEventListener('wheel', zoom);
  }, [size, onEdit]);

  /** Middle of all fingers, and their distance from it. */
  const gesture = () => {
    const points = [...pointers.current.values()];
    const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    return { x, y, spread: points.length > 1 ? Math.hypot(points[0]!.x - x, points[0]!.y - y) : 0 };
  };

  const move = (event: PointerEvent) => {
    if (!pointers.current.has(event.pointerId)) return;
    const before = gesture();
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = gesture();
    const box = frame.current!.getBoundingClientRect();
    const [middleX, middleY] = [box.x + box.width / 2, box.y + box.height / 2];
    onEdit((current) => {
      const zoomed = before.spread > 0 && after.spread > 0 ? zoomCrop(size, current, after.spread / before.spread) : current;
      // Pixels of the photo per pixel on screen. What was under the fingers stays under them.
      const [oldScale, newScale] = [current.height / box.height, zoomed.height / box.height];
      return moveCrop(
        zoomed,
        (before.x - middleX) * oldScale - (after.x - middleX) * newScale,
        (before.y - middleY) * oldScale - (after.y - middleY) * newScale,
      );
    });
  };

  const release = (event: PointerEvent) => pointers.current.delete(event.pointerId);

  const press = (event: KeyboardEvent) => {
    const step = event.shiftKey ? KEY_STEP * 5 : KEY_STEP;
    const shift = (across: number, down: number) =>
      onEdit((current) => moveCrop(current, across * current.height, down * current.height));
    const keys: Record<string, () => void> = {
      ArrowLeft: () => shift(step, 0),
      ArrowRight: () => shift(-step, 0),
      ArrowUp: () => shift(0, step),
      ArrowDown: () => shift(0, -step),
      '+': () => onEdit((current) => zoomCrop(size, current, 1.05)),
      '=': () => onEdit((current) => zoomCrop(size, current, 1.05)),
      '-': () => onEdit((current) => zoomCrop(size, current, 1 / 1.05)),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  return (
    <div
      ref={stage}
      role="application"
      aria-label={`Position ${name}. Use the arrow keys to move the photo and plus or minus to zoom.`}
      tabIndex={0}
      className="grid h-(--stage) cursor-grab [--stage:min(48vh,36rem)] lg:[--stage:min(70vh,36rem)] touch-none place-items-center overflow-hidden rounded-panel bg-studio active:cursor-grabbing"
      onKeyDown={press}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
    >
      {/* As large as fits: limited by the stage's height for tall photos and by its width for wide ones. */}
      <div
        ref={frame}
        className="@container-size relative"
        style={{ aspectRatio: preset.width / preset.height, width: `min(80%, ${(preset.width / preset.height) * 0.8} * var(--stage))` }}
      >
        <PhotoImage src={src} alt={name} size={size} crop={crop} />
        <div className="pointer-events-none absolute inset-0 outline-1 outline-white/70 [box-shadow:0_0_0_100vmax_rgb(27_30_38/0.72)]">
          {showGuide && <Guide preset={preset} />}
          <CropMarks className="text-white" />
        </div>
      </div>
    </div>
  );
}
