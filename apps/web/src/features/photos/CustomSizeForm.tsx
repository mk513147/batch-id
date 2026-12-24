import { newPresetSchema, type Preset } from '@batch-id/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState, type ComponentProps } from 'react';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { createPreset } from './photo-api.ts';

const UNITS = { mm: 'Millimetres', in: 'Inches', px: 'Pixels' };
type Unit = keyof typeof UNITS;

export function toPixels(length: number, unit: Unit, dpi: number): number {
  if (unit === 'px') return Math.round(length);
  return Math.round((unit === 'mm' ? length / 25.4 : length) * dpi);
}

function Field({ label, ...props }: { label: string } & ComponentProps<'input'>) {
  return (
    <label className="block">
      {label}
      <input required className="mt-1 block w-full rounded-md border border-slate-400 px-3 py-2" {...props} />
    </label>
  );
}

const SIZE_FIELD = { type: 'number', step: 'any', min: 0 } as const;
const PERCENT_FIELD = { type: 'number', step: 1, min: 10, max: 100 } as const;

export function CustomSizeForm({ onCreated }: { onCreated: (preset: Preset) => void }) {
  const [unit, setUnit] = useState<Unit>('mm');
  const [problem, setProblem] = useState<string>();
  const create = useMutation({ mutationFn: createPreset, onSuccess: onCreated });

  const submit = (form: FormData) => {
    const number = (name: string) => Number(form.get(name));
    const dpi = number('dpi');
    const parsed = newPresetSchema.safeParse({
      name: form.get('name'),
      width: toPixels(number('width'), unit, dpi),
      height: toPixels(number('height'), unit, dpi),
      dpi,
      eyeLine: number('eyeLine') / 100,
      headHeight: number('headHeight') / 100,
    });
    if (!parsed.success) {
      const { path, message } = parsed.error.issues[0]!;
      const isSide = path[0] === 'width' || path[0] === 'height';
      setProblem(isSide && !message.startsWith('The') ? 'Each side must be between 50 and 6000 pixels.' : message);
      return;
    }
    setProblem(undefined);
    create.mutate(parsed.data);
  };

  return (
    <form
      className="mt-3 space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit(new FormData(event.currentTarget));
      }}
    >
      <Field label="Name, for example Student ID" name="name" maxLength={80} />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Field label="Width" name="width" {...SIZE_FIELD} />
        <Field label="Height" name="height" {...SIZE_FIELD} />
        <label className="block">
          Unit
          <select
            className="mt-1 block w-full rounded-md border border-slate-400 bg-white px-3 py-2"
            value={unit}
            onChange={(event) => setUnit(event.target.value as Unit)}
          >
            {Object.entries(UNITS).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <Field label="DPI" name="dpi" type="number" min={72} max={1200} defaultValue={300} />
        <Field label="Eyes, % from top" name="eyeLine" {...PERCENT_FIELD} defaultValue={42} />
        <Field label="Head height, %" name="headHeight" {...PERCENT_FIELD} defaultValue={60} />
      </div>
      <p className="text-slate-600">Head height is from the chin to the top of the head. Both are shares of the photo&apos;s height.</p>
      <Button type="submit" disabled={create.isPending}>
        Add size
      </Button>
      {problem && <p role="alert" className="text-red-800">{problem}</p>}
      {create.error && <ErrorNotice error={create.error} />}
    </form>
  );
}
