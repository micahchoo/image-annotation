import type { Size } from './pixels';
import type { Box } from './sight';
import { threadOf } from './thread';

/**
 * Pixels of an image above which the browser's own way is too slow. It keeps a decoded image only up to a size, and opens
 * the whole file again for each part that a scroll brings into view: with 140 million pixels every such frame took a second.
 */
export const HEAVY = 64e6;
/** Pixels of a sharp part. It is several views large, so that a small scroll needs no other one. 64 MB. */
const PART = 16e6, MOST = 64e6;
/** Milliseconds of rest before a part is asked for, and after one that failed. */
const REST = 80, AGAIN = 3000;

/** A part of the image in its own pixels, and how large it is drawn: 1 is every pixel, 0.5 every second one. */
export interface Cut { x: number; y: number; width: number; height: number; level: number }
/** Opens an image file, beside the page. */
export interface Opener { open(cut: Cut): Promise<ImageBitmap>; close(): void }

/** How much is drawn at once. `least` and `most` are pixels of a part, `times` how many views it holds, `room` how far beyond the view it must reach, `top` the finest level. */
export interface Amount { least: number; most: number; times: number; room: number; top: number }
/** The amounts of the editor. `coarse` is the longest side of the copy of the whole image. */
export interface EditorAmount extends Amount { coarse: number }
const EDITOR: EditorAmount = { least: PART, most: MOST, times: 4, room: 0.25, top: 1, coarse: 4096 };
/** A page of a PDF is drawn when it is wanted, so it is sharp at each zoom. The page of Obsidian draws it, and not a thread, so a part is smaller. */
export const PAGE: EditorAmount = { ...EDITOR, least: 6e6, most: 32e6, top: 16, coarse: 1800 };
/** As much as Obsidian's own PDF view draws on a phone. */
export const PHONE_PAGE: EditorAmount = { ...PAGE, least: 2e6, most: 5e6, times: 2, room: 0.1, coarse: 1600 };

/**
 * The part to draw for a view, or undefined when `have` is enough. `scale` is pixels of the screen for one of the image,
 * `coarse` what the coarse copy has. The part is centred on the view and shifted, not cut, at the edges of the image.
 */
export function cutFor(view: Box, size: Size, scale: number, coarse: number, have?: Cut, { least, most, times: views, room, top }: Amount = EDITOR): Cut | undefined {
  if (!(scale > coarse)) return undefined;
  const level = Math.min(top, 2 ** Math.ceil(Math.log2(scale) - 1e-9)), seen = { x: view.x * size.width, y: view.y * size.height, width: Math.max(1, view.width * size.width), height: Math.max(1, view.height * size.height) };
  const reach = (part: Cut) => part.level >= level && part.x <= Math.max(0, seen.x - room * seen.width) && part.y <= Math.max(0, seen.y - room * seen.height)
    && part.x + part.width >= Math.min(size.width, seen.x + seen.width * (1 + room)) && part.y + part.height >= Math.min(size.height, seen.y + seen.height * (1 + room));
  if (have && reach(have)) return undefined;
  const points = Math.max(least, Math.min(most, seen.width * seen.height * level ** 2 * views)) / level ** 2;
  // As many views in each direction. A direction that the image fills gives its rest to the other one.
  const times = Math.sqrt(points / (seen.width * seen.height));
  let width = Math.min(size.width, seen.width * times), height = Math.min(size.height, points / width);
  width = Math.min(size.width, points / height); width = Math.max(1, Math.round(width)); height = Math.max(1, Math.round(height));
  const along = (start: number, length: number, part: number, whole: number) => Math.round(Math.max(0, Math.min(whole - part, start + length / 2 - part / 2)));
  const cut = { x: along(seen.x, seen.width, width, size.width), y: along(seen.y, seen.height, height, size.height), width, height, level };
  // A screen larger than the most that a part can be: the same part again would be no better.
  return have && have.level >= level && have.x === cut.x && have.y === cut.y && have.width === width && have.height === height ? undefined : cut;
}

/**
 * The work of the other thread. The whole file is opened, and a canvas cuts it: where a photo's file says that it is turned
 * (EXIF 6 and 8), Chromium's `createImageBitmap` cuts the part at another place, from the file and also from the opened image.
 */
const WORK = `const act=async({blob,cut:{x,y,width,height,level}})=>{let whole;try{whole=await createImageBitmap(blob);const wide=Math.max(1,Math.round(width*level)),high=Math.max(1,Math.round(height*level)),canvas=new OffscreenCanvas(wide,high),context=canvas.getContext('2d');if(!context)throw new Error('no drawing area');context.imageSmoothingQuality='high';context.drawImage(whole,x,y,width,height,0,0,wide,high);const part=canvas.transferToImageBitmap();return [part,[part]]}finally{whole&&whole.close()}}`;

