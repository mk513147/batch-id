import { MIN_PASSWORD_LENGTH } from '@batch-id/contracts';
import { TextField } from '../../components/TextField.tsx';

export function EmailField() {
  return <TextField label="Email" name="email" type="email" autoComplete="email" />;
}

export function NewPasswordField({ label }: { label: string }) {
  return (
    <TextField
      label={label}
      name="password"
      type="password"
      autoComplete="new-password"
      minLength={MIN_PASSWORD_LENGTH}
      hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
    />
  );
}
