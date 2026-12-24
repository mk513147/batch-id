import type { ComponentProps } from 'react';

interface TextFieldProps extends ComponentProps<'input'> {
  label: string;
  name: string;
  hint?: string;
}

export function TextField({ label, name, hint, ...props }: TextFieldProps) {
  const hintId = hint ? `${name}-hint` : undefined;
  return (
    <div>
      <label htmlFor={name} className="block font-medium">
        {label}
      </label>
      <input
        id={name}
        name={name}
        required
        aria-describedby={hintId}
        className="mt-1 w-full rounded-md border border-slate-400 px-3 py-2"
        {...props}
      />
      {hint && (
        <p id={hintId} className="mt-1 text-sm text-slate-600">
          {hint}
        </p>
      )}
    </div>
  );
}