/** Opens the file of an image in a thread of its own, one part after the other. */
export async function openerOf(url: string): Promise<Opener> {
  // The address leads to a file of the vault. `requestUrl` is for the network and does not know it.
  const answer = await activeWindow.fetch(url);
  if (!answer.ok) throw new Error('The file could not be read.');
  const blob = await answer.blob(), thread = threadOf(WORK);
  return { open: (cut) => thread.ask<ImageBitmap>({ blob, cut }), close: () => thread.end() };
}

export interface ScanOptions {
  /** Where the copies are drawn: over the image, under the regions. */
  stage: HTMLElement;
  image: HTMLImageElement;
  size: Size;
  opener: Promise<Opener>;
  /** What is in view, and pixels of the screen for one of the image. */
  view: () => { part: Box; scale: number } | undefined;
  /** The coarse copy is there, or it cannot be made, and why, and the browser's own image is back. */
  ready: (coarse: HTMLCanvasElement | undefined, problem?: unknown) => void;
  /** A sharp part could not be made. */
  failed: () => void;
  amount?: EditorAmount;
}

/**
 * Shows an image that is too large for the browser's own way: a coarse copy of all of it, and over that one sharp part
 * around the view. While another part is opened, the coarse copy is seen, and everything can be done as usual.
 */
export class ScanParts {
  private readonly whole = canvas('is-whole'); private readonly sharp = canvas('is-sharp');
  private opener?: Opener; private coarse = 0; private have?: Cut;
  private isOpening = false; private isEnded = false; private timer?: number; private failedAt = -AGAIN; private isTold = false;

  constructor(private readonly options: ScanOptions) {
    const { stage, image, size } = options, { width, height } = size, { coarse, top } = options.amount ?? EDITOR, level = Math.min(top, coarse / Math.max(width, height));
    image.classList.add('is-behind'); image.after(this.whole, this.sharp);
    void (async () => {
      try {
        this.opener = await options.opener;
        const part = await this.opener.open({ x: 0, y: 0, width, height, level });
        if (this.isEnded) { part.close(); return; }
        draw(this.whole, part); this.coarse = level; stage.classList.add('has-parts'); options.ready(this.whole); this.follow();
      } catch (problem) {
        if (this.isEnded) return;
        this.end(); options.ready(undefined, problem);
      }
    })();
  }

  /** The view changed: asks for the part that it needs, when it is still for a moment. */
  follow() {
    if (this.isEnded || !this.coarse || this.isOpening) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.look(), Math.max(REST, this.failedAt + AGAIN - performance.now()));
  }
  private async look() {
    const { options } = this, view = options.view(), cut = view && cutFor(view.part, options.size, view.scale, this.coarse, this.have, options.amount);
    // So far away the coarse copy is as good. The part stays, because the next step can need it.
    if (!cut || !this.opener || this.isOpening) return;
    this.isOpening = true;
    try {
      const part = await this.opener.open(cut);
      if (this.isEnded) { part.close(); return; }
      draw(this.sharp, part); this.have = cut; this.isTold = false;
      const share = (value: number, all: number) => `${(value / all) * 100}%`, { width, height } = options.size;
      Object.assign(this.sharp.style, { left: share(cut.x, width), top: share(cut.y, height), width: share(cut.width, width), height: share(cut.height, height) });
      this.sharp.hidden = false;
    } catch {
      if (this.isEnded) return;
      this.failedAt = performance.now(); if (!this.isTold) options.failed(); this.isTold = true;
    } finally { this.isOpening = false; }
    this.follow();
  }

  /** Gives the memory back, and the browser its image. */
  end() {
    this.isEnded = true; window.clearTimeout(this.timer); this.opener?.close(); if (!this.opener) void this.options.opener.then((opener) => opener.close(), () => undefined);
    // An element that is thrown away can keep its memory for a while. One without a size has none.
    for (const one of [this.whole, this.sharp]) { one.width = one.height = 0; one.remove(); }
    this.options.stage.classList.remove('has-parts'); this.options.image.classList.remove('is-behind');
  }
}

function canvas(name: string): HTMLCanvasElement {
  const made = createEl('canvas'); made.className = `region-editor__copy ${name}`; made.hidden = name === 'is-sharp'; made.setAttribute('aria-hidden', 'true'); return made;
}
/** Hands the pixels over without a copy of them. */
function draw(to: HTMLCanvasElement, part: ImageBitmap) {
  to.width = part.width; to.height = part.height;
  const context = to.getContext('bitmaprenderer');
  if (!context) { part.close(); throw new Error('This device could not make a drawing area.'); }
  context.transferFromImageBitmap(part);
}
