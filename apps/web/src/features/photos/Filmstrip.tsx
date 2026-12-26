import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { useWorkspace } from '../workspace/use-workspace.ts';
import { PhotoPicture } from './PhotoPicture.tsx';

/** All photos of a batch in one row, to move between them without going back. */
export function Filmstrip({ current }: { current: string }) {
  const { batch, photos, preset } = useWorkspace();
  const strip = useRef<HTMLDivElement>(null);
  const selectedLink = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (!strip.current || !selectedLink.current) return;
    // Not scrollIntoView, which could also scroll the page.
    strip.current.scrollLeft = selectedLink.current.offsetLeft - (strip.current.clientWidth - selectedLink.current.offsetWidth) / 2;
  }, [current]);

  if (!preset || photos.length < 2) return null;
  return (
    <div ref={strip} className="relative -mx-1 flex gap-2 overflow-x-auto p-1 pb-3">
      {photos.map((photo, index) => {
        const selected = photo.fingerprint === current;
        return (
          <Link
            key={photo.fingerprint}
            ref={selected ? selectedLink : undefined}
            to={`/batches/${batch.id}/photos/${photo.fingerprint}`}
            aria-label={`Photo ${index + 1}: ${photo.name}`}
            aria-current={selected || undefined}
            className="relative h-18 shrink-0 transition duration-150 not-aria-[current]:opacity-60 hover:opacity-100 aria-[current]:outline-3 aria-[current]:outline-cobalt"
            style={{ aspectRatio: preset.width / preset.height }}
          >
            <span className="@container-size absolute inset-0 block overflow-hidden bg-mist">
              <PhotoPicture batchId={batch.id} photo={photo} />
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
