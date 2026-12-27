import type { PhotoFlag } from '@batch-id/contracts';
import type { PhotoView } from '../workspace/photo-view.ts';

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
  unclear_background: 'A part of the person may be missing',
};

/** What a person should look at. A photo they have already checked keeps only the warning about its pixels. */
export function warnings({ status, flags, cutoutFailed }: PhotoView): string[] {
  if (status === 'ready') return flags.includes('low_resolution') ? [TOO_FEW_PIXELS] : [];
  return status === 'needs_review' ? flags.map((flag) => (cutoutFailed && flag === 'unclear_background' ? 'The background could not be removed' : FLAG_TEXT[flag])) : [];
}
