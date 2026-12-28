import { MAX_DOWNLOAD_BYTES, type OutputFormat } from '@batch-id/contracts';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, buttonClass } from '../../components/Button.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Toggle } from '../../components/Toggle.tsx';
import { accountQuery } from '../account/account-api.ts';
import { formatPhotos as photosText } from '../../lib/format.ts';
import { DownloadLink } from '../batches/DownloadLink.tsx';
import { formatOf, isIncluded, needsCutout, planSave } from '../workspace/photo-view.ts';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { batchDownload } from './photo-api.ts';

const FORMAT_TEXT: Record<OutputFormat, string> = {
  jpeg: 'JPEG, high quality',
  png: 'PNG, no compression loss, larger files',
};

/** Saves the finished photos, then offers them for download. */
export function ExportPanel() {
  const { batch, workspace, photos, preset } = useWorkspace();
  const { outputFormats } = useSuspenseQuery(accountQuery).data.plan;
  const [format, setFormat] = useState<OutputFormat>(outputFormats[0] ?? 'jpeg');
  const [enlarge, setEnlarge] = useState(false);

  const finished = photos.filter((photo) => photo.finished);
  const included = photos.filter(isIncluded);
  const hasOriginals = included.length > 0;
  // Whatever the user chooses, transparent photos are PNG files.
  const transparent = included.filter((photo) => formatOf(photo, 'jpeg') === 'png').length;
  const allTransparent = transparent === included.length;
  if (!preset || (!hasOriginals && finished.length === 0)) return null;
  const { small, toSave } = planSave(photos, { format, enlarge });
  const unchecked = toSave.filter((photo) => photo.status === 'needs_review').length;
  // Leaves room for the names in the ZIP file.
  const fitsInZip = finished.reduce((sum, photo) => sum + (photo.finished!.bytes ?? 0), 0) < MAX_DOWNLOAD_BYTES - 1e6;

  return (
    <section aria-label="Finished photos" className="animate-enter space-y-4 rounded-panel bg-sky p-5 sm:p-6">
      <h2 className="text-2xl font-bold tracking-tight">Finished photos</h2>
      {hasOriginals && (
        <p className="text-pretty">
          Each is made from your original at exactly {preset.width} × {preset.height} pixels. Anything outside the crop is not part of
          it.
        </p>
      )}
      {transparent > 0 && format !== 'png' && (
        <p>
          {allTransparent ? 'Saved as PNG files' : `${photosText(transparent)} with a transparent background saved as PNG`}, because JPEG
          files cannot be transparent.
        </p>
      )}
      {hasOriginals && !allTransparent && outputFormats.length > 1 && (
        <label className="block">
          <span className="block font-semibold">File format</span>
          <select className="field mt-2" value={format} onChange={(event) => setFormat(event.target.value as OutputFormat)}>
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
          Also make {photosText(small.length)} with too few pixels, by enlarging. The result looks softer than a real {preset.width} ×{' '}
          {preset.height} photo. Otherwise left out.
        </Toggle>
      )}
      {unchecked > 0 && <p className="font-medium text-amber-800">{photosText(unchecked)} not checked yet. The crop shown will be used.</p>}
      {toSave.some(needsCutout) && <p>Saving waits for the backgrounds still to be removed.</p>}
      {toSave.length > 0 ? (
        <Button className="w-full" onClick={() => void workspace.save({ format, enlarge })}>
          Save {photosText(toSave.length)}
        </Button>
      ) : finished.length > 0 ? (
        <p role="status" className="flex animate-pop items-center gap-2 font-semibold text-green-800">
          <Icon name="check" />
          <span>{photosText(finished.length)} ready to download.</span>
        </p>
      ) : null}
      {toSave.length > 0 && finished.length > 0 && (
        <p className="text-sm">Save first. The download has only what was saved before.</p>
      )}
      {finished.length > 1 && (
        <div>
          {fitsInZip ? (
            <DownloadLink href={batchDownload(batch.id)} className={buttonClass(toSave.length === 0 ? 'primary' : 'inverse', 'w-full')}>
              <Icon name="download" />
              Download {photosText(finished.length)} as a ZIP file
            </DownloadLink>
          ) : (
            'Together, these photos are too large for one ZIP file. Download them one by one.'
          )}
        </div>
      )}
    </section>
  );
}
