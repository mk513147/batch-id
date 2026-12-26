import { Icon } from '../../components/Icon.tsx';

const STEPS = ['Add', 'Check', 'Download'] as const;
export type Step = (typeof STEPS)[number];

/** Where a batch is on its way from the originals to the download. */
export function Steps({ step: currentStep }: { step: Step }) {
  const current = STEPS.indexOf(currentStep);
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
