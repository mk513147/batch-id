import { hasEnoughPixels, MAX_DOWNLOAD_BYTES, type Batch, type OutputFormat } from '@batch-id/contracts';
import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, buttonClass } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Loading } from '../../components/Loading.tsx';
import { Toggle } from '../../components/Toggle.tsx';
import { accountQuery } from '../account/account-api.ts';
import { formatPhotos as photos } from '../../lib/format.ts';
import { DownloadLink } from '../batches/DownloadLink.tsx';
import { useSetBatch } from '../uploads/use-set-batch.ts';
import { batchDownload, exportBatch } from './photo-api.ts';
import { isIncluded } from './photo-status.ts';

const FORMAT_TEXT: Record<OutputFormat, string> = {
  jpeg: 'JPEG, high quality',
  png: 'PNG, no compression loss, larger files',
};

export function ExportPanel({ batch }: { batch: Batch }) {
  const setBatch = useSetBatch(batch.id);
  const { outputFormats } = useSuspenseQuery(accountQuery).data.plan;
  const [format, setFormat] = useState<OutputFormat>(outputFormats[0] ?? 'jpeg');
  const [enlarge, setEnlarge] = useState(false);
  const start = useMutation({
    mutationFn: () => exportBatch(batch.id, { format, enlarge }),
    onSuccess: setBatch,
  });

  const { preset } = batch;
  if (!preset || batch.photos.some((photo) => photo.status === 'processing')) return null;
  const included = batch.photos.filter(isIncluded);
  if (included.length === 0) return null;
  const small = included.filter((photo) => photo.crop && !hasEnoughPixels(photo.crop, preset));
  const wanted = enlarge ? included : included.filter((photo) => !small.includes(photo));
  const unchecked = wanted.filter((photo) => photo.status === 'needs_review').length;
  const finished = wanted.filter((photo) => photo.output?.status === 'ready' && photo.output.format === format).length;
  const ready = batch.photos.filter((photo) => photo.output?.status === 'ready');
  const downloadable = ready.length;
  // Leaves room for the names in the ZIP file.
  const fitsInZip = ready.reduce((sum, photo) => sum + (photo.output?.bytes ?? 0), 0) < MAX_DOWNLOAD_BYTES - 1e6;
  const rendering = batch.photos.filter((photo) => photo.output?.status === 'rendering').length;

  return (
    <section aria-label="Final photos" className="animate-enter space-y-4 rounded-panel bg-sky p-5 sm:p-6">
      <h2 className="text-2xl font-bold tracking-tight">Final photos</h2>
      <p className="text-pretty">
        Each is made from your original, not from the preview, at exactly {preset.width} × {preset.height} pixels. Anything outside
        the crop is not part of it.
      </p>
      {outputFormats.length > 1 && (
        <label className="block">
          <span className="block font-semibold">File format</span>
          <select
            className="field mt-2"
            value={format}
            onChange={(event) => setFormat(event.target.value as OutputFormat)}
          >
            {outputFormats.map((option) => (
              <option key={option} value={option}>
                {FORMAT_TEXT[option]}
              </option>
            ))}
          </select>
        </label>
      )}
      {small.length > 0 && (
        <Toggle checked={enlarge} onChange={setEnlarge}>
          Also make {photos(small.length)} with too few pixels, by enlarging. The result looks softer than a real{' '}
          {preset.width} × {preset.height} photo. Otherwise left out.
        </Toggle>
      )}
      {unchecked > 0 && <p className="font-medium text-amber-800">{photos(unchecked)} not checked yet. The crop shown will be used.</p>}
      {rendering > 0 ? (
        <Loading className="min-h-12">{`Making ${photos(rendering)}…`}</Loading>
      ) : wanted.length > 0 && finished === wanted.length ? (
        <p role="status" className="flex animate-pop items-center gap-2 font-semibold text-green-800">
          <Icon name="check" />
          <span>{photos(finished)} ready to download.</span>
        </p>
      ) : (
        <Button className="w-full" disabled={start.isPending || wanted.length === 0} onClick={() => start.mutate()}>
          Make {photos(wanted.length - finished)}
        </Button>
      )}
      {downloadable > 1 && rendering === 0 && (
        <div>
          {fitsInZip ? (
            <DownloadLink
              href={batchDownload(batch.id)}
              className={buttonClass(finished === wanted.length ? 'primary' : 'inverse', 'w-full')}
            >
              <Icon name="download" />
              Download {photos(downloadable)} as a ZIP file
            </DownloadLink>
          ) : (
            'Together, these photos are too large for one ZIP file. Download them one by one below.'
          )}
        </div>
      )}
      {start.error && <ErrorNotice error={start.error} />}
    </section>
  );
}
