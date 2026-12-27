/** Puts a new background behind a person. */

/** Shortens the slow part. The colours worked out here are blurred, so a larger size would look the same. */
const COLOUR_SIZE = 1000;
/** From here on, a pixel counts as fully the person and stays exactly as it was. */
const SOLID = 0.99;

export function contextOf(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  return context;
}

/** Where the person is, from 0 to 1 for each pixel. `mask` is a grey picture of any size. */
function shares(mask: ImageBitmap, width: number, height: number): Float32Array {
  const context = contextOf(width, height);
  context.drawImage(mask, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return Float32Array.from({ length: width * height }, (_, i) => data[i * 4]! / 255);
}

/** Average of the surrounding square, in a time that does not depend on its size. */
function blur(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  const pass = (from: Float32Array, lines: number, length: number, step: number, stride: number) => {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line++) {
      const start = line * stride;
      let sum = 0;
      let count = 0;
      for (; count < Math.min(radius, length); count++) sum += from[start + count * step]!;
      for (let i = 0; i < length; i++) {
        if (i + radius < length) {
          sum += from[start + (i + radius) * step]!;
          count++;
        }
        if (i - radius - 1 >= 0) {
          sum -= from[start + (i - radius - 1) * step]!;
          count--;
        }
        to[start + i * step] = sum / count;
      }
    }
    return to;
  };
  return pass(pass(values, height, width, 1, width), width, height, width, 1);
}

/** The colours of the person and of the old background near each pixel. */
function nearbyColours(image: ImageData, alpha: Float32Array): { person: ImageData; behind: ImageData } {
  const { data, width, height } = image;
  const rest = alpha.map((share) => 1 - share);
  const near = (colour: Float32Array, share: Float32Array, radius: number) => {
    const total = blur(colour.map((value, i) => value * share[i]!), width, height, radius);
    const weight = blur(share, width, height, radius);
    return total.map((value, i) => value / (weight[i]! + 1e-5));
  };
  const person = new ImageData(width, height);
  const behind = new ImageData(width, height);
  const radii = [90, 6].map((radius) => Math.max(2, Math.round((radius * Math.max(width, height)) / 1000)));
  for (let channel = 0; channel < 3; channel++) {
    const original = Float32Array.from(alpha, (_, i) => data[i * 4 + channel]!);
    let front = original;
    let back = original;
    let around = original;
    for (const radius of radii) {
      around = near(front, alpha, radius);
      back = near(back, rest, radius);
      front = around.map((value, i) => unmix(original[i]!, alpha[i]!, value, back[i]!));
    }
    for (let i = 0; i < alpha.length; i++) {
      person.data[i * 4 + channel] = around[i]!;
      behind.data[i * 4 + channel] = back[i]!;
    }
  }
  for (let i = 3; i < person.data.length; i += 4) person.data[i] = behind.data[i] = 255;
  return { person, behind };
}

/** The colour of the person in a pixel that shows both the person and the old background, such as hair. */
const unmix = (seen: number, alpha: number, person: number, behind: number) =>
  Math.min(255, Math.max(0, person + alpha * (seen - alpha * person - (1 - alpha) * behind)));

const resized = (image: ImageData, width: number, height: number): ImageData => {
  if (image.width === width && image.height === height) return image;
  const from = contextOf(image.width, image.height);
  from.putImageData(image, 0, 0);
  const to = contextOf(width, height);
  to.drawImage(from.canvas, 0, 0, width, height);
  return to.getImageData(0, 0, width, height);
};

/**
 * Makes everything but the person transparent, and takes the old background's colour out of soft edges
 * (M. Forte, "Approximate Fast Foreground Colour Estimation", 2021). Changes `image`.
 */
export async function cutOut(image: ImageData, mask: Blob): Promise<void> {
  const { data, width, height } = image;
  const bitmap = await createImageBitmap(mask);
  const scale = Math.min(1, COLOUR_SIZE / Math.max(width, height));
  const [across, down] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  const colours = nearbyColours(resized(image, across, down), shares(bitmap, across, down));
  const person = resized(colours.person, width, height).data;
  const behind = resized(colours.behind, width, height).data;
  const alpha = shares(bitmap, width, height);
  bitmap.close();
  for (let i = 0, at = 0; i < alpha.length; i++, at += 4) {
    const share = alpha[i]!;
    if (share >= SOLID) continue;
    for (let c = at; c < at + 3; c++) data[c] = unmix(data[c]!, share, person[c]!, behind[c]!);
    data[at + 3] = share * 255;
  }
}

/** Fills the transparent parts with a colour like #ffffff. Changes `image`. */
export function fill({ data }: ImageData, colour: string): void {
  const paint = [1, 3, 5].map((start) => parseInt(colour.slice(start, start + 2), 16));
  for (let at = 0; at < data.length; at += 4) {
    const share = data[at + 3]! / 255;
    if (share === 1) continue;
    for (let c = 0; c < 3; c++) data[at + c] = data[at + c]! * share + paint[c]! * (1 - share);
    data[at + 3] = 255;
  }
}
