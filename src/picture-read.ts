import { Platform, type App, type TFile } from 'obsidian';
import type { Grey } from './picture-lay';
import { FINE, SMALL } from './picture-match';
import { pageIn } from './page-paths';
import { letGo, type PdfPages } from './pdf-pages';

/** A picture as its file has it now. */
export interface Picture { hash: string; width: number; height: number; /** A small copy, as a JPEG. */ small: ArrayBuffer; copy: Grey; /** The file has no end, so more of it can come. */ isPart?: boolean }
/** Why a file gives no picture: it cannot be opened, it is too large to open unasked, or it changed while it was read. */
export type Unread = 'damaged' | 'large' | 'changing';

/** Bytes, and points of the picture, above which a file is not read unasked. The memory of a phone is small, and a picture takes four bytes for a point. */
const limits = () => (Platform.isMobile ? { bytes: 40e6, points: 50e6 } : { bytes: 300e6, points: 250e6 });

async function hashOf(bytes: BufferSource): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).slice(0, 8).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Where the picture in a file ends, or undefined when its end is not there: a sync can write a file in parts.
 * A phone can keep a film, or a second picture, behind the picture. So the end is found by going from one part of the
 * picture to the next. A film can hold the same two bytes as the end of a JPEG, and the small picture that a camera keeps in front has an end too.
 */
export function endOf(bytes: Uint8Array<ArrayBuffer>): number | undefined {
  const { length } = bytes, view = new DataView(bytes.buffer, bytes.byteOffset, length), starts = (...head: number[]) => head.every((byte, index) => bytes[index] === byte);
  if (starts(0xff, 0xd8)) return endOfJpeg(bytes, view);
  if (starts(0x89, 0x50, 0x4e, 0x47)) {
    // Each part has its length, a name, its bytes and a sum.
    for (let at = 8; at + 12 <= length;) { const end = at + 12 + view.getUint32(at); if (view.getUint32(at + 4) === 0x49454e44) return end <= length ? end : undefined; at = end; }
    return undefined;
  }
  if (starts(0x47, 0x49, 0x46)) return bytes.subarray(Math.max(0, length - 1024)).includes(0x3b) ? length : undefined;
  if (starts(0x52, 0x49, 0x46, 0x46) && length > 8) return view.getUint32(4, true) + 8 <= length + 1 ? length : undefined;
  if (starts(0x42, 0x4d) && length > 6) return view.getUint32(2, true) <= length ? length : undefined;
  return length || undefined;
}
function endOfJpeg(bytes: Uint8Array, view: DataView): number | undefined {
  for (let at = 2; at + 1 < bytes.length;) {
    // The points of the picture: a mark in them is a 0xff with a zero, or a number for a new start, behind it.
    if (bytes[at] !== 0xff) { at = bytes.indexOf(0xff, at); if (at < 0) return undefined; continue; }
    const mark = bytes[at + 1];
    if (mark === 0xd9) return at + 2;
    if (mark === 0xff) at += 1;
    else if (mark <= 0x01 || (mark >= 0xd0 && mark <= 0xd8)) at += 2;
    else if (at + 3 < bytes.length) at += 2 + Math.max(2, view.getUint16(at + 2));
    else return undefined;
  }
  return undefined;
}

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' };

async function opened<T>(blob: Blob, act: (image: HTMLImageElement) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(blob), image = createEl('img');
  try {
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('This image could not be opened.')); image.src = url; });
    return await act(image);
  } finally { image.removeAttribute('src'); URL.revokeObjectURL(url); }
}

/** A picture drawn so that its longest side is `most` or less. What is clear in it is drawn on grey, where black and white lines both show. */
function drawn(from: CanvasImageSource, width: number, height: number, most: number): HTMLCanvasElement {
  const scale = Math.min(1, most / Math.max(width, height)), canvas = createEl('canvas');
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.fillStyle = '#808080'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high'; context.drawImage(from, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function greyOf(canvas: HTMLCanvasElement): Grey {
  const { width, height } = canvas, { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height), grey = new Float32Array(width * height);
  for (let at = 0; at < grey.length; at++) grey[at] = data[at * 4] * .299 + data[at * 4 + 1] * .587 + data[at * 4 + 2] * .114;
  return { width, height, data: grey };
}

