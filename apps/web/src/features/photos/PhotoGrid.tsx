import type { Preset } from '@batch-id/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { CropMarks } from '../../components/CropMarks.tsx';
import { Icon } from '../../components/Icon.tsx';
import { formatBytes } from '../../lib/format.ts';
import { DownloadLink } from '../batches/DownloadLink.tsx';
import { REJECTION_TEXT } from '../uploads/rejections.ts';
import { isIncluded, type PhotoView } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { BackgroundActions } from './BackgroundActions.tsx';
import { finishedFile } from './photo-api.ts';
import { warnings } from './photo-status.ts';
import { PhotoPicture } from './PhotoPicture.tsx';
import { QuickAdjust } from './QuickAdjust.tsx';

function PhotoStatus({ photo }: { photo: PhotoView }) {
  const { workspace } = useWorkspace();
  if (photo.status === 'waiting') return <p className="text-graphite">Not prepared yet</p>;
  if (photo.status === 'skipped') {
    return (
      <>
        <p className="text-graphite">Left out</p>
        {photo.prepared && (
          <button
            type="button"
            className="text-link min-h-9"
            aria-label={`Bring ${photo.name} back`}
            onClick={() => workspace.bringBack(photo.fingerprint)}
          >
            Bring it back
          </button>
        )}
      </>
    );
  }
  if (photo.status === 'missing') return <p className="text-pretty text-amber-800">Not saved. Choose its original again</p>;
  if (photo.failure) return <p className="text-pretty text-red-800">{REJECTION_TEXT[photo.failure]}</p>;
  const problems = warnings(photo);
  const { prepared } = photo;
  if (problems.length > 0) {
    return (
      <>
        <p className="font-medium text-pretty text-amber-800">Check: {problems.join('. ')}</p>
        {photo.status === 'needs_review' && prepared && (
          <button
            type="button"
            className="text-link min-h-9"
            aria-label={`Mark ${photo.name} as checked`}
            onClick={() => workspace.setCrop(photo.fingerprint, prepared.crop)}
          >
            Looks good
          </button>
        )}
      </>
    );
  }
  return <p className="text-green-800">{photo.saved ? 'Saved' : 'Ready'}</p>;
}

function FinishedPhoto({ batchId, photo }: { batchId: string; photo: PhotoView }) {
  const { finished, saved, saveFailed, name } = photo;
  if (saveFailed) return <p className="text-red-800">The finished photo could not be made. Try again.</p>;
  if (!finished) return null;
  if (!saved && isIncluded(photo)) return <p className="text-graphite">Your changes are not saved yet</p>;
  return (
    <DownloadLink
      href={finishedFile(batchId, finished.photoId)}
      label={`Download ${name}`}
    >
      Download {finished.format.toUpperCase()}
      {finished.bytes !== null && ` (${formatBytes(finished.bytes)})`}
    </DownloadLink>
  );
}

interface PhotoCardProps {
  batchId: string;
  photo: PhotoView;
  preset: Preset | null;
  onAdjust: () => void;
}

function PhotoCard({ batchId, photo, preset, onAdjust }: PhotoCardProps) {
  const { status, name, fingerprint, prepared, finished } = photo;
  const shape = { aspectRatio: preset ? preset.width / preset.height : 7 / 9 };
  return (
    <li className="min-w-0">
      {prepared && preset && status !== 'skipped' ? (
        <QuickAdjust batchId={batchId} photo={photo} prepared={prepared} preset={preset} onAdjust={onAdjust} />
      ) : prepared || finished ? (
        <Link to={`/batches/${batchId}/photos/${fingerprint}`} aria-label={`Edit ${name}`} className="group relative block">
          <CropMarks snap />
          <div className={`@container-size relative overflow-hidden bg-mist ${status === 'skipped' ? 'opacity-35' : ''}`} style={shape}>
            <PhotoPicture batchId={batchId} photo={photo} />
          </div>
        </Link>
      ) : (
        <div className="grid place-items-center bg-mist text-edge" style={shape}>
          <Icon name={status === 'failed' ? 'close' : 'face'} className="size-10" />
        </div>
      )}
      <p className="mt-3 truncate font-semibold" title={name}>
        {name}
      </p>
      <div className="text-sm">
        <PhotoStatus photo={photo} />
        <BackgroundActions photo={photo} />
        <FinishedPhoto batchId={batchId} photo={photo} />
      </div>
    </li>
  );
}

type Filter = 'all' | 'needs_review' | 'ready';

export function PhotoGrid() {
  const { batch, photos, preset } = useWorkspace();
  const [filter, setFilter] = useState<Filter>('all');
  // Photos adjusted while they are filtered stay in view, because adjusting one also marks it as checked.
  const [adjusted, setAdjusted] = useState<readonly string[]>([]);
  const count = (status: PhotoView['status']) => photos.filter((photo) => photo.status === status).length;
  const skipped = count('skipped');
  const filters: [Filter, string, number][] = [
    ['all', 'All', photos.length],
    ['needs_review', 'To check', count('needs_review')],
    ['ready', 'Ready', count('ready')],
  ];
  // Offered only while it separates something. Checking the last photo brings all of them back.
  const useful = filters.slice(1).every(([, , amount]) => amount > 0) || adjusted.length > 0;
  const shown =
    useful && filter !== 'all'
      ? photos.filter((photo) => photo.status === filter || adjusted.includes(photo.fingerprint))
      : photos;
  const adjust = (fingerprint: string) => {
    if (filter !== 'all' && !adjusted.includes(fingerprint)) setAdjusted([...adjusted, fingerprint]);
  };
  return (
    <section aria-label="Photos" className="space-y-6">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p role="status" className="font-semibold">
          {count('ready')} ready, {count('needs_review')} to check, {count('failed')} failed
          {skipped > 0 && `, ${skipped} left out`}
        </p>
        {useful && (
          <div role="group" aria-label="Show" className="flex rounded-control bg-mist p-1">
            {filters.map(([value, text, amount]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                className="min-h-10 rounded-lg px-3 font-semibold text-graphite transition duration-150 hover:text-ink aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-sm"
                onClick={() => {
                  setFilter(value);
                  setAdjusted([]);
                }}
              >
                {text} <span className="font-normal tabular-nums">{amount}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {photos.some(isIncluded) && (
        <p className="text-sm text-graphite">
          <span className="pointer-coarse:hidden">Drag a photo to move it, and zoom in if it has no room to move. </span>
          Tilt and zoom below it, or click it to open the full editor.
        </p>
      )}
      <ul className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 md:grid-cols-4">
        {shown.map((photo) => (
          <PhotoCard key={photo.fingerprint} batchId={batch.id} photo={photo} preset={preset} onAdjust={() => adjust(photo.fingerprint)} />
        ))}
      </ul>
    </section>
  );
}
