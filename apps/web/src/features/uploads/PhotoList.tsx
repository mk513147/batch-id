import type { Photo, PhotoFlag } from '@batch-id/contracts';

const FLAG_TEXT: Record<PhotoFlag, string> = {
  no_face: 'No face found',
  multiple_faces: 'More than one face. The largest was used',
  low_confidence: 'Face not clearly visible',
  blurry: 'Blurry',
  low_resolution: 'Too few pixels for this photo size',
  excessive_tilt: 'Head strongly tilted',
  turned_away: 'Not facing the camera',
  tight_framing: 'Too little space around the head',
};

function PhotoResult({ photo }: { photo: Photo }) {
  switch (photo.status) {
    case 'ready':
      return <span className="text-green-800">Ready</span>;
    case 'needs_review':
      return <span className="text-amber-800">Check: {photo.flags.map((flag) => FLAG_TEXT[flag]).join('. ')}</span>;
    case 'failed':
      return <span className="text-red-800">This file could not be processed</span>;
    case 'skipped':
      return <span className="text-slate-600">Skipped</span>;
    default:
      return <span className="text-slate-600">Processing…</span>;
  }
}

export function PhotoList({ photos }: { photos: Photo[] }) {
  const count = (status: Photo['status']) => photos.filter((photo) => photo.status === status).length;
  const processing = count('processing');
  const done = photos.length - processing;
  return (
    <section aria-label="Results" className="space-y-4">
      {processing > 0 ? (
        <div className="flex items-center gap-4">
          <progress className="h-2 grow accent-blue-700" aria-label="Processing photos" value={done} max={photos.length} />
          <span role="status">
            {done} of {photos.length} processed
          </span>
        </div>
      ) : (
        <p role="status">
          {count('ready')} ready, {count('needs_review')} to check, {count('failed')} failed
        </p>
      )}
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-300">
        {photos.map((photo) => (
          <li key={photo.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
            <span className="min-w-0 grow basis-48 break-all">{photo.name}</span>
            <PhotoResult photo={photo} />
          </li>
        ))}
      </ul>
    </section>
  );
}
