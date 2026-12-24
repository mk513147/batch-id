import type { Photo, PhotoFlag } from '@batch-id/contracts';

export const TOO_FEW_PIXELS = 'Too few pixels for this photo size';

const FLAG_TEXT: Record<PhotoFlag, string> = {
  no_face: 'No face found',
  multiple_faces: 'More than one face',
  low_confidence: 'Face not clearly visible',
  blurry: 'Blurry',
  low_resolution: TOO_FEW_PIXELS,
  excessive_tilt: 'Head strongly tilted',
  turned_away: 'Not facing the camera',
  tight_framing: 'Too little space around the head',
};

/** What a person should look at. A photo they have already checked keeps only the warning about its pixels. */
export function warnings(photo: Photo): string[] {
  if (photo.status === 'ready') return photo.flags.includes('low_resolution') ? [TOO_FEW_PIXELS] : [];
  if (photo.status !== 'needs_review') return [];
  // Without flags, a second automatic alignment has failed.
  return photo.flags.length > 0 ? photo.flags.map((flag) => FLAG_TEXT[flag]) : ['Automatic alignment did not work'];
}

/** Photos that will be part of the final set. */
export const isIncluded = (photo: Photo) => photo.status === 'ready' || photo.status === 'needs_review';
