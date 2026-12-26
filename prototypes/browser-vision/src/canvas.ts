type Canvas = OffscreenCanvas | HTMLCanvasElement;

/** Browsers without OffscreenCanvas, such as Safari before 16.4, can only draw on the page itself, not in a worker. */
export function createCanvas(width: number, height: number) {
  const canvas: Canvas =
    typeof OffscreenCanvas === 'undefined'
      ? Object.assign(document.createElement('canvas'), { width, height })
      : new OffscreenCanvas(width, height);
  // Both kinds of canvas have the same drawing functions.
  const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
  return { canvas, context };
}

export function encode(canvas: Canvas, type: string, quality: number): Promise<Blob> {
  // Not the other way round: in Firefox, an OffscreenCanvas has an outdated toBlob that ignores the callback.
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encoding failed'))), type, quality),
  );
}
