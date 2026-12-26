import type { Batch } from '@batch-id/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { Outlet, useParams } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import type { Question } from '../../lib/confirm.ts';
import { formatPhotos } from '../../lib/format.ts';
import { useLeaveGuard } from '../../lib/use-leave-guard.ts';
import { ClosedBatch } from '../batches/ClosedBatch.tsx';
import { batchQuery } from '../uploads/upload-api.ts';
import { unsavedPhotos, viewPhotos } from './photo-view.ts';
import { useNewWorkspace, type WorkspaceContext } from './use-workspace.ts';
import { WorkScreen } from './WorkScreen.tsx';
import type { Workspace } from './workspace.ts';

/** Around the pages of one batch. Photos being worked on stay open while the user moves between them. */
export function BatchLayout() {
  const { batchId = '' } = useParams();
  const { data: batch, error } = useQuery(batchQuery(batchId));
  const closed = batch?.status === 'deleting' || batch?.status === 'deleted';
  return (
    <div className="space-y-6">
      {error && <ErrorNotice error={error} />}
      {batch && (closed ? <ClosedBatch batch={batch} /> : <OpenBatch key={batchId} batch={batch} />)}
      {!batch && !error && <Loading>Loading…</Loading>}
    </div>
  );
}

function OpenBatch({ batch }: { batch: Batch }) {
  const workspace = useNewWorkspace(batch.id);
  const state = useSyncExternalStore(workspace.subscribe, workspace.getState);
  const photos = viewPhotos(batch, state);

  useLeaveGuard(
    (path) => questionBeforeLeaving(workspace, batch, path),
    (path) => (isInside(batch, path) ? workspace.cancel() : workspace.clear()),
  );
  useEffect(() => {
    // A file dropped beside the drop area would open in this tab, in place of the application.
    const ignore = (event: DragEvent) => event.preventDefault();
    window.addEventListener('dragover', ignore);
    window.addEventListener('drop', ignore);
    return () => {
      window.removeEventListener('dragover', ignore);
      window.removeEventListener('drop', ignore);
    };
  }, []);

  const context: WorkspaceContext = { batch, workspace, state, photos, preset: state.preset ?? batch.preset };
  return (
    <>
      <Outlet context={context} />
      {state.task && <WorkScreen task={state.task} onCancel={() => workspace.cancel()} />}
    </>
  );
}

const isInside = (batch: Batch, path: string | undefined) =>
  path !== undefined && `${path}/`.startsWith(`/batches/${batch.id}/`);

/** Asked at the moment of leaving, so it always looks at the newest state. */
function questionBeforeLeaving(workspace: Workspace, batch: Batch, path: string | undefined): Question | undefined {
  const state = workspace.getState();
  if (state.task) {
    return {
      title: state.task.phase === 'saving' ? 'Stop saving your photos?' : 'Stop preparing your photos?',
      text: 'The photos that are not finished will be lost if you leave this batch.',
      yes: 'Stop and leave',
      no: 'Continue',
    };
  }
  const draft = workspace.hasDraft();
  if (isInside(batch, path)) {
    if (!draft) return undefined;
    return {
      title: 'Leave without saving?',
      text: 'Your changes to this photo will be lost.',
      yes: 'Leave without saving',
      no: 'Keep editing',
    };
  }
  const unsaved = unsavedPhotos(viewPhotos(batch, state)).length;
  if (unsaved === 0 && !draft) return undefined;
  return {
    title: 'Leave without saving?',
    text: `${formatPhotos(Math.max(unsaved, 1))} in this batch ${unsaved > 1 ? 'are' : 'is'} not saved yet. Your work on ${unsaved > 1 ? 'them' : 'it'} will be lost.`,
    yes: 'Leave without saving',
    no: 'Stay here',
  };
}
