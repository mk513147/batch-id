import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { outputName, uniqueNames } from '../../src/modules/batches/file-name.ts';
import { planZip, writeZip } from '../../src/modules/batches/zip.ts';

const FILES = [
  { name: 'Zoë.jpg', content: Buffer.from('first photo') },
  { name: 'two (2).png', content: Buffer.alloc(100_000, 7) },
];
const plan = planZip(
  FILES.map(({ name, content }) => ({ name, bytes: content.length, crc32: crc32(content) })),
  new Date('2026-12-24T10:20:30Z'),
);

describe('ZIP files', () => {
  it('has the planned size and points to every file', async () => {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const [content] = await Promise.all([
      new Response(readable).arrayBuffer().then((buffer) => Buffer.from(buffer)),
      writeZip(writable, plan, async (index) => new Blob([new Uint8Array(FILES[index]!.content)]).stream()),
    ]);
    expect(content.length).toBe(plan.size);

    const end = content.length - 22;
    expect(content.toString('latin1', end, end + 4)).toBe('PK\x05\x06');
    expect(content.readUInt16LE(end + 10)).toBe(2);
    let entry = content.readUInt32LE(end + 16);
    for (const file of FILES) {
      expect(content.toString('latin1', entry, entry + 4)).toBe('PK\x01\x02');
      expect(content.readUInt32LE(entry + 16)).toBe(crc32(file.content));
      const nameLength = content.readUInt16LE(entry + 28);
      expect(content.toString('utf8', entry + 46, entry + 46 + nameLength)).toBe(file.name);
      const local = content.readUInt32LE(entry + 42);
      expect(content.toString('latin1', local, local + 4)).toBe('PK\x03\x04');
      const start = local + 30 + nameLength;
      expect(content.subarray(start, start + content.readUInt32LE(entry + 20)).equals(file.content)).toBe(true);
      entry += 46 + nameLength;
    }
    expect(entry).toBe(end);
  });

  it('breaks off when a file is missing', async () => {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const writing = writeZip(writable, plan, () => Promise.reject(new Error('missing')));
    const received = new Response(readable).arrayBuffer();
    await expect(writing).rejects.toThrow('missing');
    await expect(received).rejects.toThrow();
  });
});

describe('names of final photos', () => {
  it('uses the new format and only characters every system accepts', () => {
    expect(outputName('Zoë.one.png', 'jpeg')).toBe('Zoë.one.jpg');
    expect(outputName('a:b"c?.jpg', 'png')).toBe('a_b_c_.png');
    expect(outputName('../../etc/passwd', 'jpeg')).not.toMatch(/[/\\]|^\./);
    expect(outputName('.jpg', 'jpeg')).toBe('photo.jpg');
    expect(outputName('CON.jpg', 'jpeg')).toBe('_CON.jpg');
  });

  it('keeps repeated names apart', () => {
    expect(uniqueNames(['a.jpg', 'A.jpg', 'a (2).jpg', 'a.jpg'])).toEqual(['a.jpg', 'A (2).jpg', 'a (2) (2).jpg', 'a (3).jpg']);
  });
});
