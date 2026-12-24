import { useQueryClient } from '@tanstack/react-query';
import { useState, type CSSProperties } from 'react';
import type { Crop, Size } from '@batch-id/contracts';
import { accountQuery } from '../account/account-api.ts';

/**
 * Places a photo so that its crop exactly fills the surrounding frame. The frame must be a size container:
 * `cqh` is 1% of its height, so nothing has to be measured.
 */
function placeInFrame(size: Size, crop: Omit<Crop, 'width'>): CSSProperties {
  const scale = 100 / crop.height;
  const [x, y] = [crop.centreX * scale, crop.centreY * scale];
  return {
    width: `${size.width * scale}cqh`,
    height: `${size.height * scale}cqh`,
    left: `calc(50cqw - ${x}cqh)`,
    top: `calc(50cqh - ${y}cqh)`,
    transformOrigin: `${x}cqh ${y}cqh`,
    transform: `rotate(${-crop.angle}deg)`,
  };
}

interface PhotoImageProps {
  src: string;
  alt: string;
  size: Size;
  crop: Omit<Crop, 'width'>;
}

export function PhotoImage({ src, alt, size, crop }: PhotoImageProps) {
  const queryClient = useQueryClient();
  const [attempt, setAttempt] = useState<'first' | 'second' | 'failed'>('first');

  const retry = async () => {
    if (attempt !== 'first') return setAttempt('failed');
    // Image requests cannot renew an expired session, but this request does.
    await queryClient.fetchQuery({ ...accountQuery, staleTime: 0 }).catch(() => undefined);
    setAttempt('second');
  };

  if (attempt === 'failed') {
    return <p className="absolute inset-0 grid place-items-center p-2 text-center text-sm">Preview not available</p>;
  }
  return (
    <img
      src={attempt === 'first' ? src : `${src}?again`}
      alt={alt}
      loading="lazy"
      draggable={false}
      className="absolute max-w-none select-none"
      style={placeInFrame(size, crop)}
      onError={() => void retry()}
    />
  );
}
