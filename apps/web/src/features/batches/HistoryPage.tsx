import { useInfiniteQuery } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { PageHeader } from '../../components/PageHeader.tsx';
import { NewBatchButton } from '../uploads/NewBatchButton.tsx';
import { BatchList } from './BatchList.tsx';
import { historyQuery } from './batches-api.ts';

export function HistoryPage() {
  const history = useInfiniteQuery(historyQuery);
  const batches = history.data?.pages.flatMap((page) => page.batches);
  return (
    <>
      <PageHeader title="Batches">
        <NewBatchButton />
      </PageHeader>
      <div className="mt-8 space-y-6">
        {history.error && <ErrorNotice error={history.error} />}
        {!batches && !history.error && <Loading>Loading…</Loading>}
        {batches?.length === 0 && <p className="rounded-panel bg-mist p-8 text-lg">You have no batches yet.</p>}
        {batches && batches.length > 0 && <BatchList batches={batches} />}
        {history.hasNextPage && (
          <Button look="quiet" busy={history.isFetchingNextPage && 'Loading…'} onClick={() => void history.fetchNextPage()}>
            Show older batches
          </Button>
        )}
      </div>
    </>
  );
}
