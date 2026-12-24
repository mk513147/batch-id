import type { Batch } from '@batch-id/contracts';
import { Link } from 'react-router';
import { formatDateTime } from '../../lib/format.ts';

/** Shown instead of a batch that expired or was deleted. Claims nothing before storage has confirmed it. */
export function ClosedBatch({ batch }: { batch: Batch }) {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{batch.deletedAt ? 'This batch was deleted' : 'This batch is being deleted'}</h1>
      <p role="status">
        {batch.deletedAt
          ? `All its files were deleted by ${formatDateTime(batch.deletedAt)}.`
          : 'Its photos can no longer be opened. This page tells you when all files are gone.'}
      </p>
      <Link className="text-blue-700 underline" to="/batches">
        All batches
      </Link>
    </div>
  );
}
