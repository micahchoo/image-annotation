import type { Geometry } from './types';
import { cropBox } from './geometry';
import { HEAVY } from './scan-parts';
import { threadOf, type Thread } from './thread';

/** The longest side of a small crop, in pixels. Twice what a card shows, for a screen with fine pixels. */
const SIDE = 360;

/** Cuts crops of regions out of one image after the other. It holds one image, because an open one takes four bytes for each pixel. */
export interface Cutter {
  /** Opens an image in place of the one that is open. Gives the number of its pixels. */
  open(image: Blob, name: string): Promise<number>;
  /** The part of the open image inside a shape, small. */
  cut(geometry: Geometry): Promise<Blob>;
  /** Lets go of the open image. */
  rest(): void;
  end(): void;
}

/** What to draw where: the box of a shape in pixels of the image, how large it gets, and the corners of a polygon in it. */
interface Plan { x: number; y: number; width: number; height: number; wide: number; high: number; corners?: number[][] }
function planOf(geometry: Geometry, width: number, height: number): Plan {
  const box = cropBox(geometry, width, height), w = Math.max(1, box.width), h = Math.max(1, box.height), scale = Math.min(1, SIDE / Math.max(w, h)), wide = Math.max(1, Math.round(w * scale)), high = Math.max(1, Math.round(h * scale));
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
const WORK = `let whole;const paint=${paint.toString()},act=async({open,plan})=>{if(!plan){whole&&whole.close();whole=undefined;if(open)whole=await createImageBitmap(open);return [whole&&{width:whole.width,height:whole.height}]}const canvas=new OffscreenCanvas(plan.wide,plan.high),context=canvas.getContext('2d');if(!context)throw new Error('no drawing area');paint(context,whole,plan);return [await canvas.convertToBlob({type:'image/webp',quality:.8})]}`;

/** Cuts in a thread of its own. An SVG, and what the thread cannot open, is cut on the page as long as it is not too large for that. */
export class DeviceCutter implements Cutter {
  private thread?: Thread; private size?: { width: number; height: number }; private image?: HTMLImageElement; private isEnded = false;

  async open(image: Blob, name: string): Promise<number> {
    // The file can still be read when the wall is closed. A thread that starts then is ended by nobody.
    if (this.isEnded) throw new Error('closed');
    this.rest();
    if (!/\.svg$/i.test(name)) {
      try { this.thread ??= threadOf(WORK); this.size = await this.thread.ask<{ width: number; height: number }>({ open: image }); return this.size.width * this.size.height; }
      catch { this.thread?.end(); this.thread = undefined; }
    }
    // A thread that was ended refuses too. Nobody waits for the image then, and the page would open all of it.
    if (this.isEnded) throw new Error('closed');
    // The browser reads an SVG only with its type.
    const url = URL.createObjectURL(/\.svg$/i.test(name) ? new Blob([image], { type: 'image/svg+xml' }) : image), page = createEl('img');
    try {
      // The size is known before the pixels are made. An image that is too large is left at that.
      await new Promise<void>((done, failed) => { page.onload = () => done(); page.onerror = () => failed(new Error('This image could not be opened.')); page.src = url; });
      const { naturalWidth: width, naturalHeight: height } = page;
      if (!width || !height || width * height > HEAVY) throw new Error('This image could not be opened.');
      await page.decode();
      this.image = page; this.size = { width, height };
      return width * height;
    } finally { URL.revokeObjectURL(url); }
  }
  async cut(geometry: Geometry): Promise<Blob> {
    const { size, image, thread } = this;
    if (!size) throw new Error('No image is open.');
    const plan = planOf(geometry, size.width, size.height);
    if (!image) return thread!.ask<Blob>({ plan });
    const canvas = createEl('canvas'); canvas.width = plan.wide; canvas.height = plan.high;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This device could not make a drawing area.');
    paint(context, image, plan);
    return new Promise((done, failed) => canvas.toBlob((blob) => { if (blob) done(blob); else failed(new Error('This crop could not be made.')); }, 'image/webp', 0.8));
  }
  rest() { if (this.size && !this.image) void this.thread?.ask({}).catch(() => undefined); this.size = this.image = undefined; }
  end() { this.isEnded = true; this.rest(); this.thread?.end(); this.thread = undefined; }
}
