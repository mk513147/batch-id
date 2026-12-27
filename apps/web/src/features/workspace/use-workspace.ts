import type { Batch, Preset } from '@batch-id/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router';
import { BackgroundRemover } from '../../processing/background-remover.ts';
import { PhotoProcessor } from '../../processing/photo-processor.ts';
import { accountQuery } from '../account/account-api.ts';
import { removeFinished, setSize } from '../photos/photo-api.ts';
import { batchQuery } from '../uploads/upload-api.ts';
import { useSetBatch } from '../uploads/use-set-batch.ts';
import type { PhotoView } from './photo-view.ts';
import { sendPhoto } from './save-api.ts';
import { Workspace, type WorkspaceState } from './workspace.ts';

export interface WorkspaceContext {
  batch: Batch;
  workspace: Workspace;
  state: WorkspaceState;
  photos: PhotoView[];
  /** The size of the photos shown. Null until it is chosen. */
  preset: Preset | null;
}

/** For the pages of a batch. */
export const useWorkspace = () => useOutletContext<WorkspaceContext>();

/** Creates the workspace of a batch, which lasts until its pages are left. The batch and account must be loaded. */
export function useNewWorkspace(batchId: string): Workspace {
  const queryClient = useQueryClient();
  const updateBatch = useSetBatch(batchId);
  const [workspace] = useState(() => {
    const { queryKey } = batchQuery(batchId);
    return new Workspace({
      processor: new PhotoProcessor(),
      remover: new BackgroundRemover(),
      getBatch: () => queryClient.getQueryData(queryKey)!,
      getAccount: () => queryClient.getQueryData(accountQuery.queryKey)!,
      updateBatch,
      setSize: (presetId) => setSize(batchId, presetId),
      send: (fingerprint, photo, signal) => sendPhoto(batchId, fingerprint, photo, signal),
      removeFinished: (photoId) => removeFinished(batchId, photoId),
      refreshAccount: () => queryClient.fetchQuery({ ...accountQuery, staleTime: 0 }),
      refreshBatch: () => queryClient.invalidateQueries({ queryKey }),
    });
  });
  useEffect(() => () => workspace.clear(), [workspace]);
  return workspace;
}
