import type { Batch } from '@batch-id/contracts';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { photoFile } from './photo-api.ts';
import { PhotoImage } from './PhotoImage.tsx';

/** All photos of a batch in one row, to move between them without going back. */
export function Filmstrip({ batch, currentId }: { batch: Batch; currentId: string }) {
  const strip = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (!strip.current || !current.current) return;
    // Not scrollIntoView, which could also scroll the page.
    strip.current.scrollLeft = current.current.offsetLeft - (strip.current.clientWidth - current.current.offsetWidth) / 2;
  }, [currentId]);

  const { preset } = batch;
  if (!preset || batch.photos.length < 2) return null;
  return (
    <div ref={strip} className="relative -mx-1 flex gap-2 overflow-x-auto p-1 pb-3">
      {batch.photos.map((photo, index) => {
        const selected = photo.id === currentId;
        return (
          <Link
            key={photo.id}
            ref={selected ? current : undefined}
            to={`/batches/${batch.id}/photos/${photo.id}`}
            aria-label={`Photo ${index + 1}: ${photo.name}`}
            aria-current={selected || undefined}
            className="relative h-18 shrink-0 transition duration-150 not-aria-[current]:opacity-60 hover:opacity-100 aria-[current]:outline-3 aria-[current]:outline-cobalt"
            style={{ aspectRatio: preset.width / preset.height }}
          >
            <span className="@container-size absolute inset-0 block overflow-hidden bg-mist">
              {photo.size && photo.crop && photo.hasPreview && (
                <PhotoImage src={photoFile(batch.id, photo.id, 'preview')} alt="" size={photo.size} crop={photo.crop} />
              )}
            </span>
            {photo.status === 'needs_review' && (
              <span className="absolute top-1 left-1 size-2.5 rounded-full bg-amber-500 ring-2 ring-white" />
            )}
          </Link>
        );
      })}
    </div>
  );
}
