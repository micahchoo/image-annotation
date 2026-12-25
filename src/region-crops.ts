import type { Geometry } from './types';
import type { Cutter, Drawer } from './region-cutter';
import { formatShape } from './region-note';

/** Pixels of an image that takes long to open. Then its other regions are cut too, so that it is not opened again for them. */
const SLOW = 30e6, WITH_IT = 40;
/** Bytes of a file that likely holds such an image. */
const LARGE = 4e6;
/** The crops that are kept, in bytes. About 6,000 regions. */
const KEPT = 32e6;
/** Milliseconds without work after which the open image is let go. */
const IDLE = 3000;

/** Why there is no crop: the image cannot be opened, or it is too large for this device. */
export type NoCrop = 'damaged' | 'large';
export interface Wanted { path: string; geometry: Geometry }
export interface ImageFiles {
  /** Changes when the file does. Undefined when it is not in the vault. */
  stamp(path: string): string | undefined;
  /** The size of the file. */
  bytes(path: string): number;
  /** Its file, or for a page of a PDF what draws it. */
  read(path: string): Promise<Blob | Drawer>;
  /** The pixels that an image has in the memory when it is open. Reads only its size. */
  points(path: string): Promise<number>;
  /** The most pixels that this device opens here. `Infinity` when there is no such limit. */
  most: number;
}

/**
 * Small crops of regions, made when they are wanted. Only what is on the screen is asked for, the images are opened one
 * by one, and all regions of an image are cut while it is open. A crop that was made is kept, and an image is not.
 */
export class RegionCrops {
  private made = new Map<string, Blob>(); private bytes = 0;
  /** Images that gave nothing, by path and stamp: a file that is written again is tried again. */
  private closed = new Map<string, NoCrop>();
  private wanted: Wanted[] = []; private open?: { file: string; path: string; isSlow: boolean };
  private isWorking = false; private isEnded = false; private timer?: number;

  /** `rest` gives the other regions of an image; `ready` is told each time that something can be drawn. */
  constructor(private readonly files: ImageFiles, private readonly cutter: Cutter, private readonly rest: (path: string) => Wanted[], private readonly ready: () => void) {}

  private fileOf(path: string) { const stamp = this.files.stamp(path); return stamp === undefined ? undefined : `${path} ${stamp}`; }
  /** The same for the same crop: another file, or another shape, gives another key. */
  keyOf({ path, geometry }: Wanted): string | undefined { const file = this.fileOf(path); return file && `${file} ${formatShape(geometry)}`; }
  /** The crop, or why there is none. Undefined while it is not made. */
  at(wanted: Wanted): Blob | NoCrop | undefined {
    const key = this.keyOf(wanted), file = this.fileOf(wanted.path); if (!key || !file) return undefined;
    const held = this.made.get(key);
    // What was seen last goes last.
    if (held) { this.made.delete(key); this.made.set(key, held); }
    return held ?? this.closed.get(file);
  }
  /** What is on the screen now, the first first. What was asked for before and is not seen any more is not made. */
  want(wanted: Wanted[]) { this.wanted = wanted; void this.work(); }

  private next(): Wanted | undefined {
    const waits = this.wanted.filter((one) => this.keyOf(one) && !this.at(one)), path = this.open && this.open.file === this.fileOf(this.open.path) ? this.open.path : undefined;
    // First all that the open image can give, and a large file last: the others need not wait for it.
    return waits.find((one) => one.path === path) ?? waits.find((one) => this.files.bytes(one.path) < LARGE) ?? waits[0];
  }
  private async work() {
    if (this.isWorking || this.isEnded) return;
    this.isWorking = true; window.clearTimeout(this.timer);
    try {
      for (let next = this.next(); next && !this.isEnded; next = this.next()) {
        await this.make(next);
        if (this.open?.isSlow && !this.wanted.some((one) => one.path === this.open?.path && !this.at(one))) await this.makeRest(this.open.path);
      }
    } finally { this.isWorking = false; }
    if (!this.isEnded) this.timer = window.setTimeout(() => { this.cutter.rest(); this.open = undefined; }, IDLE);
  }
  private async make(wanted: Wanted) {
    const file = this.fileOf(wanted.path), key = this.keyOf(wanted);
    if (!file || !key) return;
    try {
      if (this.open?.file !== file) {
        this.open = undefined;
        if (this.files.most !== Infinity && await this.files.points(wanted.path) > this.files.most) { this.closed.set(file, 'large'); return; }
        const points = await this.cutter.open(await this.files.read(wanted.path), wanted.path);
        this.open = { file, path: wanted.path, isSlow: points > SLOW };
      }
      const crop = await this.cutter.cut(wanted.geometry);
      if (!this.isEnded) this.keep(key, crop);
    } catch { this.open = undefined; this.closed.set(file, 'damaged'); } finally { if (!this.isEnded) this.ready(); }
  }
  /** Some more regions of an image that took long to open, until something on the screen waits for another one. */
  private async makeRest(path: string) {
    let count = 0;
    for (const one of this.rest(path)) {
      if (this.isEnded || count >= WITH_IT || this.open?.path !== path || this.next()) return;
      if (this.keyOf(one) && !this.at(one)) { count++; await this.make(one); }
    }
  }
  private keep(key: string, crop: Blob) {
    this.made.set(key, crop); this.bytes += crop.size;
    if (this.bytes <= KEPT) return;
    // What is on the screen stays, or it would be made again at once.
    const seen = new Set(this.wanted.map((one) => this.keyOf(one)));
    for (const [old, { size }] of this.made) { if (this.bytes <= KEPT) break; if (old !== key && !seen.has(old)) { this.made.delete(old); this.bytes -= size; } }
  }
  end() { this.isEnded = true; window.clearTimeout(this.timer); this.wanted = []; this.made.clear(); this.bytes = 0; this.cutter.end(); }
}
