import type { Size } from './pixels';
import { isDrawn } from './page-paths';
import type { ImageFiles, NoCrop } from './region-crops';
import type { PartCutter } from './region-cutter';
import { cutFor, type Amount, type Cut } from './scan-parts';
import type { Box } from './sight';

/** Pixels of the small copy of a whole image, which is seen until the sharp part is there. 4 MB. */
const COARSE = 1e6;
/** A sharp part is a view and a quarter of it on each side. All of them together are a few screens, whatever the images. */
const AMOUNT: Amount = { least: 0, most: 12e6, times: 2.25, room: 0.1, top: 1 };
/** An SVG and a page of a PDF have no pixels of their own, so they can be drawn sharper. */
const DRAWN: Amount = { ...AMOUNT, top: 16 };
/** Milliseconds without work after which the open image is let go. An open image takes four bytes for each pixel. */
const IDLE = 3000;

/** What a place shows of an image: the part in view as fractions, and pixels of the device for one of the image. */
export interface Wish { key: string; path: string; size: Size; view: Box; scale: number }
/** A piece of an image, and where it is in it, in pixels. */
export interface Piece { bitmap: ImageBitmap; cut: Cut }
export interface Pieces { coarse?: Piece; sharp?: Piece }
interface Held extends Pieces { /** The path, the state and the size of the picture that they are from. */ from: string }

const isSeen = ({ x, y, width, height }: Box) => x < 1 && y < 1 && x + width > 0 && y + height > 0;

/**
 * The pixels for the images beside each other. One image is open at a time, in a thread of its own, and what is kept of
 * each is a small copy and the part in view. A place that nobody wants any more gives its memory back at once.
 */
export class CompareParts {
  private readonly held = new Map<string, Held>(); private readonly closed = new Map<string, NoCrop>();
  private wishes: readonly Wish[] = []; private open?: { file: string; path: string };
  private isWorking = false; private isEnded = false; private timer?: number;

  /** `ready` is told each time that something can be drawn. */
  constructor(private readonly files: ImageFiles, private readonly cutter: PartCutter, private readonly ready: () => void) {}

  /** What there is for a place. While a changed file is opened, that is the old picture. */
  at(key: string): Pieces | undefined { return this.held.get(key); }
  /** Why an image gives nothing. */
  why(path: string): NoCrop | undefined { const file = this.fileOf(path); return file === undefined ? undefined : this.closed.get(file); }
  /** What the places show now, the most important first. */
  want(wishes: readonly Wish[]) {
    if (this.isEnded) return;
    this.wishes = wishes; const keys = new Set(wishes.map(({ key }) => key));
    for (const [key, held] of this.held) if (!keys.has(key)) { shut(held); this.held.delete(key); }
    void this.work();
  }

  private from({ path, size }: Wish) { return `${this.fileOf(path)} ${size.width} ${size.height}`; }
  private fileOf(path: string) { const stamp = this.files.stamp(path); return stamp === undefined ? undefined : `${path} ${stamp}`; }
  /** The next piece that a place needs. Undefined when it has all. */
  private missing(wish: Wish): { kind: 'coarse' | 'sharp'; cut: Cut } | undefined {
    const { key, path, size, view, scale } = wish, held = this.held.get(key), file = this.fileOf(path), isSharp = isDrawn(path);
    if (file === undefined || this.closed.has(file)) return undefined;
    const now = held?.from === this.from(wish) ? held : undefined, amount = isSharp ? DRAWN : AMOUNT, level = Math.min(amount.top, Math.sqrt(COARSE / (size.width * size.height)));
    if (!now?.coarse) return { kind: 'coarse', cut: { x: 0, y: 0, width: size.width, height: size.height, level } };
    const cut = isSeen(view) ? cutFor(view, size, scale, now.coarse.cut.level, now.sharp?.cut, amount) : undefined;
    return cut && { kind: 'sharp', cut };
  }
  private next(): Wish | undefined {
    const waits = this.wishes.filter((wish) => this.missing(wish)), { open } = this, path = open && this.fileOf(open.path) === open.file ? open.path : undefined;
    // First what the open image can give: to open it again takes longer than to cut it.
    return waits.find((wish) => wish.path === path) ?? waits[0];
  }
  private async work() {
    if (this.isWorking) return;
    this.isWorking = true; window.clearTimeout(this.timer);
    try { for (let wish = this.next(); wish && !this.isEnded; wish = this.next()) await this.make(wish); } finally { this.isWorking = false; }
    if (!this.isEnded) this.timer = window.setTimeout(() => { this.cutter.rest(); this.open = undefined; }, IDLE);
  }
  private async make(wish: Wish) {
    const { key, path } = wish, file = this.fileOf(path);
    if (file === undefined) return;
    try {
      if (this.open?.file !== file) {
        this.open = undefined;
        if (await this.files.points(path) > this.files.most) { this.closed.set(file, 'large'); return; }
        await this.cutter.open(await this.files.read(path), path); this.open = { file, path };
      }
      // While the file was opened, the hand can have gone on.
      const now = this.wishes.find((one) => one.key === key && one.path === path), need = now && this.missing(now);
      if (!need) return;
      const bitmap = await this.cutter.part(need.cut), held = this.held.get(key);
      if (this.isEnded || !this.wishes.some((one) => one.key === key && one.path === path)) { bitmap.close(); return; }
      // A new picture takes the place of the old one as a whole.
      const from = this.from(now), isSame = held?.from === from, kept: Held = isSame ? held : { from };
      if (held && !isSame) shut(held);
      kept[need.kind]?.bitmap.close(); kept[need.kind] = { bitmap, cut: need.cut }; this.held.set(key, kept);
    } catch { this.open = undefined; this.closed.set(file, 'damaged'); } finally { if (!this.isEnded) this.ready(); }
  }
  end() { this.isEnded = true; window.clearTimeout(this.timer); this.wishes = []; for (const held of this.held.values()) shut(held); this.held.clear(); this.cutter.end(); }
}
function shut(held: Pieces) { held.coarse?.bitmap.close(); held.sharp?.bitmap.close(); held.coarse = held.sharp = undefined; }
