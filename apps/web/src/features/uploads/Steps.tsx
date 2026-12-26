import type { Batch } from '@batch-id/contracts';
import { Icon } from '../../components/Icon.tsx';

const STEPS = ['Upload', 'Check', 'Download'];

function currentStep(batch: Batch): number {
  if (batch.status === 'open') return 0;
  const waiting = batch.photos.some((photo) => photo.status === 'processing' || photo.status === 'needs_review');
  return waiting ? 1 : 2;
}

/** Where a batch is on its way from upload to download. */
export function Steps({ batch }: { batch: Batch }) {
  const current = currentStep(batch);
  return (
    <ol aria-label="Progress of this batch" className="grid max-w-xl grid-cols-3 gap-2">
      {STEPS.map((step, index) => (
        <li key={step} aria-current={index === current ? 'step' : undefined}>
          <span aria-hidden="true" className="block h-1 overflow-hidden rounded-full bg-line">
            <span
              className={`block h-full origin-left bg-cobalt transition-transform duration-500 ease-snap ${index <= current ? '' : 'scale-x-0'}`}
            />
          </span>
          <span className={`mt-2 flex items-center gap-1.5 ${index === current ? 'font-semibold' : 'text-graphite'}`}>
            {index < current && <Icon name="check" className="size-4 text-cobalt" />}
            {step}
          </span>
        </li>
      ))}
    </ol>
  );
}
