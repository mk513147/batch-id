import { TRANSPARENT, WHITE } from '@batch-id/contracts';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Link } from 'react-router';
import { formatPhotos } from '../../lib/format.ts';
import { accountQuery } from '../account/account-api.ts';
import { backgroundOf } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { backgroundName, backgroundStyle, BLUE, RED } from './backgrounds.ts';

const CHOICES = [null, WHITE, BLUE, RED, TRANSPARENT];

/** Chooses the background of all photos in the batch. Takes effect at once. */
export function BackgroundPicker() {
  const { batch, workspace, state, photos } = useWorkspace();
  const { plan } = useSuspenseQuery(accountQuery).data;
  const group = useId();
  const colour = backgroundOf(batch, state);
  const own = colour !== null && !CHOICES.includes(colour);
  const locked = (choice: string | null) => !plan.fullBackgrounds && choice !== null && choice !== WHITE;
  const keeping = colour === null ? 0 : state.photos.filter((photo) => photo.keepsBackground).length;
  const limited = plan.maxBackgroundsPerPeriod !== null;

  return (
    <fieldset>
      <legend className="font-semibold">Background</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {CHOICES.map((choice) => (
          <label
            key={choice ?? 'original'}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control bg-white px-3 font-semibold ring-1 ring-line ring-inset has-checked:ring-2 has-checked:ring-cobalt has-disabled:cursor-not-allowed has-disabled:opacity-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-cobalt"
          >
            <input
              type="radio"
              className="sr-only"
              name={group}
              checked={choice === colour}
              disabled={locked(choice)}
              onChange={() => workspace.setBackground(choice)}
            />
            {choice !== null && <span aria-hidden="true" className="size-5 rounded-full ring-1 ring-edge" style={backgroundStyle(choice)} />}
            {choice === null ? 'Keep original' : backgroundName(choice)}
          </label>
        ))}
        {plan.fullBackgrounds && (
          <label
            className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-control bg-white px-3 font-semibold ring-inset ${own ? 'ring-2 ring-cobalt' : 'ring-1 ring-line'}`}
          >
            <input
              type="color"
              className="size-6 cursor-pointer"
              value={own ? colour : '#dbe7f5'}
              onChange={(event) => workspace.setBackground(event.target.value.toLowerCase())}
            />
            Own colour
          </label>
        )}
      </div>
      {!plan.fullBackgrounds && (
        <p className="mt-2 text-sm text-graphite">
          {limited && `The ${plan.name} plan includes ${plan.maxBackgroundsPerPeriod} new backgrounds a month, in white. `}
          <Link className="text-link" to="/plans">
            Compare plans
          </Link>
        </p>
      )}
      {limited && colour !== null && keeping > 0 && (
        <p className="mt-2 font-medium text-pretty text-amber-800">
          {formatPhotos(keeping)} of {photos.length} {keeping === 1 ? 'keeps its' : 'keep their'} original background.
        </p>
      )}
      {colour !== null && (
        <p className="mt-2 text-sm text-pretty text-graphite">
          For passports and visas, ask first: some authorities refuse photos with a changed background.
        </p>
      )}
    </fieldset>
  );
}
