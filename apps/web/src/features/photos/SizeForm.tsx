import type { Batch, Preset } from '@batch-id/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { batchQuery } from '../uploads/upload-api.ts';
import { useSetBatch } from '../uploads/use-set-batch.ts';
import { CustomSizeForm } from './CustomSizeForm.tsx';
import { presetsQuery, removePreset } from './photo-api.ts';
import { SizePreview } from './SizePreview.tsx';

interface SizeFormProps {
  batchId: string;
  current?: Preset | null;
  action: (batchId: string, presetId: string) => Promise<Batch>;
  submitLabel: string;
  /** Explains the consequences of submitting. */
  note: string;
  disabled?: boolean;
}

/** Chooses the photo size of a whole batch. */
export function SizeForm({ batchId, current, action, submitLabel, note, disabled = false }: SizeFormProps) {
  const queryClient = useQueryClient();
  const { data: presets, error } = useQuery(presetsQuery);
  const [chosen, setChosen] = useState(current?.id);
  const preset = presets?.find((option) => option.id === chosen) ?? presets?.[0];
  const { queryKey } = batchQuery(batchId);
  const setBatch = useSetBatch(batchId);
  const submit = useMutation({
    mutationFn: (presetId: string) => action(batchId, presetId),
    onSuccess: setBatch,
    // The batch may have changed in another tab, so show its real state.
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
  const remove = useMutation({
    mutationFn: removePreset,
    onSuccess: (left) => queryClient.setQueryData(presetsQuery.queryKey, left),
  });

  if (error) return <ErrorNotice error={error} />;
  if (!presets || !preset) return <Loading>Loading photo sizes…</Loading>;
  return (
    <div className="@container rounded-panel bg-mist p-5 sm:p-6">
      <form
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit.mutate(preset.id);
        }}
      >
        <SizePreview preset={preset} />
        <div>
          <label htmlFor="photo-size" className="block font-semibold">
            Photo size
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            <select
              id="photo-size"
              className="field text-ellipsis"
              value={preset.id}
              onChange={(event) => setChosen(event.target.value)}
            >
              {presets.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} ({option.width} × {option.height} pixels)
                </option>
              ))}
            </select>
            {preset.own && (
              <button type="button" className="text-link min-h-11" disabled={remove.isPending} onClick={() => remove.mutate(preset.id)}>
                Remove this size
              </button>
            )}
          </div>
          <p className="mt-2 text-graphite">Check the size and rules with whoever asked for the photos.</p>
        </div>
        <Button type="submit" className="w-full" disabled={disabled || submit.isPending || preset.id === current?.id}>
          {submitLabel}
        </Button>
        <p className="text-sm text-graphite">{note}</p>
        {(submit.error ?? remove.error) && <ErrorNotice error={submit.error ?? remove.error} />}
      </form>
      <details className="disclosure mt-5 border-t border-line pt-2">
        <summary>Add your own size</summary>
        <CustomSizeForm
          onCreated={(created) => {
            queryClient.setQueryData(presetsQuery.queryKey, (known) => [...(known ?? []), created]);
            setChosen(created.id);
          }}
        />
      </details>
    </div>
  );
}
