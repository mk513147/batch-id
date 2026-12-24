import type { BatchSummary } from '@batch-id/contracts';
import { Link } from 'react-router';
import { formatDateTime, formatPhotos, formatTimeLeft, hoursUntil } from '../../lib/format.ts';

/** Batches with less time than this are pointed out. */
const EXPIRES_SOON_HOURS = 12;

function progress(batch: BatchSummary): string {
  if (batch.status === 'open') return 'Not processed yet';
  if (batch.processing > 0) return `Processing: ${batch.photoCount - batch.processing} of ${batch.photoCount} done`;
  const parts = [];
  if (batch.needsReview > 0) parts.push(`${batch.needsReview} to check`);
  if (batch.finished > 0) parts.push(`${formatPhotos(batch.finished)} ready to download`);
  return parts.join(', ') || 'Processed';
}

function Retention({ batch }: { batch: BatchSummary }) {
  if (batch.status === 'deleted') return <p className="text-slate-600">Deleted {formatDateTime(batch.deletedAt!)}</p>;
  if (batch.status === 'deleting') return <p className="text-slate-600">Deleting files…</p>;
  const soon = hoursUntil(batch.expiresAt) < EXPIRES_SOON_HOURS;
  return (
    <p className={soon ? 'text-amber-800' : 'text-slate-600'}>
      Deleted automatically {formatDateTime(batch.expiresAt)} ({formatTimeLeft(batch.expiresAt)})
    </p>
  );
}

export function BatchList({ batches }: { batches: BatchSummary[] }) {
  return (
    <ul className="divide-y divide-slate-300 border-y border-slate-300">
      {batches.map((batch) => {
        const available = batch.status === 'open' || batch.status === 'submitted';
        const title = `${formatPhotos(batch.photoCount)}, ${formatDateTime(batch.createdAt)}`;
        return (
          <li key={batch.id} className="py-3">
            {available ? (
              <Link className="font-medium text-blue-700 underline" to={`/batches/${batch.id}`}>
                {title}
              </Link>
            ) : (
              <p className="font-medium">{title}</p>
            )}
            {available && (
              <p>
                {batch.presetName && `${batch.presetName}. `}
                {progress(batch)}
              </p>
            )}
            <Retention batch={batch} />
          </li>
        );
      })}
    </ul>
  );
}
