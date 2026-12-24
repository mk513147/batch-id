import type { Batch, Photo, Preset } from '@batch-id/contracts';
import { Link } from 'react-router';
import { formatBytes } from '../../lib/format.ts';
import { DownloadLink } from '../batches/DownloadLink.tsx';
import { photoFile } from './photo-api.ts';
import { warnings } from './photo-status.ts';
import { PhotoImage } from './PhotoImage.tsx';

function PhotoStatus({ photo }: { photo: Photo }) {
  if (photo.status === 'processing') return <p className="text-slate-600">Processing…</p>;
  if (photo.status === 'skipped') return <p className="text-slate-600">Left out</p>;
  if (photo.status === 'failed') return <p className="text-red-800">This file could not be processed</p>;
  const problems = warnings(photo);
  if (problems.length > 0) return <p className="text-amber-800">Check: {problems.join('. ')}</p>;
  return <p className="text-green-800">Ready</p>;
}

function FinalPhoto({ batchId, photo }: { batchId: string; photo: Photo }) {
  if (!photo.output) return null;
  const { status, format, bytes } = photo.output;
  if (status === 'rendering') return <p className="text-slate-600">Making the final photo…</p>;
  if (status === 'failed') return <p className="text-red-800">The final photo could not be made. Try again.</p>;
  return (
    <DownloadLink href={photoFile(batchId, photo.id, 'output')} label={`Download ${photo.name}`}>
      Download {format.toUpperCase()}
      {bytes !== null && ` (${formatBytes(bytes)})`}
    </DownloadLink>
  );
}

function PhotoCard({ batchId, photo, preset }: { batchId: string; photo: Photo; preset: Preset | null }) {
  const { size, crop } = photo;
  return (
    <li className="space-y-1">
      {size && crop && preset && (
        <Link to={`/batches/${batchId}/photos/${photo.id}`} aria-label={`Edit ${photo.name}`} className="block">
          <div
            className={`@container-size relative overflow-hidden rounded-md bg-slate-200 ${photo.status === 'skipped' ? 'opacity-40' : ''}`}
            style={{ aspectRatio: preset.width / preset.height }}
          >
            {photo.hasPreview && <PhotoImage src={photoFile(batchId, photo.id, 'preview')} alt="" size={size} crop={crop} />}
          </div>
        </Link>
      )}
      <p className="break-all">{photo.name}</p>
      <PhotoStatus photo={photo} />
      <FinalPhoto batchId={batchId} photo={photo} />
    </li>
  );
}

export function PhotoGrid({ batch }: { batch: Batch }) {
  const { photos } = batch;
  const count = (status: Photo['status']) => photos.filter((photo) => photo.status === status).length;
  const processing = count('processing');
  const done = photos.length - processing;
  const skipped = count('skipped');
  return (
    <section aria-label="Photos" className="space-y-4">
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
          {skipped > 0 && `, ${skipped} left out`}
        </p>
      )}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-6">
        {photos.map((photo) => (
          <PhotoCard key={photo.id} batchId={batch.id} photo={photo} preset={batch.preset} />
        ))}
      </ul>
    </section>
  );
}
