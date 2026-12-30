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
  const result = new Float32Array(width * height);
  for (let i = 0; i < result.length; i++) result[i] = data[i * 4]! / 255;
  return result;
}

/** Average of the surrounding square, in a time that does not depend on its size. */
export function average(values: Float32Array, width: number, height: number, radius: number): Float32Array {
  const across = new Float32Array(values.length);
  for (let y = 0; y < height; y++) {
    const start = y * width;
    let sum = 0;
    let count = Math.min(radius, width);
    for (let x = 0; x < count; x++) sum += values[start + x]!;
    for (let x = 0; x < width; x++) {
      if (x + radius < width) {
        sum += values[start + x + radius]!;
        count++;
      }
      if (x > radius) {
        sum -= values[start + x - radius - 1]!;
        count--;
      }
      across[start + x] = sum / count;
    }
  }
  // Row by row instead of column by column, because memory is read much faster in order.
  const result = new Float32Array(values.length);
  const sums = new Float64Array(width);
  let count = Math.min(radius, height);
  for (let y = 0; y < count; y++) for (let x = 0; x < width; x++) sums[x]! += across[y * width + x]!;
  for (let y = 0; y < height; y++) {
    if (y + radius < height) {
      const entering = (y + radius) * width;
      for (let x = 0; x < width; x++) sums[x]! += across[entering + x]!;
      count++;
    }
    if (y > radius) {
      const leaving = (y - radius - 1) * width;
      for (let x = 0; x < width; x++) sums[x]! -= across[leaving + x]!;
      count--;
    }
    for (let x = 0, to = y * width; x < width; x++, to++) result[to] = sums[x]! / count;
  }
  return result;
}

/** The colours of the person and of the old background near each pixel. */
function nearbyColours(image: ImageData, alpha: Float32Array): { person: ImageData; behind: ImageData } {
  const { data, width, height } = image;
  const count = alpha.length;
  const rest = alpha.map((share) => 1 - share);
  const passes = [90, 6].map((size) => {
    const radius = Math.max(2, Math.round((size * Math.max(width, height)) / 1000));
    return { radius, ofPerson: average(alpha, width, height, radius), ofRest: average(rest, width, height, radius) };
  });
  const person = new ImageData(width, height);
  const behind = new ImageData(width, height);
  const original = new Float32Array(count);
  const [front, back] = [new Float32Array(count), new Float32Array(count)];
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < count; i++) original[i] = data[i * 4 + channel]!;
    front.set(original);
    back.set(original);
    for (const { radius, ofPerson, ofRest } of passes) {
      for (let i = 0; i < count; i++) {
        front[i]! *= alpha[i]!;
        back[i]! *= rest[i]!;
      }
      const near = average(front, width, height, radius);
      const far = average(back, width, height, radius);
      for (let i = 0; i < count; i++) {
        const around = near[i]! / (ofPerson[i]! + 1e-5);
        back[i] = far[i]! / (ofRest[i]! + 1e-5);
        front[i] = unmix(original[i]!, alpha[i]!, around, back[i]!);
        // Those of the last pass stay.
        person.data[i * 4 + channel] = around;
      }
    }
    for (let i = 0; i < count; i++) behind.data[i * 4 + channel] = back[i]!;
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