/** The picture in a file, or why there is none. All of it is from the same bytes. */
export async function readPicture(app: App, file: TFile): Promise<Picture | Unread> {
  const { size, mtime } = file.stat, limit = limits();
  if (size > limit.bytes) return 'large';
  const all = await app.vault.readBinary(file);
  if (file.stat.size !== size || file.stat.mtime !== mtime || all.byteLength !== size) return 'changing';
  // What is behind the picture is no part of it: a new film changes nothing for the regions.
  const end = endOf(new Uint8Array(all)), bytes = new Uint8Array(all, 0, end ?? size);
  const hash = await hashOf(bytes), blob = new Blob([bytes], { type: TYPES[file.extension.toLowerCase()] ?? '' });
  try {
    return await opened(blob, async (image) => {
      const { naturalWidth: width, naturalHeight: height } = image;
      if (!width || !height) return 'damaged';
      if (width * height > limit.points) return 'large';
      // Made off the main thread. It does not know SVG. A damaged file that still opens is a picture with a part missing, and that is what the owner sees too.
      const scale = Math.min(1, FINE / Math.max(width, height));
      let bitmap: ImageBitmap | undefined;
      if (file.extension.toLowerCase() !== 'svg') bitmap = await createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(width * scale)), resizeHeight: Math.max(1, Math.round(height * scale)), resizeQuality: 'high' }).catch(() => undefined);
      if (!bitmap) await image.decode();
      const fine = drawn(bitmap ?? image, width, height, FINE), small = await smallOf(fine);
      bitmap?.close();
      if (!small) return 'damaged';
      return { hash, width, height, small, copy: greyOf(fine), ...(end === undefined ? { isPart: true } : {}) };
    });
  } catch { return 'damaged'; }
}

const smallOf = async (fine: HTMLCanvasElement): Promise<ArrayBuffer | undefined> => { const tiny = drawn(fine, fine.width, fine.height, SMALL); return (await new Promise<Blob | null>((resolve) => tiny.toBlob(resolve, 'image/jpeg', .85)))?.arrayBuffer(); };

/**
 * Reads pages of PDFs as `readPicture` reads images. A page is named by all bytes of its PDF and its number, because two devices
 * draw the same page with other pixels. So each change of a PDF asks again for its pages, and a page that looks the same is still right.
 */
export function pageReader(pages: () => PdfPages): (app: App, file: TFile, path: string) => Promise<Picture | Unread> {
  /** A PDF with many marked pages is read once. */
  let last: { of: string; hash: string; isPart: boolean } | undefined;
  return async (app, file, path) => {
    const { size, mtime } = file.stat, of = `${file.path} ${size} ${mtime}`, page = pageIn(path)?.page;
    if (!page) return 'damaged';
    if (size > limits().bytes) return 'large';
    if (last?.of !== of) {
      const all = await app.vault.readBinary(file);
      if (file.stat.size !== size || file.stat.mtime !== mtime || all.byteLength !== size) return 'changing';
      // The last words of a PDF. A sync that writes a file in parts brings them last.
      last = { of, hash: await hashOf(all), isPart: !new TextDecoder('latin1').decode(all.slice(-2048)).includes('%%EOF') };
    }
    const { hash, isPart } = last;
    try {
      const { width, height } = await pages().size(path), canvas = await pages().draw(path, { x: 0, y: 0, width, height, level: Math.min(1, FINE / Math.max(width, height)) });
      try { const fine = drawn(canvas, canvas.width, canvas.height, FINE), small = await smallOf(fine); return small ? { hash: await hashOf(new TextEncoder().encode(`${hash} page ${page}`)), width, height, small, copy: greyOf(fine), ...(isPart ? { isPart } : {}) } : 'damaged'; } finally { letGo(canvas); }
    } catch { return 'damaged'; }
  };
}

/** The grey values of a small copy. */
export async function greyOfSmall(small: ArrayBuffer): Promise<Grey> {
  return opened(new Blob([small], { type: 'image/jpeg' }), async (image) => greyOf(drawn(image, image.naturalWidth, image.naturalHeight, SMALL)));
}
/** A small copy as an address that an image can show. */
export function addressOf(small: ArrayBuffer): string { let text = ''; for (const byte of new Uint8Array(small)) text += String.fromCharCode(byte); return `data:image/jpeg;base64,${btoa(text)}`; }
