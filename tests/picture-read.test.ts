import { describe, expect, it } from 'vitest';
import { endOf } from '../src/picture-read';

const bytes = (...parts: Array<number[] | string>) => new Uint8Array(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((letter) => letter.charCodeAt(0)) : part)));
const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const START = [0xff, 0xd8], END = [0xff, 0xd9], NOISE = [1, 2, 0xff, 0x00, 7, 0xff, 0xd0, 9, 0xff, 0x00, 0xd9];
/** A small picture inside the first segment, as a camera writes it, with an end of its own. */
const EXIF = segment(0xe1, [...'Exif'].map((letter) => letter.charCodeAt(0)).concat(0, 0, ...START, 5, 5, ...END)), SCAN = [...segment(0xda, [1, 1, 0, 0, 63, 0]), ...NOISE];
const HEAD = [...START, ...EXIF, ...segment(0xdb, [1, 2, 3]), ...segment(0xc2, [8, 0, 1, 0, 1])];
const FILM = [0, 0, 0, 0x18, ...[...'ftypmp42'].map((letter) => letter.charCodeAt(0)), 4, 0xff, 0xd9, 0xff, 0xd8, 0xff, 0xc4, 3];
const chunk = (name: string, body: number[]) => [0, 0, 0, body.length, ...[...name].map((letter) => letter.charCodeAt(0)), ...body, 0, 0, 0, 0];

describe('where the picture in a file ends', () => {
  const plain = [...HEAD, ...SCAN, ...END];
  it.each<[string, number[], number[]]>([
    ['nothing', plain, []], ['a film (Google: straight after the picture)', plain, FILM], ['a film and a table (Samsung)', plain, [0, 0, 0x30, 0x0a, ...'MotionPhoto_Data'.split('').map((c) => c.charCodeAt(0)), ...FILM, ...'SEFHSEFT'.split('').map((c) => c.charCodeAt(0))]],
    ['a second picture (MPF, light map)', plain, [...START, ...SCAN, ...END]], ['a film without the end mark in it', plain, [0, 0, 0, 0x18, 1, 2, 3]],
    ['more than one scan', [...HEAD, ...SCAN, ...segment(0xc4, [0xff, 0xd9, 1]), ...SCAN, ...END], FILM], ['bytes that fill up before a mark', [...HEAD, ...SCAN, 0xff, 0xff, ...END], FILM],
  ])('a JPEG with %s behind it', (_, picture, behind) => { expect(endOf(bytes(picture, behind))).toBe(picture.length); });
  it('a JPEG that is cut off has none, wherever it is cut', () => { for (let at = 2; at < plain.length; at++) expect(endOf(bytes(plain.slice(0, at)))).toBeUndefined(); });
  it('a PNG, also with bytes behind it, and a PNG that is cut off', () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk('IHDR', [1, 2]), ...chunk('IDAT', [...'IEND'].map((c) => c.charCodeAt(0))), ...chunk('IEND', [])];
    expect(endOf(bytes(png))).toBe(png.length); expect(endOf(bytes(png, FILM))).toBe(png.length); for (let at = 8; at < png.length; at++) expect(endOf(bytes(png.slice(0, at)))).toBeUndefined();
  });
});
