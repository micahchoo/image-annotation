import type { Geometry } from './types';
import { cropBox } from './geometry';
import { HEAVY, type Cut } from './scan-parts';
import { letGo } from './pdf-pages';
import type { Size } from './pixels';
import { threadOf, type Thread } from './thread';

/** The longest side of a small crop, in pixels. Twice what a card shows, for a screen with fine pixels. */
const SIDE = 360;
/** Pixels of a crop for one of a page of a PDF at most: letters of 5 points are easy to read then. */
const NEAR = 3;

/** An image that is drawn when it is wanted, at any size and never as a whole: a page of a PDF. */
export interface Drawer { size: Size; draw(cut: Cut): Promise<HTMLCanvasElement> }

/** Cuts crops of regions out of one image after the other. It holds one image, because an open one takes four bytes for each pixel. */
export interface Cutter {
  /** Opens an image in place of the one that is open. Gives the number of pixels that are in the memory then. */
  open(image: Blob | Drawer, name: string): Promise<number>;
  /** The part of the open image inside a shape, small. */
  cut(geometry: Geometry): Promise<Blob>;
  /** Lets go of the open image. */
  rest(): void;
  end(): void;
}
/** One that also gives parts of any size, to draw at once. */
export interface PartCutter extends Cutter { part(cut: Cut): Promise<ImageBitmap> }

/** What to draw where: the box of a shape in pixels of the image, how large it gets, and the corners of a polygon in it. */
interface Plan { x: number; y: number; width: number; height: number; wide: number; high: number; corners?: number[][] }
function planOf(geometry: Geometry, width: number, height: number, top = 1): Plan {
  const box = cropBox(geometry, width, height), w = Math.max(1, box.width), h = Math.max(1, box.height), scale = Math.min(top, SIDE / Math.max(w, h)), wide = Math.max(1, Math.round(w * scale)), high = Math.max(1, Math.round(h * scale));
  return { x: box.x, y: box.y, width: w, height: h, wide, high, ...(geometry.type === 'polygon' ? { corners: geometry.points.map(({ x, y }) => [((x * width - box.x) / w) * wide, ((y * height - box.y) / h) * high]) } : {}) };
}
/** The drawing itself. The thread gets it as text, so it uses nothing from outside. */
const paint = (context: CanvasRenderingContext2D, image: CanvasImageSource, { x, y, width, height, wide, high, corners }: Plan) => {
  context.imageSmoothingQuality = 'high';
  if (corners) { context.beginPath(); for (const [a, b] of corners) context.lineTo(a, b); context.clip(); }
  context.drawImage(image, x, y, width, height, 0, 0, wide, high);
};
/**
 * The image is opened whole and cut by a canvas: `createImageBitmap` cuts a turned photo (EXIF 6 and 8) at another place.
 * A crop in WebP is small and can be clear outside a polygon. A device that cannot write it gives PNG.
 */
const WORK = `let whole;const paint=${paint.toString()},act=async({open,plan,isPart})=>{if(!plan){whole&&whole.close();whole=undefined;if(open)whole=await createImageBitmap(open);return [whole&&{width:whole.width,height:whole.height}]}const canvas=new OffscreenCanvas(plan.wide,plan.high),context=canvas.getContext('2d');if(!context)throw new Error('no drawing area');paint(context,whole,plan);if(isPart){const part=canvas.transferToImageBitmap();return [part,[part]]}return [await canvas.convertToBlob({type:'image/webp',quality:.8})]}`;

function drawn(image: CanvasImageSource, plan: Plan): HTMLCanvasElement {
  const canvas = createEl('canvas'); canvas.width = plan.wide; canvas.height = plan.high;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This device could not make a drawing area.');
  paint(context, image, plan);
  return canvas;
}

/** The box of a plan from an image that is drawn when it is wanted, and only what is inside the polygon. */
async function clipped(drawer: Drawer, plan: Plan): Promise<HTMLCanvasElement> {
  const { x, y, width, height, wide, high, corners } = plan, box = await drawer.draw({ x, y, width, height, level: Math.max(wide / width, high / height) });
  if (!corners) return box;
  try { return drawn(box, { ...plan, x: 0, y: 0, width: box.width, height: box.height }); } finally { letGo(box); }
}
/** The pixels of a canvas as a small file. The canvas is given back. */
const blobOf = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((done, failed) => canvas.toBlob((blob) => { letGo(canvas); if (blob) done(blob); else failed(new Error('This crop could not be made.')); }, 'image/webp', quality));
export async function bitmapOf(canvas: HTMLCanvasElement): Promise<ImageBitmap> { try { return await createImageBitmap(canvas); } finally { letGo(canvas); } }
/** A region of a page, large and with its sides open: for its note, where a person reads it. */
export async function cropOf(drawer: Drawer, geometry: Geometry, side: number): Promise<Blob> {
  const { width, height } = drawer.size, plan = planOf(geometry, width, height, NEAR), more = Math.min(NEAR * Math.max(plan.width, plan.height), side) / Math.max(plan.wide, plan.high), wide = Math.max(1, Math.round(plan.wide * more)), high = Math.max(1, Math.round(plan.high * more));
  return blobOf(await clipped(drawer, { ...plan, wide, high, ...(plan.corners ? { corners: plan.corners.map(([a, b]) => [a * wide / plan.wide, b * high / plan.high]) } : {}) }), 0.92);
}

