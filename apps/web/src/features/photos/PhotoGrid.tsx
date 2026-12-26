import type { Batch, Photo, Preset } from '@batch-id/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { CropMarks } from '../../components/CropMarks.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Meter } from '../../components/Meter.tsx';
import { formatBytes } from '../../lib/format.ts';
import { DownloadLink } from '../batches/DownloadLink.tsx';
import { photoFile } from './photo-api.ts';
import { warnings } from './photo-status.ts';
import { PhotoImage } from './PhotoImage.tsx';

function PhotoStatus({ photo }: { photo: Photo }) {
  if (photo.status === 'processing') return <p className="text-graphite">Processing…</p>;
  if (photo.status === 'skipped') return <p className="text-graphite">Left out</p>;
  if (photo.status === 'failed') return <p className="text-red-800">This file could not be processed</p>;
  const problems = warnings(photo);
  if (problems.length > 0) return <p className="font-medium text-pretty text-amber-800">Check: {problems.join('. ')}</p>;
  return <p className="text-green-800">Ready</p>;
}

function FinalPhoto({ batchId, photo }: { batchId: string; photo: Photo }) {
  if (!photo.output) return null;
  const { status, format, bytes } = photo.output;
  if (status === 'rendering') return <p className="animate-working text-graphite">Making the final photo…</p>;
  if (status === 'failed') return <p className="text-red-800">The final photo could not be made. Try again.</p>;
  return (
    <DownloadLink
      href={photoFile(batchId, photo.id, 'output')}
      label={`Download ${photo.name}`}
      className="text-link inline-flex min-h-11 items-center"
    >
      Download {format.toUpperCase()}
      {bytes !== null && ` (${formatBytes(bytes)})`}
    </DownloadLink>
  );
}

function PhotoCard({ batchId, photo, preset }: { batchId: string; photo: Photo; preset: Preset | null }) {
  const { size, crop, status } = photo;
  const shape = { aspectRatio: preset ? preset.width / preset.height : 7 / 9 };
  return (
    <li className="min-w-0">
      {size && crop && preset ? (
        <Link to={`/batches/${batchId}/photos/${photo.id}`} aria-label={`Edit ${photo.name}`} className="group relative block">
          <CropMarks snap />
          <div className={`@container-size relative overflow-hidden bg-mist ${status === 'skipped' ? 'opacity-35' : ''}`} style={shape}>
            {photo.hasPreview && <PhotoImage src={photoFile(batchId, photo.id, 'preview')} alt="" size={size} crop={crop} />}
          </div>
          {status === 'needs_review' && (
            <span className="absolute top-2 left-2 grid size-7 animate-pop place-items-center rounded-full bg-butter text-ink">
              <Icon name="alert" />
            </span>
          )}
        </Link>
      ) : (
        <div className="relative grid place-items-center overflow-hidden bg-mist text-edge" style={shape}>
          <Icon name={status === 'failed' ? 'close' : 'face'} className="size-10" />
          {status === 'processing' && <span aria-hidden="true" className="absolute inset-x-0 h-0.5 animate-scan bg-cobalt" />}
        </div>
      )}
      <p className="mt-3 truncate font-semibold" title={photo.name}>
        {photo.name}
      </p>
      <div className="text-sm">
        <PhotoStatus photo={photo} />
        <FinalPhoto batchId={batchId} photo={photo} />
      </div>
    </li>
  );
}

type Filter = 'all' | 'needs_review' | 'ready';

export function PhotoGrid({ batch }: { batch: Batch }) {
  const { photos } = batch;
  const [filter, setFilter] = useState<Filter>('all');
  const count = (status: Photo['status']) => photos.filter((photo) => photo.status === status).length;
  const processing = count('processing');
  const done = photos.length - processing;
  const skipped = count('skipped');
  const filters: [Filter, string, number][] = [
    ['all', 'All', photos.length],
    ['needs_review', 'To check', count('needs_review')],
    ['ready', 'Ready', count('ready')],
  ];
  // Offered only while it separates something. Checking the last photo brings all of them back.
  const useful = filters.slice(1).every(([, , amount]) => amount > 0);
  const shown = useful && filter !== 'all' ? photos.filter((photo) => photo.status === filter) : photos;
  return (
    <section aria-label="Photos" className="space-y-6">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {processing > 0 ? (
          <div className="flex grow items-center gap-4">
            <Meter label="Processing photos" value={done} max={photos.length} className="min-w-0 grow" />
            <span role="status" className="tabular-nums">
              {done} of {photos.length} processed
            </span>
          </div>
        ) : (
          <p role="status" className="font-semibold">
            {count('ready')} ready, {count('needs_review')} to check, {count('failed')} failed
            {skipped > 0 && `, ${skipped} left out`}
          </p>
        )}
        {useful && (
          <div role="group" aria-label="Show" className="flex rounded-control bg-mist p-1">
            {filters.map(([value, text, amount]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                className="min-h-10 rounded-lg px-3 font-semibold text-graphite transition duration-150 hover:text-ink aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-sm"
                onClick={() => setFilter(value)}
              >
                {text} <span className="font-normal tabular-nums">{amount}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-5 gap-y-8 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
        {shown.map((photo) => (
          <PhotoCard key={photo.id} batchId={batch.id} photo={photo} preset={batch.preset} />
        ))}
      </ul>
    </section>
  );
}
