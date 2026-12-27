import { useSuspenseQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { accountQuery } from '../account/account-api.ts';
import { backgroundOf, isIncluded, type PhotoView } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { useImprove } from './use-improve.ts';

const LINK = 'text-link min-h-9 text-left disabled:cursor-not-allowed disabled:text-edge disabled:no-underline';

/** What can be done with the background of one photo, while the batch gets a new one. */
export function BackgroundActions({ photo }: { photo: PhotoView }) {
  const { batch, workspace, state } = useWorkspace();
  const { plan } = useSuspenseQuery(accountQuery).data;
  const improve = useImprove();
  const { fingerprint, name, background } = photo;
  if (!isIncluded(photo) || backgroundOf(batch, state) === null) return null;
  if (!background) {
    const none = workspace.backgroundsLeft() <= 0 && !batch.photos.some((known) => known.fingerprint === fingerprint && known.background);
    return (
      <button
        type="button"
        className={LINK}
        aria-label={`Remove the background of ${name}`}
        title={none ? 'You have no background removals left this month' : undefined}
        disabled={none}
        onClick={() => workspace.keepBackground(fingerprint, false)}
      >
        Remove background
      </button>
    );
  }
  return (
    <div className="flex flex-wrap gap-x-4">
      {plan.fullBackgrounds ? (
        !background.improved && (
          <button type="button" className={LINK} aria-label={`Improve the cutout of ${name}`} onClick={() => void improve([fingerprint])}>
            Improve cutout
          </button>
        )
      ) : (
        <Link className={`${LINK} inline-flex items-center`} to="/plans" title="Included in the paid plans">
          Improve cutout (paid plans)
        </Link>
      )}
      <button
        type="button"
        className={LINK}
        aria-label={`Keep the original background of ${name}`}
        onClick={() => workspace.keepBackground(fingerprint, true)}
      >
        Keep original background
      </button>
    </div>
  );
}
