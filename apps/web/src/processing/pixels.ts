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
  const sums = new Uint32Array(width * height * 3);
  const columns = Array.from({ length: width + size }, (_, i) => mirrored(i - before, width));
  for (let y = 0; y < height; y++) {
    for (let channel = 0; channel < 3; channel++) {
      const row = y * width * 4 + channel;
      let sum = 0;
      for (let i = 0; i < size; i++) sum += data[row + columns[i]! * 4]!;
      for (let x = 0; x < width; x++) {
        sums[(y * width + x) * 3 + channel] = sum;
        sum += data[row + columns[x + size]! * 4]! - data[row + columns[x]! * 4]!;
      }
    }
  }
  const result = new Uint8ClampedArray(data.length);
  const stride = width * 3;
  const running = new Float64Array(stride);
  const rows = Array.from({ length: height + size }, (_, i) => mirrored(i - before, height) * stride);
  for (let i = 0; i < size; i++) for (let x = 0; x < stride; x++) running[x]! += sums[rows[i]! + x]!;
  const area = size * size;
  for (let y = 0; y < height; y++) {
    const entering = rows[y + size]!;
    const leaving = rows[y]!;
    for (let x = 0, from = 0, to = y * width * 4; x < width; x++, to += 4) {
      for (let channel = 0; channel < 3; channel++, from++) {
        result[to + channel] = running[from]! / area;
        running[from]! += sums[entering + from]! - sums[leaving + from]!;
      }
    }
  }
  return { data: result, width, height };
}

/** A square view of the image as RGB values from 0 to 255. Outside the image is black, or the nearest edge. */
export function cut(image: Pixels, toImage: Matrix, size: number, repeatEdge = false): Float32Array {
  const { data, width, height } = image;
  const view = new Float32Array(size * size * 3);
  const inside = (value: number, length: number) => Math.min(Math.max(value, 0), length - 1);
  for (let y = 0, to = 0; y < size; y++) {
    for (let x = 0; x < size; x++, to += 3) {
      const [sourceX, sourceY] = apply(toImage, [x, y]);
      const left = Math.floor(sourceX);
      const top = Math.floor(sourceY);
      for (let corner = 0; corner < 4; corner++) {
        let column = left + (corner & 1);
        let row = top + (corner >> 1);
        const weight = (1 - Math.abs(sourceX - column)) * (1 - Math.abs(sourceY - row));
        if (repeatEdge) {
          column = inside(column, width);
          row = inside(row, height);
        } else if (column < 0 || row < 0 || column >= width || row >= height) continue;
        const from = (row * width + column) * 4;
        view[to]! += data[from]! * weight;
        view[to + 1]! += data[from + 1]! * weight;
        view[to + 2]! += data[from + 2]! * weight;
      }
    }
  }
  return view.map(Math.round);
}
