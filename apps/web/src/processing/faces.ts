/** Port of services/worker/src/batchid_worker/vision/faces.py. Constants must stay equal to that file. */
import { type CompiledModel, loadAndCompile, Tensor } from '@litertjs/core';
import detectorModel from './models/blaze_face_full_range.tflite?url';
import landmarkModel from './models/face_landmarks_detector.tflite?url';
import { angleBetween, apply, blur, cut, type Matrix, placement, type Pixels, type Point, rotation } from './pixels.ts';
import { startRuntime } from './runtime.ts';

const DETECTOR_SIZE = 192;
const DETECTOR_GRID = 48;
const LANDMARK_SIZE = 256;
const FACE_MARGIN = 1.5;
const MIN_DETECTION = 0.3;
const MAX_OVERLAP = 0.3;
const MAX_CANDIDATES = 5;
const [LEFT_IRIS, RIGHT_IRIS, LEFT_CHEEK, RIGHT_CHEEK, FOREHEAD, CHIN] = [468, 473, 234, 454, 10, 152];
const SURFACE_POINTS = 468;

type Box = [left: number, top: number, right: number, bottom: number];

export interface Face {
  leftEye: Point;
  rightEye: Point;
  chin: Point;
  box: Box;
  roll: number;
  yaw: number;
  pitch: number;
  confidence: number;
}

interface Candidate {
  centre: Point;
  size: number;
  angle: number;
  score: number;
}

export const faceSize = ({ box }: Face) => Math.max(box[2] - box[0], box[3] - box[1]);
const middle = ({ box }: Face): Point => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sigmoid = (value: number) => 1 / (1 + Math.exp(-Math.min(Math.max(value, -50), 50)));
const degrees = (value: number) => (value * 180) / Math.PI;

/** Can be started only once in each worker. */
let runtime: Promise<void> | undefined;

export class FaceFinder {
  private readonly detector: CompiledModel;
  private readonly landmarks: CompiledModel;

  private constructor(detector: CompiledModel, landmarks: CompiledModel) {
    this.detector = detector;
    this.landmarks = landmarks;
  }

  static async load(): Promise<FaceFinder> {
    runtime ??= startRuntime();
    runtime.catch(() => (runtime = undefined));
    await runtime;
    const options = { accelerator: 'wasm' } as const;
    return new FaceFinder(
      await loadAndCompile(detectorModel, options),
      await loadAndCompile(landmarkModel, options),
    );
  }

  /** The faces, largest first. */
  async find(pixels: Pixels): Promise<Face[]> {
    const scale = Math.max(pixels.width, pixels.height) / DETECTOR_SIZE;
    const blurred = blur(pixels, Math.max(1, Math.round(scale)));
    const candidates: Candidate[] = [];
    for (let turns = 0; turns < 4; turns++) candidates.push(...(await this.detect(blurred, scale, turns)));
    candidates.sort((a, b) => b.score - a.score);
    const faces: Face[] = [];
    for (const candidate of candidates) {
      if (faces.some((face) => distance(candidate.centre, middle(face)) < 0.5 * faceSize(face))) continue;
      const face = await this.measure(pixels, candidate);
      const same = (other: Face) =>
        distance(middle(face!), middle(other)) < 0.5 * Math.max(faceSize(face!), faceSize(other));
      if (face && !faces.some(same)) faces.push(face);
    }
    return faces.sort((a, b) => faceSize(b) - faceSize(a));
  }

  private async detect(blurred: Pixels, scale: number, turns: number): Promise<Candidate[]> {
    const toImage = placement([blurred.width / 2, blurred.height / 2], scale, -90 * turns, DETECTOR_SIZE);
    const input = cut(blurred, toImage, DETECTOR_SIZE).map((value) => value / 127.5 - 1);
    const outputs = await run(this.detector, input, DETECTOR_SIZE);
    const cells = DETECTOR_GRID * DETECTOR_GRID;
    const boxes = outputs.find((output) => output.length === cells * 16)!;
    const scores = outputs.find((output) => output.length === cells)!;

    const found: { score: number; centre: Point; width: number; height: number; eyes: [Point, Point] }[] = [];
    for (let cell = 0; cell < cells; cell++) {
      const score = sigmoid(scores[cell]!);
      if (score < MIN_DETECTION) continue;
      const anchorX = (((cell % DETECTOR_GRID) + 0.5) / DETECTOR_GRID) * DETECTOR_SIZE;
      const anchorY = ((Math.floor(cell / DETECTOR_GRID) + 0.5) / DETECTOR_GRID) * DETECTOR_SIZE;
      const at = (column: number) => boxes[cell * 16 + column]!;
      const point = (column: number): Point => [at(column) + anchorX, at(column + 1) + anchorY];
      found.push({ score, centre: point(0), width: at(2), height: at(3), eyes: [point(4), point(6)] });
    }
    found.sort((a, b) => b.score - a.score);
    const chosen: typeof found = [];
    for (const box of found) if (!chosen.some((other) => overlap(box, other) > MAX_OVERLAP)) chosen.push(box);
    return chosen.slice(0, MAX_CANDIDATES).map((box) => ({
      centre: apply(toImage, box.centre),
      size: Math.max(box.width, box.height) * scale * FACE_MARGIN,
      angle: angleBetween(apply(toImage, box.eyes[0]), apply(toImage, box.eyes[1])),
      score: box.score,
    }));
  }