const loaded = (page: HTMLImageElement, url: string) => new Promise<void>((done, failed) => { page.onload = () => done(); page.onerror = () => failed(new Error('This image could not be opened.')); page.src = url; });
/** An SVG that gives no width and height of its own, or a part of 100%, is drawn on a canvas at another size than the browser says, or not at all. This one has the size that the browser says. Undefined when it had one. */
async function sized(image: Blob, { naturalWidth: width, naturalHeight: height }: HTMLImageElement): Promise<Blob | undefined> {
  const page = new DOMParser().parseFromString(await image.text(), 'image/svg+xml'), root = page.documentElement, isOwn = (name: string) => /^\s*[\d.]/.test(root.getAttribute(name) ?? '') && !root.getAttribute(name)!.includes('%');
  if (root.localName !== 'svg' || (isOwn('width') && isOwn('height'))) return undefined;
  root.setAttribute('width', String(width)); root.setAttribute('height', String(height));
  return new Blob([new XMLSerializer().serializeToString(page)], { type: 'image/svg+xml' });
}

/** Cuts in a thread of its own. An SVG, and what the thread cannot open, is cut on the page as long as it is not too large for that. */
export class DeviceCutter implements PartCutter {
  private thread?: Thread; private size?: { width: number; height: number }; private image?: HTMLImageElement; private drawer?: Drawer; private isEnded = false;

  async open(image: Blob | Drawer, name: string): Promise<number> {
    // The file can still be read when the wall is closed. A thread that starts then is ended by nobody.
    if (this.isEnded) throw new Error('closed');
    this.rest();
    if ('draw' in image) { this.drawer = image; this.size = image.size; return 0; }
    if (!/\.svg$/i.test(name)) {
      try { this.thread ??= threadOf(WORK); this.size = await this.thread.ask<{ width: number; height: number }>({ open: image }); return this.size.width * this.size.height; }
      catch { this.thread?.end(); this.thread = undefined; }
    }
    // A thread that was ended refuses too. Nobody waits for the image then, and the page would open all of it.
    if (this.isEnded) throw new Error('closed');
    // The browser reads an SVG only with its type.
    const isSvg = /\.svg$/i.test(name), file = isSvg ? new Blob([image], { type: 'image/svg+xml' }) : image, urls = [URL.createObjectURL(file)], page = createEl('img');
    try {
      // The size is known before the pixels are made. An image that is too large is left at that.
      await loaded(page, urls[0]);
      const { naturalWidth: width, naturalHeight: height } = page;
      if (!width || !height || width * height > HEAVY) throw new Error('This image could not be opened.');
      const own = isSvg && await sized(file, page);
      if (own) { urls.push(URL.createObjectURL(own)); await loaded(page, urls[1]); }
      await page.decode();
      // The page may have closed the list while the file was read again.
      if (this.isEnded) throw new Error('closed');
      this.image = page; this.size = { width, height };
      return width * height;
    } finally { for (const url of urls) URL.revokeObjectURL(url); }
  }
  async cut(geometry: Geometry): Promise<Blob> {
    const { size, image, drawer, thread } = this;
    if (!size) throw new Error('No image is open.');
    const plan = planOf(geometry, size.width, size.height, drawer ? NEAR : 1);
    if (drawer) return blobOf(await clipped(drawer, plan), 0.8);
    return image ? blobOf(drawn(image, plan), 0.8) : thread!.ask<Blob>({ plan });
  }
  async part(cut: Cut): Promise<ImageBitmap> {
    const { x, y, width, height, level } = cut, { image, drawer, thread } = this;
    if (drawer) return bitmapOf(await drawer.draw(cut));
    const plan: Plan = { x, y, width, height, wide: Math.max(1, Math.round(width * level)), high: Math.max(1, Math.round(height * level)) };
    if (!this.size) throw new Error('No image is open.');
    return image ? createImageBitmap(drawn(image, plan)) : thread!.ask<ImageBitmap>({ plan, isPart: true });
  }
  rest() { if (this.size && !this.image) void this.thread?.ask({}).catch(() => undefined); this.size = this.image = this.drawer = undefined; }
  end() { this.isEnded = true; this.rest(); this.thread?.end(); this.thread = undefined; }
}
