// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { MAX_PIXELS, readPhotoHeader } from '../src/processing/photo-file.ts';
import { PhotoProcessor, type PhotoWorker } from '../src/processing/photo-processor.ts';

const RULES = { width: 413, height: 531, eyeLine: 0.46, headHeight: 0.74 };

/** The start and end of a PNG file, without the picture. */
function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const file = new Uint8Array(45);
  const view = new DataView(file.buffer);
  file.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, width);
  view.setUint32(20, height);
  view.setUint32(37, 0x49454e44);
  return file;
}

const segment = (marker: number, content: number[]) => [0xff, marker, 0, content.length + 2, ...content];
const frame = segment(0xc0, [8, 0x02, 0x13, 0x01, 0x9d, 3]);
const scan = segment(0xda, [0, 0]);

describe('photo headers', () => {
  it('reads the size of each format', () => {
    expect(readPhotoHeader(png(4000, 3000))).toEqual({ format: 'png', width: 4000, height: 3000 });
    const jpeg = [0xff, 0xd8, ...segment(0xe0, [1, 2, 3]), 0xff, ...frame, ...scan, 1, 2, 3, 0xff, 0xd9, 0, 0];
    expect(readPhotoHeader(Uint8Array.from(jpeg))).toEqual({ format: 'jpeg', width: 413, height: 531 });
    const webp = new Uint8Array(30);
    webp.set(Buffer.from('RIFF\x16\x00\x00\x00WEBPVP8X', 'latin1'));
    webp.set([0x9c, 0x01, 0, 0x12, 0x02, 0], 24);
    expect(readPhotoHeader(webp)).toEqual({ format: 'webp', width: 413, height: 531 });
  });

  it('refuses files whose end is missing', () => {
    // The end marker of the small preview inside the header must not count.
    const preview = segment(0xe1, [0xff, 0xd8, 0xff, 0xd9]);
    const cutOff = [
      Uint8Array.from([0xff, 0xd8, ...preview, ...frame, ...scan, 1, 2, 3]),
      Uint8Array.from([0xff, 0xd8, ...preview]),
      png(10, 10).subarray(0, 40),
      png(10, 10).subarray(0, 20),
      new TextEncoder().encode('RIFF\x99\x00\x00\x00WEBPVP8X'),
    ];
    for (const file of cutOff) expect(() => readPhotoHeader(file)).toThrow('unreadable');
  });

  it('refuses other files, and photos too large to decode safely', () => {
    for (const text of ['', 'not a photo', 'GIF89a..........', 'PK\x03\x04............']) {
      expect(() => readPhotoHeader(new TextEncoder().encode(text))).toThrow('unreadable');
    }
    expect(() => readPhotoHeader(png(0, 10))).toThrow('unreadable');
    expect(() => readPhotoHeader(png(MAX_PIXELS / 1000 + 1, 1000))).toThrow('too_many_pixels');
    expect(() => readPhotoHeader(png(0xffffffff, 0xffffffff))).toThrow('too_many_pixels');
  });
});

function setup(maxWorkers = 3) {
  const workers: (PhotoWorker & { terminate: ReturnType<typeof vi.fn> })[] = [];
  const processor = new PhotoProcessor(() => {
    const worker = { postMessage: vi.fn(), onmessage: null, onerror: null, terminate: vi.fn() };
    workers.push(worker);
    return worker;
  }, maxWorkers);
  const reply = (index: number, data: unknown) => workers[index]!.onmessage!.call(workers[index] as unknown as Worker, { data } as MessageEvent);
  const crash = (index: number) => workers[index]!.onerror!.call(workers[index] as unknown as Worker, {} as ErrorEvent);
  const analyse = (width = 1000, height = 1000, signal?: AbortSignal) =>
    processor.analyse(new Blob([png(width, height)]), RULES, signal ? { signal } : {});
  return { processor, workers, reply, crash, analyse };
}
/** Lets files be read and the next job start. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('photo processor', () => {
  it('processes a few photos at a time and reuses its workers', async () => {
    const t = setup(2);
    const results = [t.analyse(), t.analyse(), t.analyse()];
    await settle();
    expect(t.workers).toHaveLength(2);
    t.reply(0, { result: 'first' });
    await expect(results[0]).resolves.toBe('first');
    expect(t.workers).toHaveLength(2);
    expect(t.workers[0]!.postMessage).toHaveBeenCalledTimes(2);
  });

  it('never decodes more at once than the largest photo allowed', async () => {
    const t = setup();
    void t.analyse(8000, 6000);
    void t.analyse(8000, 6000);
    await settle();
    expect(t.workers).toHaveLength(1);
    t.reply(0, { result: 'done' });
    expect(t.workers[0]!.postMessage).toHaveBeenCalledTimes(2);
  });

  it('refuses bad files without starting a worker', async () => {
    const t = setup();
    await expect(t.processor.analyse(new Blob(['text']), RULES)).rejects.toMatchObject({ reason: 'unreadable' });
    expect(t.workers).toHaveLength(0);
  });

  it('reports a problem with one photo and continues', async () => {
    const t = setup(1);
    const results = [t.analyse(), t.analyse()];
    await settle();
    t.reply(0, { problem: 'unreadable' });
    await expect(results[0]).rejects.toMatchObject({ reason: 'unreadable' });
    t.reply(0, { result: 'second' });
    await expect(results[1]).resolves.toBe('second');
  });

  it('replaces a worker that crashed', async () => {
    const t = setup(1);
    const results = [t.analyse(), t.analyse()];
    await settle();
    t.crash(0);
    await expect(results[0]).rejects.toMatchObject({ reason: 'failed' });
    expect(t.workers[0]!.terminate).toHaveBeenCalled();
    t.reply(1, { result: 'second' });
    await expect(results[1]).resolves.toBe('second');
  });

  it('drops cancelled photos', async () => {
    const t = setup(1);
    const cancel = new AbortController();
    const results = [t.analyse(), t.analyse(1000, 1000, cancel.signal)];
    await settle();
    cancel.abort();
    await expect(results[1]).rejects.toMatchObject({ name: 'AbortError' });
    t.reply(0, { result: 'first' });
    await results[0];
    expect(t.workers[0]!.postMessage).toHaveBeenCalledTimes(1);
  });

  it('stops everything, and can start again', async () => {
    const t = setup(1);
    const results = [t.analyse(), t.analyse()];
    await settle();
    t.processor.stop();
    for (const result of results) await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(t.workers[0]!.terminate).toHaveBeenCalled();
    const again = t.analyse();
    await settle();
    t.reply(1, { result: 'again' });
    await expect(again).resolves.toBe('again');
  });
});
