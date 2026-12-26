import { crc32 as referenceCrc32, deflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  content?: Buffer;
  stored?: boolean;
  /** Written in place of the true values. */
  fake?: { size?: number; method?: number; flags?: number; crc?: number };
}

export function makeZip(files: ZipEntry[], comment = ''): Buffer {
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
