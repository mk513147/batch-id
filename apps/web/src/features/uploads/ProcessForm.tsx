import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { batchQuery, presetsQuery, processBatch } from './upload-api.ts';

interface ProcessFormProps {
  batchId: string;
  /** False while files are still arriving. */
  ready: boolean;
}

export function ProcessForm({ batchId, ready }: ProcessFormProps) {
  const queryClient = useQueryClient();
  const { data: presets, error } = useQuery(presetsQuery);
  const [chosen, setChosen] = useState<string>();
  const presetId = chosen ?? presets?.[0]?.id;
  const { queryKey } = batchQuery(batchId);
  const process = useMutation({
    mutationFn: (id: string) => processBatch(batchId, id),
    onSuccess: (batch) => queryClient.setQueryData(queryKey, batch),
    // The batch may have changed in another tab, so show its real state.
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });

  if (error) return <ErrorNotice error={error} />;
  if (!presets || !presetId) return <p role="status">Loading photo sizes…</p>;
  return (
    <form
      className="space-y-4 rounded-lg border border-slate-300 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        process.mutate(presetId);
      }}
    >
      <div>
        <label htmlFor="photo-size" className="block font-medium">
          Photo size
        </label>
        <select
          id="photo-size"
          className="mt-1 rounded-md border border-slate-400 bg-white px-3 py-2"
          value={presetId}
          onChange={(event) => setChosen(event.target.value)}
        >
          {presets.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.name} ({preset.width} × {preset.height} pixels)
            </option>
          ))}
        </select>
        <p className="mt-1 text-slate-600">Check the size and rules with whoever asked for the photos.</p>
      </div>
      <Button type="submit" disabled={!ready || process.isPending}>
        Process photos
      </Button>
      <p className="text-slate-600">
        {ready ? 'You cannot add more photos to this batch afterwards.' : 'Wait until all files have been added.'}
      </p>
      {process.error && <ErrorNotice error={process.error} />}
    </form>
  );
}
