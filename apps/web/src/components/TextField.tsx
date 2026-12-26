import { useState, type ComponentProps } from 'react';

interface TextFieldProps extends ComponentProps<'input'> {
  label: string;
  name: string;
  hint?: string;
}

/** A labelled input. Passwords can be shown, which saves many failed attempts on phones. */
export function TextField({ label, name, hint, type, ...props }: TextFieldProps) {
  const hintId = hint ? `${name}-hint` : undefined;
  const [shown, setShown] = useState(false);
  const secret = type === 'password';
  return (
    <div>
      <label htmlFor={name} className="block font-semibold">
        {label}
      </label>
      <div className="relative mt-2">
        <input
          id={name}
          name={name}
          type={secret && shown ? 'text' : type}
          required
          aria-describedby={hintId}
          className={`field ${secret ? 'pr-16' : ''}`}
          {...props}
        />
        {secret && (
          <button
            type="button"
            aria-controls={name}
            className="absolute inset-y-0 right-0 rounded-control px-3.5 text-sm font-semibold text-graphite hover:text-ink"
            onClick={() => setShown(!shown)}
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        )}
      </div>
      {hint && (
        <p id={hintId} className="mt-2 text-sm text-graphite">
          {hint}
        </p>
      )}
    </div>
  );
}
