/** Improves what a model found, using the colours of the photo and the place of the face. */
import type { CutRequest } from './background-remover.ts';
import { average } from './cutout.ts';

/** Surroundings that are compared for each pixel, in shares of the shorter side. */
const REACH = 1 / 64;
/** Differences in colour smaller than this are noise. */
const NOISE = 1e-4;
/** How well the colours must explain an edge before it is changed, and before it follows them fully. */
const [DOUBTFUL, CERTAIN] = [0.3, 0.6];
/** What is left of a wall is nearly transparent, and what is missing of a person nearly solid. */
const HAZE = 0.06;
/** Separate pieces at most this large, in shares of the person, can be loose hair or an earring. */
const LOOSE = 0.01;

/**
 * Lets soft edges, such as hair, follow the colours of the photo, where person and background differ enough
 * (K. He, "Guided Image Filtering", 2013). `data` is the photo as RGBA, in the size of the mask.
 */
export function sharpen(mask: Float32Array, data: Uint8ClampedArray, width: number, height: number): Float32Array {
  const count = width * height;
  const radius = Math.max(2, Math.round(Math.min(width, height) * REACH));
  const mean = (values: Float32Array) => average(values, width, height, radius);
  const layer = () => new Float32Array(count);
  const [r, g, b, rm, gm, bm, mm, rr, rg, rb, gg, gb, bb] = Array.from({ length: 13 }, layer);
  for (let i = 0; i < count; i++) {
    const [red, green, blue, share] = [data[i * 4]! / 255, data[i * 4 + 1]! / 255, data[i * 4 + 2]! / 255, mask[i]!];
    r![i] = red;
    g![i] = green;
    b![i] = blue;
    rm![i] = red * share;
    gm![i] = green * share;
    bm![i] = blue * share;
    mm![i] = share * share;
    rr![i] = red * red;
    rg![i] = red * green;
    rb![i] = red * blue;
    gg![i] = green * green;
    gb![i] = green * blue;
    bb![i] = blue * blue;
  }
  const shares = mean(mask);
  const [ar, ag, ab, arm, agm, abm, amm, arr, arg, arb, agg, agb, abb] = [r, g, b, rm, gm, bm, mm, rr, rg, rb, gg, gb, bb].map((values) => mean(values!));
  // For each surrounding, the best way to work out the mask from the three colours, and how well that goes.
  const [byRed, byGreen, byBlue, rest, trust] = [layer(), layer(), layer(), layer(), layer()];
  for (let i = 0; i < count; i++) {
    const share = shares[i]!;
    rest[i] = share;
    const spread = amm![i]! - share * share;
    if (spread < 1e-4) continue;
    const [red, green, blue] = [ar![i]!, ag![i]!, ab![i]!];
    const xx = arr![i]! - red * red + NOISE;
    const xy = arg![i]! - red * green;
    const xz = arb![i]! - red * blue;
    const yy = agg![i]! - green * green + NOISE;
    const yz = agb![i]! - green * blue;
    const zz = abb![i]! - blue * blue + NOISE;
    const [x, y, z] = [arm![i]! - red * share, agm![i]! - green * share, abm![i]! - blue * share];
    const [p, q, s] = [yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy];
    const size = xx * p + xy * q + xz * s;
    const red1 = (p * x + q * y + s * z) / size;
    const green1 = (q * x + (xx * zz - xz * xz) * y + (xy * xz - xx * yz) * z) / size;
    const blue1 = (s * x + (xy * xz - xx * yz) * y + (xx * yy - xy * xy) * z) / size;
    byRed[i] = red1;
    byGreen[i] = green1;
    byBlue[i] = blue1;
    rest[i] = share - red1 * red - green1 * green - blue1 * blue;
    trust[i] = (red1 * x + green1 * y + blue1 * z) / spread;
  }
  const [red2, green2, blue2, rest2, trust2] = [byRed, byGreen, byBlue, rest, trust].map(mean);
  const result = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const before = mask[i]!;
    const share = shares[i]!;
    if (share < 0.02 || share > 0.98) {
      result[i] = before;
      continue;
    }
    const found = red2![i]! * r![i]! + green2![i]! * g![i]! + blue2![i]! * b![i]! + rest2![i]!;
    const part = Math.min(1, Math.max(0, (trust2![i]! - DOUBTFUL) / (CERTAIN - DOUBTFUL)));
    result[i] = Math.min(1, Math.max(0, before + (found - before) * part));
  }
  return result;
}

/** Clears faint traces of the background, and fills in faint gaps in the person. Changes `mask`. */
export function clearHaze(mask: Float32Array): void {
  for (let i = 0; i < mask.length; i++) mask[i] = Math.min(1, Math.max(0, (mask[i]! - HAZE) / (1 - 2 * HAZE)));
}

/**
 * Leaves only the person with this face: other people and things that stand apart are removed, but not loose
 * hair. Soft parts go with the nearest solid one. Changes `mask`.
 */
