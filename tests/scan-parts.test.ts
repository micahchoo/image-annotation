// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cutFor, HEAVY, ScanParts, type Cut, type Opener } from '../src/scan-parts';
import type { Box } from '../src/sight';

const SIZE = { width: 20000, height: 14000 }, COARSE = 4096 / 20000;
const view = (x: number, y: number, width = 0.03, height = 0.05): Box => ({ x, y, width, height });
const holds = (cut: Cut, seen: Box) => cut.x <= seen.x * SIZE.width + 1 && cut.y <= seen.y * SIZE.height + 1 && cut.x + cut.width >= (seen.x + seen.width) * SIZE.width - 1 && cut.y + cut.height >= (seen.y + seen.height) * SIZE.height - 1;

describe('which part to open', () => {
  it('needs none while the coarse copy is as good as the screen', () => { expect(cutFor(view(0.2, 0.2), SIZE, COARSE, COARSE)).toBeUndefined(); expect(cutFor(view(0.2, 0.2), SIZE, 0, COARSE)).toBeUndefined(); });
  it('has every pixel that the screen can show, all of the view, and is inside the image, for 5,000 random views', () => {
    let seed = 3; const random = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
    for (let i = 0; i < 5000; i++) {
      const scale = COARSE * 1.01 + random() * 16, width = Math.min(1, 1400 / scale / SIZE.width), height = Math.min(1, 900 / scale / SIZE.height), seen = view(random() * (1 - width), random() * (1 - height), width, height), cut = cutFor(seen, SIZE, scale, COARSE)!;
      expect(cut.level).toBeGreaterThanOrEqual(Math.min(1, scale) - 1e-9); expect(holds(cut, seen)).toBe(true);
      expect(cut.x >= 0 && cut.y >= 0 && cut.x + cut.width <= SIZE.width && cut.y + cut.height <= SIZE.height).toBe(true);
      expect(cut.width * cut.height * cut.level ** 2).toBeLessThanOrEqual(64.1e6); expect(cutFor(seen, SIZE, scale, COARSE, cut)).toBeUndefined();
    }
  });
  it('keeps the part for a small scroll, and asks before its edge is seen', () => {
    const cut = cutFor(view(0.4, 0.4), SIZE, 1, COARSE)!; expect(cutFor(view(0.41, 0.4), SIZE, 1, COARSE, cut)).toBeUndefined();
    let x = 0.4; while (!cutFor(view(x, 0.4), SIZE, 1, COARSE, cut)) x += 0.001; expect(holds(cut, view(x, 0.4))).toBe(true);
  });
  it('reaches along a panorama', () => { const cut = cutFor({ x: 0.5, y: 0, width: 0.02, height: 1 }, { width: 200000, height: 500 }, 1, 0.02)!; expect(cut.height).toBe(500); expect(cut.width).toBeGreaterThan(30000); });
  it('leaves images that the browser shows well to it', () => { expect(HEAVY).toBeGreaterThan(50e6); });
});

describe('the copies', () => {
  let stage: HTMLElement, image: HTMLImageElement, asked: Array<{ cut: Cut; done: () => void; failed: () => void }>, now: { part: Box; scale: number } | undefined, isBroken = false;
  const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };
  const closed = vi.fn(), opener: Opener = { open: (cut) => new Promise((done, no) => { asked.push({ cut, done: () => done({ width: 10, height: 10, close() {} } as ImageBitmap), failed: () => no(new Error('no memory')) }); }), close: closed };
  const make = (from: Promise<Opener> = Promise.resolve(opener)) => { const ready = vi.fn(), failed = vi.fn(); return { ready, failed, parts: new ScanParts({ stage, image, size: SIZE, opener: from, view: () => now, ready, failed }) }; };
  beforeEach(() => {
    vi.useFakeTimers(); asked = []; now = { part: view(0.4, 0.4), scale: 1 }; isBroken = false; closed.mockClear();
    Object.assign(globalThis, { createEl: (tag: string) => document.createElement(tag) });
    HTMLCanvasElement.prototype.getContext = (() => (isBroken ? null : { transferFromImageBitmap() {} })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    stage = document.createElement('div'); image = document.createElement('img'); stage.append(image);
  });
  afterEach(() => { vi.useRealTimers(); });
  const sharp = () => stage.querySelector<HTMLCanvasElement>('.is-sharp')!;

  it('shows the whole image first, and then the part in view', async () => {
    const { ready } = make(); await wait(0); expect(asked[0].cut).toMatchObject({ x: 0, y: 0, width: 20000, height: 14000 }); expect(ready).not.toHaveBeenCalled();
    asked[0].done(); await wait(100); expect(ready).toHaveBeenCalledWith(expect.any(HTMLCanvasElement)); expect(sharp().hidden).toBe(true); expect(asked).toHaveLength(2);
    asked[1].done(); await wait(0); expect(sharp().hidden).toBe(false); expect(parseFloat(sharp().style.left)).toBeLessThan(40); await wait(500); expect(asked).toHaveLength(2);
  });
  it('asks for one part at a time, and then for the place where the owner is by then', async () => {
    const { parts } = make(); await wait(0); asked[0].done(); await wait(100);
    for (let i = 0; i < 20; i++) { now = { part: view(0.02 * i, 0.1), scale: 1 }; parts.follow(); await wait(100); }
    expect(asked).toHaveLength(2); asked[1].done(); await wait(100); expect(asked).toHaveLength(3); expect(holds(asked[2].cut, now!.part)).toBe(true);
  });
  it('gives the image back to the browser when the file cannot be opened', async () => { const { ready } = make(Promise.reject(new Error('gone'))); await wait(0); expect(ready).toHaveBeenCalledWith(undefined, expect.any(Error)); expect(stage.children).toHaveLength(1); expect(image.className).not.toContain('is-behind'); });
  it('gives the image back when there is no drawing area', async () => { isBroken = true; const { ready } = make(); await wait(0); asked[0].done(); await wait(0); expect(ready).toHaveBeenCalledWith(undefined, expect.any(Error)); expect(stage.children).toHaveLength(1); });
  it('keeps the coarse copy when a part fails, says so once, and tries again after a rest', async () => {
    const { failed, ready } = make(); await wait(0); asked[0].done(); await wait(100); asked[1].failed(); await wait(1000); expect(asked).toHaveLength(2); expect(failed).toHaveBeenCalledTimes(1);
    await wait(2500); expect(asked).toHaveLength(3); asked[2].failed(); await wait(4000); expect(failed).toHaveBeenCalledTimes(1); expect(ready).toHaveBeenCalledTimes(1); expect(stage.querySelector('.is-whole')).toBeTruthy();
  });
  it('gives the memory back at the end, also in the middle of its work', async () => { const { parts, ready } = make(); await wait(0); parts.end(); asked[0].done(); await wait(500); expect(ready).not.toHaveBeenCalled(); expect(stage.children).toHaveLength(1); expect(closed).toHaveBeenCalled(); expect(asked).toHaveLength(1); });
});
