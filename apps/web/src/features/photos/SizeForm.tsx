import type { Preset } from '@batch-id/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { CustomSizeForm } from './CustomSizeForm.tsx';
import { presetsQuery, removePreset } from './photo-api.ts';
import { SizePreview } from './SizePreview.tsx';

interface SizeFormProps {
  current: Preset | null;
  /** Whether photos already have the current size, so choosing it again does nothing. */
  isChange?: boolean;
  onChoose: (preset: Preset) => void;
  submitLabel: string;
  /** Explains the consequences of submitting. */
  note: string;
  disabled?: boolean;
}

/** Chooses the photo size of a whole batch. */
export function SizeForm({ current, isChange = false, onChoose, submitLabel, note, disabled = false }: SizeFormProps) {
  const queryClient = useQueryClient();
  const { data: presets, error } = useQuery(presetsQuery);
  const [chosen, setChosen] = useState(current?.id);
  const preset = presets?.find((option) => option.id === chosen) ?? presets?.[0];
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
          onChoose(preset);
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
        <Button type="submit" className="w-full" disabled={disabled || (isChange && preset.id === current?.id)}>
          {submitLabel}
        </Button>
        <p className="text-sm text-graphite">{note}</p>
        {remove.error && <ErrorNotice error={remove.error} />}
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
