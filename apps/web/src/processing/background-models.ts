import type { Size } from '@batch-id/contracts';

/** `small` is quick and used for every photo. `large` is slower and more careful, for photos the user picks. */
export type CutoutModel = 'small' | 'large';

/** Their addresses. Not plain imports, so that tests also run before scripts/models.mjs has downloaded them.
 * By name, so that models downloaded for an earlier version are left out. */
const files = import.meta.glob<string>('./models/{longpipe-large,birefnet-lite-512}.onnx*', { query: '?url', import: 'default', eager: true });
const addressesOf = (name: string) =>
  Object.keys(files)
    .filter((path) => path.startsWith(`./models/${name}.onnx`))
    .toSorted()
    .map((path) => files[path]!);

export const MODEL_FILES: Record<CutoutModel, string[]> = {
  small: addressesOf('longpipe-large'),
  // In parts, because the web host takes no files above 25 MiB.
  large: addressesOf('birefnet-lite-512'),
};

export const LARGE_MODEL_MEGABYTES = 192;

const SIDE = 512;
const LONGEST_SIDE = 1024;

/** The size in which a crop of this shape is cut out. The models look at a smaller copy. */
export function viewSize(aspect: number): Size {
  const longer = Math.min(LONGEST_SIDE, Math.round(SIDE * Math.max(aspect, 1 / aspect)));
  return aspect > 1 ? { width: longer, height: SIDE } : { width: SIDE, height: longer };
}

/** Whether the large model is in the browser's cache already. */
export async function hasLargeModel(): Promise<boolean> {
  const stop = new AbortController();
  try {
    const answer = await fetch(MODEL_FILES.large.at(-1)!, { cache: 'only-if-cached', mode: 'same-origin', signal: stop.signal });
    return answer.ok;
  } catch {
    return false;
  } finally {
    // Only the answer matters, not the file.
    stop.abort();
  }
}
