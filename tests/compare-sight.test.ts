import { beforeEach, describe, expect, it, vi } from 'vitest';
import { basesOf, gridFor, HOME, lookOf, moved, usualRatio, viewOf, zoomed, type Hand, type Turn, type Under } from '../src/compare-sight';

/** A small region on a large image, and a large one on a small image. */
const small: Under = { size: { width: 4000, height: 3000 }, box: { x: 1000, y: 1000, width: 100, height: 100 } }, large: Under = { size: { width: 1000, height: 1000 }, box: { x: 300, y: 300, width: 400, height: 200 } };
const place = { width: 400, height: 300 }, home = (): Turn[] => [{ ...HOME }, { ...HOME }];
const hand = (more: Partial<Hand> = {}): Hand => { const all = more.all ?? [small, large]; return { all, bases: basesOf(all, place, 'size'), place, at: 0, alone: false, ...more }; };
/** Where a pixel of an image is in its place, from the middle. */
const seenAt = ({ all, bases }: Hand, turns: Turn[], at: number, x: number, y: number) => { const look = lookOf(all[at]!, bases[at]!, turns[at]); return [(x - look.x) * look.scale, (y - look.y) * look.scale].map((value) => Math.round(value * 100) / 100); };
beforeEach(() => { vi.stubGlobal('window', { devicePixelRatio: 1 }); });

describe('how large the regions are', () => {
  it('each fills its place', () => { const [a, b] = basesOf([small, large], place, 'size'); expect(a! * 100).toBeCloseTo(270); expect(b! * 400).toBeCloseTo(360); });
  it('or one pixel of each image is equally large, and the largest region still fits', () => { const [a, b] = basesOf([small, undefined, large], place, 'scale').filter((base) => base !== undefined); expect(a).toBe(b); expect(b! * 400).toBeCloseTo(360); });
  it('begins with the region in the middle', () => { expect(lookOf(large, 0.5, HOME)).toEqual({ x: 500, y: 400, scale: 0.5 }); expect(viewOf(large, { x: 500, y: 400, scale: 1 }, place)).toEqual({ x: 0.3, y: 0.25, width: 0.4, height: 0.3 }); });
});

describe('moving', () => {
  it('moves what is seen by the same pixels of the screen on all images', () => { const h = hand(), turns = moved(home(), { x: 30, y: -10 }, h); expect(seenAt(h, turns, 0, 1050, 1050)).toEqual([-30, 10]); expect(seenAt(h, turns, 1, 500, 400)).toEqual([-30, 10]); });
  it('moves one image when it is alone', () => { const h = hand({ alone: true, at: 1 }), turns = moved(home(), { x: 30, y: 0 }, h); expect(turns[0]).toEqual(HOME); expect(seenAt(h, turns, 1, 500, 400)).toEqual([-30, 0]); });
  it('ends at the edge of the image under the hand, and all are in step when the hand comes back', () => {
    const h = hand({ at: 1 }); let turns = moved(home(), { x: 1e6, y: 0 }, h); expect(lookOf(large, h.bases[1]!, turns[1]).x).toBeCloseTo(1000);
    const step = 500 * h.bases[1]!; turns = moved(turns, { x: -step, y: 0 }, h); expect(turns[0].x).toBeCloseTo(0); expect(turns[1].x).toBeCloseTo(0);
  });
});

describe('zooming', () => {
  it('holds the point under the hand, in every place', () => {
    const h = hand(), point = { x: 80, y: -40 }, before = h.all.map((under, at) => { const look = lookOf(under!, h.bases[at]!, HOME); return { x: look.x + point.x / look.scale, y: look.y + point.y / look.scale }; });
    const turns = zoomed(home(), 1.5, point, h); before.forEach(({ x, y }, at) => { expect(seenAt(h, turns, at, x, y)).toEqual([80, -40]); }); for (const { zoom } of turns) expect(zoom).toBeCloseTo(1.5);
  });
  it('ends where a pixel is 16 of the screen, and where the whole image is in view', () => {
    const h = hand(); let turns = zoomed(home(), 1e6, { x: 0, y: 0 }, h); expect(lookOf(small, h.bases[0]!, turns[0]).scale).toBeCloseTo(16);
    turns = zoomed(home(), 1e-6, { x: 0, y: 0 }, h); expect(lookOf(small, h.bases[0]!, turns[0]).scale).toBeCloseTo(0.1); expect(turns[0].zoom).toBeCloseTo(turns[1].zoom);
  });
  it('keeps what was moved alone when all move again', () => { const h = hand(), alone = moved(home(), { x: 20, y: 0 }, { ...h, at: 1, alone: true }), after = moved(alone, { x: 5, y: 5 }, h); expect(seenAt(h, after, 1, 500, 400)).toEqual([-25, -5]); expect(seenAt(h, after, 0, 1050, 1050)).toEqual([-5, -5]); });
});

describe('the places', () => {
  const room = { words: 100, gap: 10, least: { width: 200, height: 140 } }, desk = { width: 1200, height: 800 }, phone = { width: 380, height: 640 }, least = { words: 80, gap: 8, least: { width: 150, height: 110 } };
  it('put two square regions side by side on a computer, and one over the other on a phone', () => { expect(gridFor(2, 1, desk, room).columns).toBe(2); expect(gridFor(2, 1.4, phone, least).columns).toBe(1); });
  it('put wide regions one over the other', () => { expect(gridFor(2, 6, desk, room).columns).toBe(1); });
  it('put six in three columns, and in two on a phone', () => { expect(gridFor(6, 1, desk, room).columns).toBe(3); expect(gridFor(6, 1, phone, least)).toEqual({ columns: 2, place: { width: 186, height: 128 } }); });
  it('get their least height when there are too many, and the tab scrolls', () => { expect(gridFor(12, 1, phone, least)).toEqual({ columns: 2, place: { width: 186, height: 110 } }); });
  it('are there in a tab that is narrower than one of them', () => { expect(gridFor(3, 1, { width: 90, height: 500 }, room)).toMatchObject({ columns: 1, place: { width: 90 } }); });
  it('go by the middle one of the shapes', () => { const wide: Under = { size: small.size, box: { x: 0, y: 0, width: 3000, height: 10 } }; expect(usualRatio([small, wide, small, undefined])).toBe(1); expect(usualRatio([undefined])).toBe(1); });
});
