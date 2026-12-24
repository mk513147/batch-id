import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { BatchList } from './BatchList.tsx';
import { historyQuery } from './batches-api.ts';

const SHOWN = 5;

/** The newest batches, for the dashboard. */
export function RecentBatches() {
  const { data, error } = useInfiniteQuery(historyQuery);
  const batches = data?.pages[0]?.batches;
  return (
    <section aria-labelledby="recent-heading" className="mt-8 space-y-3">
      <h2 id="recent-heading" className="text-xl font-semibold">
        Recent batches
      </h2>
      {error && <ErrorNotice error={error} />}
      {!batches && !error && <p role="status">Loading…</p>}
      {batches?.length === 0 && <p className="text-slate-600">Batches you upload appear here.</p>}
      {batches && batches.length > 0 && <BatchList batches={batches.slice(0, SHOWN)} />}
      {batches && batches.length > SHOWN && (
        <Link className="inline-block text-blue-700 underline" to="/batches">
          All batches
        </Link>
      )}
    </section>
  );
}
