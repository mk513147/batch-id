import { useMutation } from '@tanstack/react-query';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { useSetBatch } from '../uploads/use-set-batch.ts';
import { deleteBatch } from './batches-api.ts';

export function DeleteBatchButton({ batchId, onStart }: { batchId: string; onStart: () => void }) {
  const setBatch = useSetBatch(batchId);
  const remove = useMutation({
    mutationFn: () => {
      onStart();
      return deleteBatch(batchId);
    },
    onSuccess: setBatch,
  });
  const confirmAndRemove = () => {
    const question =
      'Delete all photos in this batch, including the originals and final photos? This cannot be undone. The photos still count towards this month.';
    if (window.confirm(question)) remove.mutate();
  };
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="rounded-md border border-red-800 px-4 py-2 font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
        disabled={remove.isPending}
        onClick={confirmAndRemove}
      >
        Delete now
      </button>
      {remove.error && <ErrorNotice error={remove.error} />}
    </div>
  );
}