export function keepPerson(mask: Float32Array, width: number, height: number, face: NonNullable<CutRequest['face']>): void {
  const count = width * height;
  /** The number of the piece to which each pixel belongs, from 1. */
  const pieces = new Int32Array(count);
  const queue = new Int32Array(count);
  const sizes = [0];
  let end = 0;
  for (let first = 0; first < count; first++) {
    if (pieces[first] !== 0 || mask[first]! < 0.5) continue;
    const piece = sizes.length;
    const start = end;
    pieces[first] = piece;
    queue[end++] = first;
    for (let at = start; at < end; at++) {
      const i = queue[at]!;
      const x = i % width;
      const add = (next: number) => {
        if (pieces[next] !== 0 || mask[next]! < 0.5) return;
        pieces[next] = piece;
        queue[end++] = next;
      };
      if (x > 0) add(i - 1);
      if (x < width - 1) add(i + 1);
      if (i >= width) add(i - width);
      if (i < count - width) add(i + width);
    }
    sizes.push(end - start);
  }
  const inFace = new Int32Array(sizes.length);
  const [left, right] = [face.x - face.radiusX, face.x + face.radiusX].map((x) => Math.min(width - 1, Math.max(0, Math.floor(x * width)))) as [number, number];
  const [top, bottom] = [face.y - face.radiusY, face.y + face.radiusY].map((y) => Math.min(height - 1, Math.max(0, Math.floor(y * height)))) as [number, number];
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) inFace[pieces[y * width + x]!]!++;
  inFace[0] = 0;
  const person = inFace.indexOf(Math.max(...inFace));
  // The face was not found. What to remove is anyone's guess.
  if (person === 0) return;
  const small = sizes[person]! * LOOSE;
  const isKept = sizes.map((size, piece) => piece === person || size <= small);
  if (isKept.every((kept, piece) => kept || piece === 0)) return;
  // Spreads all pieces at the same speed over the soft parts between them.
  for (let at = 0; at < end; at++) {
    const i = queue[at]!;
    const x = i % width;
    const add = (next: number) => {
      if (pieces[next] !== 0 || mask[next] === 0) return;
      pieces[next] = pieces[i]!;
      queue[end++] = next;
    };
    if (x > 0) add(i - 1);
    if (x < width - 1) add(i + 1);
    if (i >= width) add(i - width);
    if (i < count - width) add(i + width);
  }
  for (let i = 0; i < count; i++) if (pieces[i] !== 0 && !isKept[pieces[i]!]) mask[i] = 0;
}

/** Colours are compared in this many steps for each of red, green and blue. */
const STEPS = 16;
/** A colour belongs to the person if at least this share of the parts nearby has it. */
const COMMON = 0.004;

/**
 * Joins what two models found. `careful` leaves less of the background, but also misses parts of the person,
 * such as a pale shirt in front of a pale wall. A part that only `standard` found is kept if most of it has the
 * colours of the person around it. `data` is the photo as RGBA.
 */
export function combine(careful: Float32Array, standard: Float32Array, data: Uint8ClampedArray, width: number, height: number): Float32Array {
  const count = width * height;
  const reach = Math.round(Math.max(width, height) / 6);
  const colourAt = (i: number) => (data[i * 4]! >> 4) * STEPS * STEPS + (data[i * 4 + 1]! >> 4) * STEPS + (data[i * 4 + 2]! >> 4);
  const isDisputed = (i: number) => standard[i]! >= 0.5 && careful[i]! < 0.5;
  const seen = new Uint8Array(count);
  const queue = new Int32Array(count);
  const kept = new Float32Array(count);
  let hasKept = false;
  for (let first = 0; first < count; first++) {
    if (seen[first] || !isDisputed(first)) continue;
    let end = 0;
    let [left, top, right, bottom] = [width, height, 0, 0];
    seen[first] = 1;
    queue[end++] = first;
    for (let at = 0; at < end; at++) {
      const i = queue[at]!;
      const [x, y] = [i % width, Math.floor(i / width)];
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= count || seen[next] || !isDisputed(next)) continue;
        seen[next] = 1;
        queue[end++] = next;
      }
    }
    const colours = new Uint32Array(STEPS ** 3);
    let agreed = 0;
    for (let y = Math.max(0, top - reach); y <= Math.min(height - 1, bottom + reach); y++) {
      for (let x = Math.max(0, left - reach); x <= Math.min(width - 1, right + reach); x++) {
        const i = y * width + x;
        if (standard[i]! < 0.95 || careful[i]! < 0.95) continue;
        colours[colourAt(i)]!++;
        agreed++;
      }
    }
    let alike = 0;
    for (let at = 0; at < end; at++) if (colours[colourAt(queue[at]!)]! >= agreed * COMMON) alike++;
    if (agreed === 0 || alike < end / 2) continue;
    hasKept = true;
    for (let at = 0; at < end; at++) kept[queue[at]!] = 1;
  }
  if (!hasKept) return careful;
  // A little wider, for the soft edge.
  const near = average(kept, width, height, 4);
  return careful.map((share, i) => (near[i]! > 0 ? Math.max(share, standard[i]!) : share));
}