  /** Twice: the first pass centres and straightens the view for the second. */
  private async measure(pixels: Pixels, start: Candidate): Promise<Face | null> {
    let candidate = start;
    let points: [number, number, number][] = [];
    let presence = 0;
    for (let pass = 0; pass < 2; pass++) {
      const scale = candidate.size / LANDMARK_SIZE;
      const toImage = placement(candidate.centre, scale, candidate.angle, LANDMARK_SIZE);
      const input = cut(pixels, toImage, LANDMARK_SIZE).map((value) => value / 255);
      const [landmarks, face] = await run(this.landmarks, input, LANDMARK_SIZE);
      presence = sigmoid(face![0]!);
      if (presence < 0.5) return null;
      points = Array.from({ length: landmarks!.length / 3 }, (_, i) => [
        ...apply(toImage, [landmarks![i * 3]!, landmarks![i * 3 + 1]!]),
        landmarks![i * 3 + 2]! * scale,
      ]);
      const [left, top, right, bottom] = around(points, rotation(-candidate.angle));
      candidate = {
        centre: apply(rotation(candidate.angle), [(left + right) / 2, (top + bottom) / 2]),
        size: Math.max(right - left, bottom - top) * FACE_MARGIN,
        angle: angleBetween(flat(points[LEFT_IRIS]!), flat(points[RIGHT_IRIS]!)),
        score: candidate.score,
      };
    }
    return describe(points, presence * candidate.score);
  }
}

const flat = ([x, y]: [number, number, number]): Point => [x, y];

function around(points: [number, number, number][], turn: Matrix): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of points.slice(0, SURFACE_POINTS)) {
    const [x, y] = apply(turn, flat(point));
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
}

function describe(points: [number, number, number][], confidence: number): Face {
  const roll = angleBetween(flat(points[LEFT_IRIS]!), flat(points[RIGHT_IRIS]!));
  const level = (index: number) => [...apply(rotation(-roll), flat(points[index]!)), points[index]![2]] as const;
  const [rightCheek, leftCheek, chin, forehead] = [RIGHT_CHEEK, LEFT_CHEEK, CHIN, FOREHEAD].map(level);
  return {
    leftEye: flat(points[LEFT_IRIS]!),
    rightEye: flat(points[RIGHT_IRIS]!),
    chin: flat(points[CHIN]!),
    box: around(points, rotation(0)),
    roll,
    yaw: degrees(Math.atan2(rightCheek![2] - leftCheek![2], rightCheek![0] - leftCheek![0])),
    pitch: degrees(Math.atan2(chin![2] - forehead![2], chin![1] - forehead![1])),
    confidence,
  };
}

interface Rectangle {
  centre: Point;
  width: number;
  height: number;
}

function overlap(a: Rectangle, b: Rectangle): number {
  const shared = (axis: 0 | 1, side: 'width' | 'height') =>
    Math.max(
      0,
      Math.min(a.centre[axis] + a[side] / 2, b.centre[axis] + b[side] / 2) -
        Math.max(a.centre[axis] - a[side] / 2, b.centre[axis] - b[side] / 2),
    );
  const both = shared(0, 'width') * shared(1, 'height');
  return both / (a.width * a.height + b.width * b.height - both);
}

async function run(model: CompiledModel, input: Float32Array, size: number): Promise<Float32Array[]> {
  const tensor = new Tensor(input, [1, size, size, 3]);
  const outputs = await model.run([tensor]);
  tensor.delete();
  return outputs.map((output) => {
    // Copied, because deleting the tensor frees its memory.
    const values = (output.toTypedArray() as Float32Array).slice();
    output.delete();
    return values;
  });
}
