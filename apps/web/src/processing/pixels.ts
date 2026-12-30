/** The few image operations the face models need. They match those of OpenCV, with which the limits were chosen. */

/** RGBA, as canvases give it. The alpha channel is ignored. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type Point = [number, number];
/** A 2x3 matrix: [a, b, x, c, d, y]. */
export type Matrix = [number, number, number, number, number, number];

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Turns points clockwise, as seen in an image. */
export function rotation(degrees: number): Matrix {
  const cos = Math.cos(radians(degrees));
  const sin = Math.sin(radians(degrees));
  return [cos, -sin, 0, sin, cos, 0];
}

/** From positions in a square model input to positions in the image. */
export function placement(centre: Point, scale: number, angle: number, size: number): Matrix {
  const [a, b, , c, d] = rotation(angle).map((value) => value * scale) as Matrix;
  const half = size / 2;
  return [a, b, centre[0] - (a + b) * half, c, d, centre[1] - (c + d) * half];
}

export function apply(m: Matrix, [x, y]: Point): Point {
  return [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
}

export function angleBetween(left: Point, right: Point): number {
  return (Math.atan2(right[1] - left[1], right[0] - left[0]) * 180) / Math.PI;
}

/** Mirrors positions outside the image back into it, without repeating the edge. */
function mirrored(position: number, length: number): number {
  if (length === 1) return 0;
  let p = position;
  while (p < 0 || p >= length) p = p < 0 ? -p : 2 * (length - 1) - p;
  return p;
}

/** Averages each pixel with its neighbours in a square, like cv2.blur. */
export function blur(image: Pixels, size: number): Pixels {
  if (size <= 1) return image;
  const { data, width, height } = image;
  const before = Math.floor(size / 2);
  const stride = width * 3;
  const sums = new Uint32Array(stride * height);
  const columns = Int32Array.from({ length: width + size }, (_, i) => mirrored(i - before, width) * 4);
  for (let y = 0, to = 0; y < height; y++) {
    const row = y * width * 4;
    let [r, g, b] = [0, 0, 0];
    for (let i = 0; i < size; i++) {
      const from = row + columns[i]!;
      r += data[from]!;
      g += data[from + 1]!;
      b += data[from + 2]!;
    }
    for (let x = 0; x < width; x++, to += 3) {
      sums[to] = r;
      sums[to + 1] = g;
      sums[to + 2] = b;
      const entering = row + columns[x + size]!;
      const leaving = row + columns[x]!;
      r += data[entering]! - data[leaving]!;
      g += data[entering + 1]! - data[leaving + 1]!;
      b += data[entering + 2]! - data[leaving + 2]!;
    }
  }
  const result = new Uint8ClampedArray(data.length);
  const running = new Int32Array(stride);
  const rows = Int32Array.from({ length: height + size }, (_, i) => mirrored(i - before, height) * stride);
  for (let i = 0; i < size; i++) for (let x = 0; x < stride; x++) running[x]! += sums[rows[i]! + x]!;
  const area = size * size;
  for (let y = 0; y < height; y++) {
    const entering = rows[y + size]!;
    const leaving = rows[y]!;
    for (let from = 0, to = y * width * 4; from < stride; from += 3, to += 4) {
      result[to] = running[from]! / area;
      result[to + 1] = running[from + 1]! / area;
      result[to + 2] = running[from + 2]! / area;
    }
    for (let x = 0; x < stride; x++) running[x]! += sums[entering + x]! - sums[leaving + x]!;
  }
  return { data: result, width, height };
}

/** A square view of the image as RGB values from 0 to 255. Outside the image is black, or the nearest edge. */
export function cut(image: Pixels, toImage: Matrix, size: number, repeatEdge = false): Float32Array {
  const { data, width, height } = image;
  const [a, b, startX, c, d, startY] = toImage;
  const view = new Float32Array(size * size * 3);
  for (let y = 0, to = 0; y < size; y++) {
    for (let x = 0; x < size; x++, to += 3) {
      const sourceX = a * x + b * y + startX;
      const sourceY = c * x + d * y + startY;
      const left = Math.floor(sourceX);
      const top = Math.floor(sourceY);
      // Rounded at each step, as when the limits were chosen. The models notice even the smallest differences.
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let corner = 0; corner < 4; corner++) {
        let column = left + (corner & 1);
        let row = top + (corner >> 1);
        const weight = (1 - Math.abs(sourceX - column)) * (1 - Math.abs(sourceY - row));
        if (column < 0 || row < 0 || column >= width || row >= height) {
          if (!repeatEdge) continue;
          column = Math.min(Math.max(column, 0), width - 1);
          row = Math.min(Math.max(row, 0), height - 1);
        }
        const from = (row * width + column) * 4;
        red = Math.fround(red + data[from]! * weight);
        green = Math.fround(green + data[from + 1]! * weight);
        blue = Math.fround(blue + data[from + 2]! * weight);
      }
      view[to] = Math.round(red);
      view[to + 1] = Math.round(green);
      view[to + 2] = Math.round(blue);
    }
  }
  return view;
}

/** A part of an image. The part must lie inside it. */
export function part({ data, width }: Pixels, left: number, top: number, right: number, bottom: number): Pixels {
  const across = right - left;
  const copy = new Uint8ClampedArray(across * (bottom - top) * 4);
  for (let y = top; y < bottom; y++) {
    const from = (y * width + left) * 4;
    copy.set(data.subarray(from, from + across * 4), (y - top) * across * 4);
  }
  return { data: copy, width: across, height: bottom - top };
}
