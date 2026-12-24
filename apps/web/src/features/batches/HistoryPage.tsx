import { useInfiniteQuery } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { NewBatchButton } from '../uploads/NewBatchButton.tsx';
import { BatchList } from './BatchList.tsx';
import { historyQuery } from './batches-api.ts';

export function HistoryPage() {
  const history = useInfiniteQuery(historyQuery);
  const batches = history.data?.pages.flatMap((page) => page.batches);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Batches</h1>
        <NewBatchButton />
      </div>
      {history.error && <ErrorNotice error={history.error} />}
      {!batches && !history.error && <p role="status">Loading…</p>}
      {batches?.length === 0 && <p>You have no batches yet.</p>}
      {batches && batches.length > 0 && <BatchList batches={batches} />}
      {history.hasNextPage && (
        <Button disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          Show older batches
        </Button>
      )}
    </div>
  );
}
