import type { Batch } from '@batch-id/contracts';
import { Link } from 'react-router';
import { buttonClass } from '../../components/Button.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
import { formatDateTime } from '../../lib/format.ts';

/** Shown instead of a batch that expired or was deleted. Claims nothing before storage has confirmed it. */
export function ClosedBatch({ batch }: { batch: Batch }) {
  return (
    <>
      <PageHeader
        title={batch.deletedAt ? 'This batch was deleted' : 'This batch is being deleted'}
        text={
          <p role="status">
            {batch.deletedAt
              ? `All its files were deleted by ${formatDateTime(batch.deletedAt)}.`
              : 'Its photos can no longer be opened. This page tells you when all files are gone.'}
          </p>
        }
      />
      <Link className={buttonClass('quiet', 'mt-8')} to="/batches">
        All batches
      </Link>
    </>
  );
}
