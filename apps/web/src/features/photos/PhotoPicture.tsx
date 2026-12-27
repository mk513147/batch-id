import type { PhotoView } from '../workspace/photo-view.ts';
import { finishedFile } from './photo-api.ts';
import { CutoutImage, FinishedImage, PhotoImage } from './PhotoImage.tsx';

/** How a photo looks now, for a frame in the shape of the photo size: from its original, or else as it was saved. */
export function PhotoPicture({ batchId, photo, alt = '' }: { batchId: string; photo: PhotoView; alt?: string }) {
  const { prepared, finished, cutout, background } = photo;
  if (cutout && background) return <CutoutImage src={cutout.preview} alt={alt} colour={background.colour} />;
  if (prepared) return <PhotoImage src={prepared.preview} alt={alt} size={prepared.size} crop={prepared.crop} />;
  return finished && <FinishedImage src={finishedFile(batchId, finished.photoId)} alt={alt} />;
}
