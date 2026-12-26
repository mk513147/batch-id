// @vitest-environment node
import { crc32 as referenceCrc32, deflateRawSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { crc32 } from '../src/processing/crc32.ts';
import { openArchive, type ArchiveLimits } from '../src/processing/zip.ts';

const MB = 1_000_000;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
/** Starts like a JPEG and is otherwise unique. */
const jpeg = (size = 100) => Buffer.concat([JPEG, randomBytes(size - 4)]);

interface File {
  name: string;
  content?: Buffer;
  stored?: boolean;
  /** Written in place of the true values. */
  fake?: { size?: number; method?: number; flags?: number; crc?: number };
}

function makeZip(files: File[], comment = ''): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const { name, content = Buffer.alloc(0), stored = false, fake = {} } of files) {
    const packed = stored ? content : deflateRawSync(content);
    const path = Buffer.from(name);
    // The fields that a file's own header and its entry in the list have in common.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(fake.flags ?? 0, 2);
    common.writeUInt16LE(fake.method ?? (stored ? 0 : 8), 4);
    common.writeUInt32LE(fake.crc ?? referenceCrc32(content), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(fake.size ?? content.length, 18);
    common.writeUInt16LE(path.length, 22);
    const position = Buffer.alloc(14);
    position.writeUInt32LE(offset, 10);
    parts.push(Buffer.from('PK\x03\x04'), common, path, packed);
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, position, path);
    offset += 30 + path.length + packed.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...parts, directory, end, Buffer.from(comment)]);
}

const open = (content: Buffer, limits: Partial<ArchiveLimits> = {}) =>
  openArchive(new Blob([new Uint8Array(content)]), { maxFileBytes: MB, maxTotalBytes: 10 * MB, ...limits });
const summary = async (content: Buffer, limits?: Partial<ArchiveLimits>) => {
  const { photos, rejected } = await open(content, limits);
  return { photos: photos.map(({ name, format }) => `${name} ${format}`), rejected };
};

describe('ZIP files', () => {
  it('calculates the same checksum as zlib', () => {
    const content = randomBytes(1000);
    expect(crc32(content)).toBe(referenceCrc32(content));
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('finds photos by content and reports the rest', async () => {
    const photo = jpeg();
    const content = makeZip([
      { name: 'a.jpg', content: photo },
      { name: 'stored.jpg', content: photo, stored: true },
      { name: 'misnamed.txt', content: Buffer.from('\x89PNG\r\n\x1a\n....', 'latin1') },
      { name: 'c.webp', content: Buffer.from('RIFF\x04\x00\x00\x00WEBP', 'latin1') },
      { name: 'virus.jpg', content: Buffer.from('MZ program') },
      { name: 'nested.zip', content: makeZip([{ name: 'inner.jpg', content: jpeg() }]) },
      { name: 'empty.jpg' },
      { name: 'folder/' },
      { name: '__MACOSX/._a.jpg', content: JPEG },
      { name: '.DS_Store', content: Buffer.from('x') },
      { name: 'sub/Thumbs.db', content: Buffer.from('x') },
    ]);
    const { photos, rejected } = await open(content);
    expect(photos.map(({ name, format }) => [name, format])).toEqual([
      ['a.jpg', 'jpeg'], ['stored.jpg', 'jpeg'], ['misnamed.txt', 'png'], ['c.webp', 'webp'],
    ]);
    expect(rejected).toEqual(['virus.jpg', 'nested.zip', 'empty.jpg'].map((name) => ({ name, reason: 'unsupported_type' })));
    for (const index of [0, 1]) expect(Buffer.from(await photos[index]!.read())).toEqual(photo);
  });

  it('reads archives with a comment, or with something else before them', async () => {
    const content = makeZip([{ name: 'a.jpg', content: jpeg() }], 'made by a program');
    expect((await summary(content)).photos).toEqual(['a.jpg jpeg']);
    expect((await summary(Buffer.concat([randomBytes(500), content]))).photos).toEqual(['a.jpg jpeg']);
  });

  it('shows names without folders', async () => {
    const names = ['../../../etc/passwd.jpg', 'C:\\Windows\\evil.jpg', 'fotos/Zoë.jpg'];
    const { photos } = await open(makeZip(names.map((name) => ({ name, content: jpeg() }))));
    expect(photos.map(({ name }) => name)).toEqual(['passwd.jpg', 'evil.jpg', 'Zoë.jpg']);
  });

  it.each([
    ['empty', Buffer.alloc(0)],
    ['only a signature', Buffer.from('PK\x03\x04')],
    ['cut off', makeZip([{ name: 'a.jpg', content: jpeg() }]).subarray(0, -30)],
    ['without its start', makeZip([{ name: 'a.jpg', content: jpeg() }]).subarray(-30)],
  ])('refuses a malformed archive: %s', async (_, content) => {
    await expect(open(content)).rejects.toThrow('invalid_archive');
  });

  it('refuses archives that would unpack to too much', async () => {
    const bomb = makeZip(Array.from({ length: 5 }, (_, i) => ({ name: `${i}.jpg`, content: Buffer.concat([JPEG, Buffer.alloc(20 * MB)]) })));
    expect(bomb.length).toBeLessThan(MB);
    await expect(open(bomb, { maxTotalBytes: 50 * MB })).rejects.toThrow('archive_too_large');
  });

  it('stops unpacking at the declared size', async () => {
    const content = Buffer.concat([JPEG, Buffer.alloc(20 * MB)]);
    const { photos } = await open(makeZip([{ name: 'a.jpg', content, fake: { size: 1000 } }]));
    await expect(photos[0]!.read()).rejects.toThrow('damaged');
  });

  it('limits the number of files and the size of their list', async () => {
    await expect(open(makeZip(Array.from({ length: 2001 }, (_, i) => ({ name: `${i}.jpg` }))))).rejects.toThrow('archive_too_many_files');
    const long = Array.from({ length: 20 }, (_, i) => ({ name: 'x'.repeat(60_000) + i }));
    await expect(open(makeZip(long))).rejects.toThrow('archive_too_many_files');
  });

  it('refuses encrypted, oversized and damaged photos one by one', async () => {
    const content = jpeg(2000);
    const good = { name: 'good.jpg', content: jpeg() };
    const files: File[] = [
      { name: 'secret.jpg', content, fake: { flags: 1 } },
      { name: 'exotic.jpg', content, fake: { method: 14 } },
      { name: 'big.jpg', content },
      good,
    ];
    expect(await summary(makeZip(files), { maxFileBytes: 1999 })).toEqual({
      photos: ['good.jpg jpeg'],
      rejected: [
        { name: 'secret.jpg', reason: 'encrypted' },
        { name: 'exotic.jpg', reason: 'damaged' },
        { name: 'big.jpg', reason: 'file_too_large' },
      ],
    });
    const { photos } = await open(makeZip([{ name: 'a.jpg', content, fake: { crc: 1 } }]));
    await expect(photos[0]!.read()).rejects.toThrow('damaged');
  });
});
