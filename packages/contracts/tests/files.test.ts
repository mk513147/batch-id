import { describe, expect, it } from 'vitest';
import { cleanName, detectFormat } from '../src/index.ts';

describe('detectFormat', () => {
  it.each([
    ['\xff\xd8\xff\xe0', 'jpeg'],
    ['\x89PNG\r\n\x1a\n', 'png'],
    ['RIFF\x10\x00\x00\x00WEBP', 'webp'],
    ['RIFF\x10\x00\x00\x00WAVE', undefined],
    ['PK\x03\x04', 'zip'],
    ['GIF89a', undefined],
    ['', undefined],
  ])('%j is %s', (start, format) => {
    expect(detectFormat(Buffer.from(start, 'latin1'))).toBe(format);
  });
});

describe('cleanName', () => {
  it.each([
    ['photo.jpg', 'photo.jpg'],
    ['../../etc/passwd', 'passwd'],
    ['C:\\photos\\me.jpg', 'me.jpg'],
    ['a\u0000b\u202egpj.exe', 'abgpj.exe'],
    ['folder/', 'Unnamed file'],
    ['é'.repeat(300), 'é'.repeat(255)],
  ])('cleans %j', (name, expected) => {
    expect(cleanName(name)).toBe(expected);
  });
});
