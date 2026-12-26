import { useMutation } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { confirm } from '../../lib/confirm.ts';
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
  const confirmAndRemove = async () => {
    const sure = await confirm({
      title: 'Delete all photos in this batch?',
      text: 'This includes the originals and final photos, and cannot be undone. The photos still count towards this month.',
      yes: 'Delete photos',
      no: 'Keep them',
      danger: true,
    });
    if (sure) remove.mutate();
  };
  return (
    <div className="space-y-3">
      <Button look="danger" disabled={remove.isPending} onClick={() => void confirmAndRemove()}>
        Delete now
      </Button>
      {remove.error && <ErrorNotice error={remove.error} />}
    </div>
  );
}
