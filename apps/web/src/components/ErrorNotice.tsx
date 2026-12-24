import { errorMessage } from '../lib/api-client.ts';

export function ErrorNotice({ error }: { error: unknown }) {
  return (
    <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">
      {errorMessage(error)}
    </p>
  );
}
