import { errorMessage } from '../lib/api-client.ts';

export function ErrorNotice({ error }: { error: unknown }) {
  return (
    <p role="alert" className="animate-enter rounded-control bg-red-50 px-4 py-3 font-medium text-red-800 ring-1 ring-red-800/20 ring-inset">
      {errorMessage(error)}
    </p>
  );
}
