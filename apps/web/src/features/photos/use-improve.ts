import { hasLargeModel, LARGE_MODEL_MEGABYTES } from '../../processing/background-models.ts';
import { confirm } from '../../lib/confirm.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';

/** Cuts photos out again with the large model. Asks before it is downloaded. */
export function useImprove(): (fingerprints: string[]) => Promise<void> {
  const { workspace } = useWorkspace();
  return async (fingerprints) => {
    const sure =
      (await hasLargeModel()) ||
      (await confirm({
        title: 'Improve the cutout?',
        text: `This uses a larger model, which your browser downloads once: ${LARGE_MODEL_MEGABYTES} MB. It removes more of the background, such as furniture. You can go back to the standard cutout. Your photos stay here.`,
        yes: 'Download and improve',
      }));
    if (sure) workspace.improve(fingerprints);
  };
}
