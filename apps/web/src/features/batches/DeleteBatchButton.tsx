import { useMutation } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { confirm } from '../../lib/confirm.ts';
import { useSetBatch } from '../uploads/use-set-batch.ts';
import { deleteBatch } from './batches-api.ts';

export function DeleteBatchButton({ batchId }: { batchId: string }) {
  const setBatch = useSetBatch(batchId);
  const remove = useMutation({
    mutationFn: () => deleteBatch(batchId),
    onSuccess: setBatch,
  });
  const confirmAndRemove = async () => {
    const sure = await confirm({
      title: 'Delete all photos in this batch?',
      text: 'The finished photos are deleted, which cannot be undone. The originals on your computer are not touched. Saved photos still count towards this month.',
      yes: 'Delete photos',
      no: 'Keep them',
      danger: true,
    });
    if (sure) remove.mutate();
  };
  return (
    <div className="space-y-3">
      <Button look="danger" busy={remove.isPending && 'Deleting…'} onClick={() => void confirmAndRemove()}>
        Delete now
      </Button>
      {remove.error && <ErrorNotice error={remove.error} />}
    </div>
  );
}
