import { hasEnoughPixels, type Batch, type Crop, type OutputFormat, type PhotoFlag, type Preset, type Size } from '@batch-id/contracts';
import type { Face } from '../../processing/faces.ts';
import type { FileProblem, OpenedPhoto } from './open-file.ts';

export type PhotoFailure = FileProblem | 'failed';

/** What was found in an original, and what the user has made of it. */
export interface Prepared {
  size: Size;
  autoCrop: Crop;
  crop: Crop;
  /** Without `low_resolution`, which depends on the current crop. */
  flags: PhotoFlag[];
  face: Face | null;
  /** Address of a smaller copy in this tab's memory. */
  preview: string;
}

/** A photo whose original is open in this tab. Neither `prepared` nor `failure`: not looked at yet. */
export interface LocalPhoto extends OpenedPhoto {
  prepared: Prepared | null;
  failure: PhotoFailure | null;
  /** Whether the user has checked it. */
  reviewed: boolean;
  skipped: boolean;
  /** Whether its finished photo could not be made. */
  saveFailed: boolean;
}

/** A photo as the pages show it: its original in this tab, its finished version on the server, or both. */
export interface PhotoView {
  fingerprint: string;
  name: string;
  /** `missing`: known to the server, but neither finished nor open here. */
  status: 'waiting' | 'ready' | 'needs_review' | 'failed' | 'skipped' | 'missing';
  failure: PhotoFailure | null;
  saveFailed: boolean;
  /** Null unless the original is open in this tab. */
  prepared: Prepared | null;
  /** Including `low_resolution`. */
  flags: PhotoFlag[];
  edited: boolean;
  /** The finished version on the server, which can be older than the crop shown. */
  finished: { photoId: string; format: OutputFormat; bytes: number | null } | null;
  /** Whether the finished version matches what is shown. */
  saved: boolean;
}

export const isSameCrop = (a: Omit<Crop, 'width'>, b: Omit<Crop, 'width'>) =>
  (['centreX', 'centreY', 'height', 'angle'] as const).every((key) => Math.abs(a[key] - b[key]) < 0.02);

export interface LocalWork {
  photos: readonly LocalPhoto[];
  /** Fingerprints in the order the photos were added, which saving must not change. */
  order: readonly string[];
  /** The size chosen in this tab. The server learns it when photos are saved. */
  preset: Preset | null;
}

export function viewPhotos(batch: Batch, { photos, order, preset }: LocalWork): PhotoView[] {
  const local = new Map(photos.map((photo) => [photo.fingerprint, photo]));
  const stored = new Map(batch.photos.map((photo) => [photo.fingerprint, photo]));
  const size = preset ?? batch.preset;
  const all = [...new Set([...order, ...stored.keys()])].filter((fingerprint) => local.has(fingerprint) || stored.has(fingerprint));
  return all.map((fingerprint): PhotoView => {
    const [mine, theirs] = [local.get(fingerprint), stored.get(fingerprint)];
    const output = theirs?.output?.status === 'ready' ? theirs.output : null;
    const finished = theirs && output ? { photoId: theirs.id, format: output.format, bytes: output.bytes } : null;
    const prepared = mine?.prepared ?? null;
    const flags = prepared ? [...prepared.flags] : [];
    if (prepared && size && !hasEnoughPixels(prepared.crop, size)) flags.push('low_resolution');
    const isCurrent =
      !mine || (prepared && theirs?.crop && size?.id === batch.preset?.id && isSameCrop(prepared.crop, theirs.crop));
    return {
      fingerprint,
      name: mine?.name ?? theirs!.name,
      status: mine ? localStatus(mine, flags) : finished ? 'ready' : theirs!.status === 'skipped' ? 'skipped' : 'missing',
      failure: mine?.failure ?? null,
      saveFailed: mine?.saveFailed ?? false,
      prepared,
      flags,
      edited: prepared !== null && !isSameCrop(prepared.crop, prepared.autoCrop),
      finished,
      saved: finished !== null && Boolean(isCurrent),
    };
  });
}

function localStatus({ prepared, failure, reviewed, skipped }: LocalPhoto, flags: PhotoFlag[]): PhotoView['status'] {
  if (skipped) return 'skipped';
  if (failure) return 'failed';
  if (!prepared) return 'waiting';
  return reviewed || flags.length === 0 ? 'ready' : 'needs_review';
}

/** Photos that can be saved now. */
export const isIncluded = (photo: PhotoView) => photo.prepared !== null && (photo.status === 'ready' || photo.status === 'needs_review');

export interface SaveChoices {
  format: OutputFormat;
  /** Also make photos with fewer pixels than the finished size, by enlarging them. */
  enlarge: boolean;
}

/** What saving would do. `small` photos are left out unless the user agrees to enlarge them. */
export function planSave(photos: PhotoView[], { format, enlarge }: SaveChoices) {
  const open = photos.filter((photo) => isIncluded(photo) && !(photo.saved && photo.finished?.format === format));
  const small = open.filter((photo) => photo.flags.includes('low_resolution') && !photo.saved);
  return { small, toSave: enlarge ? open : open.filter((photo) => !small.includes(photo)) };
}

/** Photos whose work would be lost with this tab. Once something is saved, photos left out as too small are not. */
export function unsavedPhotos(photos: PhotoView[]): PhotoView[] {
  const anySaved = photos.some((photo) => photo.saved);
  return photos.filter(
    (photo) =>
      photo.status === 'waiting' ||
      (isIncluded(photo) && !photo.saved && !(anySaved && !photo.edited && photo.flags.includes('low_resolution'))),
  );
}
