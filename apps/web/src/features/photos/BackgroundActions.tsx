import { WHITE } from '@batch-id/contracts';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { Link } from 'react-router';
import { accountQuery } from '../account/account-api.ts';
import { backgroundOf, isIncluded, type PhotoView } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { backgroundName, BACKGROUNDS, backgroundStyle, FIRST_OWN_COLOUR, isOwnColour } from './backgrounds.ts';
import { useImprove } from './use-improve.ts';

const LINK = 'text-link min-h-9 text-left';
const SWATCH =
  'relative grid size-6 cursor-pointer place-items-center overflow-hidden rounded-full ring-1 ring-edge has-checked:ring-2 has-checked:ring-cobalt has-disabled:cursor-not-allowed has-disabled:opacity-40 has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-cobalt';

/** The background of one photo. On plans without single backgrounds: that of the batch, or the original one. */
export function BackgroundActions({ photo }: { photo: PhotoView }) {
  const { batch, workspace, state } = useWorkspace();
  const { plan } = useSuspenseQuery(accountQuery).data;
  const improve = useImprove();
  const group = useId();
  const { fingerprint, name, background } = photo;
  if (!isIncluded(photo)) return null;

  const colour = background?.colour ?? null;
  const ofBatch = backgroundOf(batch, state);
  const choices = [...new Set(plan.singleBackgrounds ? [...BACKGROUNDS, ofBatch] : [null, ofBatch, colour])];
  if (choices.length === 1) return null;
  const own = isOwnColour(colour) && colour !== ofBatch;
  const none = !workspace.canReplaceBackground(fingerprint);
  /** Why this background cannot be chosen. */
  const obstacle = (choice: string | null) => {
    if (choice === null) return undefined;
    if (choice !== WHITE && !plan.fullBackgrounds) return 'included in the paid plans';
    return none ? 'you have no background removals left this month' : undefined;
  };
  return (
    <div>
      <div role="radiogroup" aria-label={`Background of ${name}`} className="flex flex-wrap gap-1 py-2">
        {choices.map((choice) => {
          const problem = obstacle(choice);
          return (
            <label
              key={choice ?? 'original'}
              className={SWATCH}
              style={choice === null ? undefined : backgroundStyle(choice)}
              title={`${backgroundName(choice)} background${problem ? `: ${problem}` : ''}`}
            >
              <input
                type="radio"
                className="sr-only"
                name={group}
                aria-label={`${backgroundName(choice)} background for ${name}`}
                checked={choice === colour}
                disabled={problem !== undefined}
                onChange={() => workspace.setPhotoBackground(fingerprint, choice)}
              />
              {/* Crossed out: no new background. */}
              {choice === null && <span aria-hidden="true" className="h-0.5 w-full -rotate-45 bg-graphite" />}
            </label>
          );
        })}
        {plan.singleBackgrounds && (
          <input
            type="color"
            className={`size-6 cursor-pointer rounded-control ${own ? 'ring-2 ring-cobalt' : ''}`}
            aria-label={`Own background colour for ${name}`}
            title="Own colour"
            value={own ? colour : FIRST_OWN_COLOUR}
            disabled={none}
            onChange={(event) => workspace.setPhotoBackground(fingerprint, event.target.value.toLowerCase())}
          />
        )}
      </div>
      {background &&
        (plan.fullBackgrounds ? (
          background.improved ? (
            <button type="button" className={LINK} aria-label={`Use the standard cutout for ${name}`} onClick={() => workspace.improve([fingerprint], false)}>
              Use standard cutout
            </button>
          ) : (
            <button type="button" className={LINK} aria-label={`Improve the cutout of ${name}`} onClick={() => void improve([fingerprint])}>
              Improve cutout
            </button>
          )
        ) : (
          <Link className={`${LINK} inline-flex items-center`} to="/plans" title="Included in the paid plans">
            Improve cutout (paid plans)
          </Link>
        ))}
    </div>
  );
}
