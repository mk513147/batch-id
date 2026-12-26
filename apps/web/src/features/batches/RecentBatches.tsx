import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { BatchList } from './BatchList.tsx';
import { historyQuery } from './batches-api.ts';

const SHOWN = 5;

/** The newest batches, for the dashboard. */
export function RecentBatches() {
  const { data, error } = useInfiniteQuery(historyQuery);
  const batches = data?.pages[0]?.batches;
  return (
    <section aria-labelledby="recent-heading" className="mt-14">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6">
        <h2 id="recent-heading" className="text-2xl font-bold tracking-tight">
          Recent batches
        </h2>
        {batches && batches.length > SHOWN && (
          <Link className="text-link inline-flex min-h-11 items-center" to="/batches">
            All batches
          </Link>
        )}
      </div>
      {error && <ErrorNotice error={error} />}
      {!batches && !error && <Loading>Loading…</Loading>}
      {batches?.length === 0 && (
        <p className="rounded-panel border-2 border-dashed border-line p-8 text-center text-graphite">Batches you upload appear here.</p>
      )}
      {batches && batches.length > 0 && <BatchList batches={batches.slice(0, SHOWN)} />}
    </section>
  );
}
