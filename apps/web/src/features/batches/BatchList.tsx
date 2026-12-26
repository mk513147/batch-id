import type { BatchSummary } from '@batch-id/contracts';
import { Link } from 'react-router';
import { Icon } from '../../components/Icon.tsx';
import { Meter } from '../../components/Meter.tsx';
import { formatDateTime, formatPhotos, formatTimeLeft, hoursUntil } from '../../lib/format.ts';

/** Batches with less time than this are pointed out. */
const EXPIRES_SOON_HOURS = 12;

function progress(batch: BatchSummary): string {
  if (batch.status === 'open') return batch.finished > 0 ? `${formatPhotos(batch.finished)} ready to download` : 'No finished photos yet';
  if (batch.processing > 0) return `Processing: ${batch.photoCount - batch.processing} of ${batch.photoCount} done`;
  const parts = [];
  if (batch.needsReview > 0) parts.push(`${batch.needsReview} to check`);
  if (batch.finished > 0) parts.push(`${formatPhotos(batch.finished)} ready to download`);
  return parts.join(', ') || 'Processed';
}

/** A dot that tells batches apart at a glance. The text next to it says the same. */
function dotColour(batch: BatchSummary): string {
  if (batch.status === 'open' && batch.finished === 0) return 'ring-2 ring-inset ring-edge';
  if (batch.processing > 0) return 'bg-cobalt animate-working';
  return batch.needsReview > 0 ? 'bg-amber-500' : 'bg-green-700';
}

function Retention({ batch }: { batch: BatchSummary }) {
  if (batch.status === 'deleted') return <p className="text-graphite">Deleted {formatDateTime(batch.deletedAt!)}</p>;
  if (batch.status === 'deleting') return <p className="text-graphite">Deleting files…</p>;
  const soon = hoursUntil(batch.expiresAt) < EXPIRES_SOON_HOURS;
  return (
    <>
      <p className={`first-letter:uppercase ${soon ? 'font-semibold text-amber-800' : ''}`}>{formatTimeLeft(batch.expiresAt)}</p>
      <p className="text-sm text-graphite">Deleted automatically {formatDateTime(batch.expiresAt)}</p>
    </>
  );
}

export function BatchList({ batches }: { batches: BatchSummary[] }) {
  return (
    <ul className="border-t border-line">
      {batches.map((batch) => {
        const available = batch.status === 'open' || batch.status === 'submitted';
        const title = `${formatPhotos(batch.photoCount)}, ${formatDateTime(batch.createdAt)}`;
        return (
          <li
            key={batch.id}
            className="group relative grid gap-x-6 gap-y-1.5 border-b border-line py-5 pr-10 transition-colors duration-150 has-[a:hover]:border-cobalt md:grid-cols-12 md:items-center"
          >
            <div className="md:col-span-4">
              {available ? (
                // Covers the whole row, so any place in it can be clicked.
                <Link className="font-semibold transition-colors duration-150 hover:text-cobalt after:absolute after:inset-0" to={`/batches/${batch.id}`}>
                  {title}
                </Link>
              ) : (
                <p className="font-medium text-graphite">{title}</p>
              )}
              {available && batch.presetName && <p className="text-graphite">{batch.presetName}</p>}
            </div>
            {available && (
              <div className="md:col-span-4">
                <p className="flex items-center gap-2.5">
                  <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${dotColour(batch)}`} />
                  {progress(batch)}
                </p>
                {batch.processing > 0 && (
                  <Meter label="Photos processed" value={batch.photoCount - batch.processing} max={batch.photoCount} className="mt-2 w-40" />
                )}
              </div>
            )}
            <div className="text-pretty md:col-span-4 md:col-start-9">
              <Retention batch={batch} />
            </div>
            {available && (
              <Icon
                name="arrow"
                className="absolute top-1/2 right-1 size-5 -translate-y-1/2 transition-transform duration-200 ease-snap group-has-[a:hover]:translate-x-1 group-has-[a:hover]:text-cobalt"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
