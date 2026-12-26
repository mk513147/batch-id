import type { ReactNode } from 'react';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';

interface AuthFormProps {
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (field: (name: string) => string) => void;
  children: ReactNode;
}

export function AuthForm({ submitLabel, pending, error, onSubmit, children }: AuthFormProps) {
  return (
    <form
      className="mt-8 space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onSubmit((name) => String(data.get(name) ?? ''));
      }}
    >
      {children}
      {Boolean(error) && <ErrorNotice error={error} />}
      <Button type="submit" className="w-full" disabled={pending}>
        {submitLabel}
      </Button>
    </form>
  );
}
