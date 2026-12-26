import type { ReactNode } from 'react';
import { Button } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';

interface AuthFormProps {
  submitLabel: string;
  /** Shown on the button while waiting, such as "Signing in…". */
  busyLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (field: (name: string) => string) => void;
  children: ReactNode;
}

export function AuthForm({ submitLabel, busyLabel, pending, error, onSubmit, children }: AuthFormProps) {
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
      <Button type="submit" className="w-full" busy={pending && busyLabel}>
        {submitLabel}
      </Button>
    </form>
  );
}
