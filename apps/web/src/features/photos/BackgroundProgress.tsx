import { useSuspenseQuery } from '@tanstack/react-query';
import { Button } from '../../components/Button.tsx';
import { Spinner } from '../../components/Spinner.tsx';
import { formatPhotos } from '../../lib/format.ts';
import { accountQuery } from '../account/account-api.ts';
import { isIncluded, needsCutout } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { useImprove } from './use-improve.ts';

/** How far removing the backgrounds is, and what to do about cutouts that did not work. */
export function BackgroundProgress() {
  const { workspace, state, photos } = useWorkspace();
  const { plan } = useSuspenseQuery(accountQuery).data;
  const improve = useImprove();
  const left = photos.filter(needsCutout).length;
  const unclear = photos.filter((photo) => isIncluded(photo) && photo.flags.includes('unclear_background') && !photo.background?.improved);

  if (state.backgroundStopped) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-panel bg-butter p-5">
        <p className="font-semibold">The background remover could not be started. Check your connection.</p>
        <Button onClick={() => void workspace.removeBackgrounds()}>Try again</Button>
      </div>
    );
  }
  return (
    <>
      {left > 0 && (
        <p role="status" className="flex items-center gap-3 rounded-panel bg-mist p-5">
          <Spinner />
          <span>
            <span className="font-semibold tabular-nums">Removing backgrounds: {formatPhotos(left)} left.</span>{' '}
            {state.download === null
              ? 'You can go on checking meanwhile.'
              : `Downloading the larger model: ${Math.round(state.download * 100)}%.`}
          </span>
        </p>
      )}
      {left === 0 && unclear.length > 0 && plan.fullBackgrounds && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-panel bg-butter p-5">
          <p className="font-semibold">{formatPhotos(unclear.length)} may not be cut out well.</p>
          <Button onClick={() => void improve(unclear.map((photo) => photo.fingerprint))}>Improve {formatPhotos(unclear.length)}</Button>
        </div>
      )}
    </>
  );
}
