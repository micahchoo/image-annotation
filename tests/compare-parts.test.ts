import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CompareParts, type Wish } from '../src/compare-parts';
import type { PartCutter } from '../src/region-cutter';
import type { Cut } from '../src/scan-parts';

const bitmaps: Array<{ close: ReturnType<typeof vi.fn> }> = [], alive = () => bitmaps.filter(({ close }) => !close.mock.calls.length).length;
let stamps: Record<string, string>, opened: string[], cuts: Cut[], most: number, parts: CompareParts, rests: number, isEnded: boolean, hold: Promise<void> | undefined;
const cutter = { open: async (_: Blob, path: string) => { if (path === 'bad.jpg') throw new Error('no'); await hold; opened.push(path); return 1; }, part: async (cut: Cut) => { cuts.push(cut); const bitmap = { close: vi.fn() }; bitmaps.push(bitmap); return bitmap as unknown as ImageBitmap; }, cut: async () => new Blob(), rest: () => { rests++; }, end: () => { isEnded = true; } } satisfies PartCutter;
const size = { width: 20000, height: 14000 };
/** A tenth of the image in view, 1:1 on a place of 400 × 300. */
const wish = (key: string, path = 'a.jpg', x = 0.5, scale = 1): Wish => ({ key, path, size, view: { x, y: 0.5, width: 400 / scale / size.width, height: 300 / scale / size.height }, scale });
const settle = () => vi.advanceTimersByTimeAsync(10);
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('window', { setTimeout, clearTimeout }); bitmaps.length = 0; stamps = { 'a.jpg': '1', 'b.jpg': '1', 'bad.jpg': '1', 'c.svg': '1' }; opened = []; cuts = []; most = Infinity; rests = 0; isEnded = false; hold = undefined;
  parts = new CompareParts({ stamp: (path) => stamps[path], bytes: () => 1, read: async () => new Blob(), points: async () => 280e6, get most() { return most; } }, cutter, () => undefined);
});
afterEach(() => { parts.end(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('gives a small copy of the whole and the part in view, and opens an image once for all its places', async () => {
  parts.want([wish('1'), wish('2', 'b.jpg'), wish('3', 'a.jpg', 0.1)]); await settle();
  expect(opened).toEqual(['a.jpg', 'b.jpg']); const { coarse, sharp } = parts.at('1')!; expect(coarse!.cut.width * coarse!.cut.level * coarse!.cut.height * coarse!.cut.level).toBeCloseTo(1e6, -2);
  expect(sharp!.cut).toMatchObject({ level: 1, width: 600, height: 450 }); expect(alive()).toBe(6);
});
it('keeps one part for each place, however long a person moves', async () => { for (let x = 0; x < 0.9; x += 0.05) { parts.want([wish('1', 'a.jpg', x), wish('2', 'b.jpg', x)]); await settle(); } expect(cuts.length).toBeGreaterThan(20); expect(alive()).toBe(4); });
it('asks for no new part for a small step', async () => { parts.want([wish('1')]); await settle(); const { length } = cuts; parts.want([wish('1', 'a.jpg', 0.501)]); await settle(); expect(cuts).toHaveLength(length); });
it('gives the memory back when nobody sees the places, and at the end', async () => { parts.want([wish('1'), wish('2')]); await settle(); parts.want([wish('2')]); expect(alive()).toBe(2); parts.want([]); expect(alive()).toBe(0); parts.want([wish('1')]); await settle(); parts.end(); expect(alive()).toBe(0); expect(isEnded).toBe(true); });
it('drops a part that comes when its place is gone', async () => { let go = () => {}; hold = new Promise((done) => { go = done; }); parts.want([wish('1')]); await settle(); parts.want([]); go(); await settle(); expect(alive()).toBe(0); expect(parts.at('1')).toBeUndefined(); });
it('shows the old picture until the new one is cut', async () => { parts.want([wish('1')]); await settle(); const old = parts.at('1')!.coarse; stamps['a.jpg'] = '2'; parts.want([wish('1')]); expect(parts.at('1')!.coarse).toBe(old); await settle(); expect(parts.at('1')!.coarse).not.toBe(old); expect(alive()).toBe(2); });
it('says why there is no image, tries a file that was written again, and goes on with the others', async () => { parts.want([wish('1', 'bad.jpg'), wish('2')]); await settle(); expect(parts.why('bad.jpg')).toBe('damaged'); expect(parts.at('2')?.sharp).toBeDefined(); stamps['bad.jpg'] = '2'; expect(parts.why('bad.jpg')).toBeUndefined(); });
it('opens no image that is too large for the device', async () => { most = 50e6; parts.want([wish('1')]); await settle(); expect(opened).toEqual([]); expect(parts.why('a.jpg')).toBe('large'); });
it('draws an SVG sharper than its own size, and lets the open image go after a rest', async () => { parts.want([{ key: '1', path: 'c.svg', size: { width: 400, height: 300 }, view: { x: 0.4, y: 0.4, width: 0.1, height: 0.1 }, scale: 10 }]); await settle(); expect(parts.at('1')!.sharp!.cut.level).toBe(16); await vi.advanceTimersByTimeAsync(4000); expect(rests).toBe(1); });
