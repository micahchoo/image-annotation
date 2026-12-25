// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { Sight } from '../src/sight';
import { Page } from './page';

const wheel = (x: number, y: number, deltaY: number, deltaMode = 0) => ({ clientX: x, clientY: y, deltaY, deltaMode }) as WheelEvent;
const near = (a: { x: number; y: number }, b: { x: number; y: number }, page: Page, pixels = 1) => { expect(Math.abs(a.x - b.x) * page.image.width).toBeLessThanOrEqual(pixels); expect(Math.abs(a.y - b.y) * page.image.height).toBeLessThanOrEqual(pixels); };
let page: Page, sight: Sight;
beforeEach(() => { page = new Page(400, 600); sight = page.open(); });

describe('how large', () => {
  it('goes on until a pixel of the image is 16 of the screen, and always to four times the whole image', () => {
    for (let i = 0; i < 60; i++) sight.zoomTo(sight.after(1));
    expect(sight.scale).toBeCloseTo(16); expect(sight.after(1)).toBeGreaterThan(sight.largest);
    const small = new Page(400, 400, { width: 1, height: 1 }).open(); small.zoomTo(99); expect(small.zoom).toBe(4);
  });
  it('counts pixels of the screen, and not of the page', () => { page.dpr = 2; expect(sight.scale).toBeCloseTo((400 / 20000) * 2); });
  it('takes the steps of 0.7 up to four times, and the same steps down', () => {
    const up = [1]; for (let i = 0; i < 8; i++) { sight.zoomTo(sight.after(1)); up.push(sight.zoom); }
    expect(up).toEqual([1, 1.5, 2, 2.5, 3, 3.5, 4, 6, 9]);
    const down = [9]; while (sight.zoom > 1) { sight.zoomTo(sight.after(-1)); down.push(sight.zoom); }
    expect(down).toEqual([...up].reverse());
  });
  it('stops where the device cannot show more', () => { const weak = page.open(0.5); weak.zoomTo(1e9); expect(weak.scale).toBeCloseTo(0.5); });
  it('takes no nonsense', () => { for (const zoom of [NaN, -3, 0, Infinity]) { sight.zoomTo(zoom); expect(sight.zoom).toBeGreaterThanOrEqual(1); expect(Number.isFinite(sight.zoom)).toBe(true); } });
});

describe('the place stays', () => {
  it('keeps the point under the pointer through 200 turns of the wheel, in and out', () => {
    sight.zoomTo(3); const at = { x: 260, y: 200 }, point = sight.at(at);
    for (let i = 0; i < 200; i++) { sight.turn(wheel(at.x, at.y, i % 40 < 20 ? -7 : 7)); near(sight.at(at), point, page, 1); }
  });
  it('reads a mouse that counts in lines', () => { sight.zoomTo(2); sight.turn(wheel(300, 300, -3, 1)); expect(sight.zoom).toBeCloseTo(2 * Math.exp(0.2231)); });
  it('keeps the middle for a zoom without a pointer', () => { sight.put({ zoom: 6, x: 0.3, y: 0.7 }); sight.zoomTo(12); near(sight.place, { x: 0.3, y: 0.7 }, page); });
  it('keeps the point between two fingers', () => { sight.zoomTo(4); const point = sight.at({ x: 250, y: 200 }); sight.pinchTo(9, point, { x: 180, y: 260 }); near(sight.at({ x: 180, y: 260 }), point, page); });
  it('keeps the middle when the view gets another size, there and back, without a drift', () => {
    sight.put({ zoom: 30, x: 0.612, y: 0.433 }); const { x, y } = sight.place;
    for (let i = 0; i < 50; i++) { page.wide = i % 2 ? 400 : 731; page.high = i % 3 ? 600 : 377; sight.resized(); page.reports = 0; sight.scrolled(); }
    page.wide = 400; page.high = 600; sight.resized(); near(sight.place, { x, y }, page, 2);
  });
  it('keeps it through a view that is tiny for a moment, though the browser reports each scroll', () => {
    sight.put({ zoom: 30, x: 0.612, y: 0.433 }); sight.scrolled();
    for (const [wide, high] of [[60, 20], [33, 9], [400, 40], [700, 13], [400, 600]]) { page.wide = wide; page.high = high; sight.resized(); sight.scrolled(); }
    near(sight.at({ x: 300, y: 350 }), { x: 0.612, y: 0.433 }, page); page.left += 40; sight.scrolled(); page.wide = 90; sight.resized(); sight.scrolled(); page.wide = 400; sight.resized(); near(sight.at({ x: 300, y: 350 }), { x: 0.612 + 40 / page.image.width, y: 0.433 }, page);
  });
  it('does not take the scroll of a browser after a change of size for the owner', () => {
    sight.put({ zoom: 30, x: 0.6, y: 0.4 }); page.wide = 700; page.left = 5; page.top = 9; sight.scrolled(); sight.resized(); near(sight.place, { x: 0.6, y: 0.4 }, page);
  });
  it('puts the image back in another window, where it begins at the corner', () => {
    sight.put({ zoom: 30, x: 0.6, y: 0.4 }); sight.moved(); page.left = page.top = 0; sight.scrolled(); sight.resized(); near(sight.at({ x: 300, y: 350 }), { x: 0.6, y: 0.4 }, page);
  });
  it('waits in a hidden tab', () => {
    const { wide, high } = page; page.wide = page.high = 0; sight.put({ zoom: 30, x: 0.6, y: 0.4 }); sight.resized(); expect(sight.part).toBeUndefined(); expect(sight.place).toEqual({ zoom: 30, x: 0.6, y: 0.4 });
    page.wide = wide; page.high = high; sight.resized(); near(sight.at({ x: 300, y: 350 }), { x: 0.6, y: 0.4 }, page);
  });
  it('reaches a place that it was given before the styles came, when the view could not scroll', () => {
    const { scrollTo } = page.viewport, { high } = page; page.viewport.scrollTo = (() => {}) as typeof scrollTo; page.high = 5000; sight.put({ zoom: 30, x: 0.6, y: 0.4 });
    page.viewport.scrollTo = scrollTo; page.high = high; sight.scrolled(); sight.resized(); expect(sight.zoom).toBe(30); near(sight.at({ x: 300, y: 350 }), { x: 0.6, y: 0.4 }, page);
  });
  it('shows the zoom that a smaller screen can, when the tab came from a larger one', () => { page.wide = page.high = 0; sight.put({ zoom: 1e6, x: 0.5, y: 0.5 }); page.wide = 400; page.high = 600; sight.resized(); expect(sight.scale).toBeCloseTo(16); });
});

describe('a jump', () => {
  const box = { x: 0.7, y: 0.2, width: 0.01, height: 0.02 };
  it('goes to a region, and the same again goes back to the same place', () => {
    sight.put({ zoom: 7, x: 0.31, y: 0.62 }); const from = sight.place;
    expect(sight.jump('region', box)).toBe('there'); near(sight.place, { x: 0.705, y: 0.21 }, page);
    expect((box.width * page.image.width) / 400 <= 0.81 && (box.height * page.image.height) / 600 <= 0.81).toBe(true);
    expect(sight.jump('region', box)).toBe('back'); expect(sight.zoom).toBe(7); near(sight.place, from, page);
  });
  it('is a new jump when the owner moved since', () => { sight.jump('region', box); sight.centreOn({ x: 0.2, y: 0.2 }); expect(sight.jump('region', box)).toBe('there'); expect(sight.jump('region', box)).toBe('back'); near(sight.place, { x: 0.2, y: 0.2 }, page); });
  it('comes back to the largest zoom, although the scroll bars were gone for the whole image', () => { page.bar = 12; for (let i = 0; i < 40; i++) sight.zoomTo(sight.after(1)); expect(sight.scale).toBeCloseTo(16); sight.jump('whole'); sight.jump('whole'); expect(sight.scale).toBeCloseTo(16); });
  it('says whether the same key would go back', () => { expect(sight.canGoBack).toBe(false); sight.jump('region', box); expect(sight.canGoBack).toBe(true); sight.zoomTo(sight.after(1)); expect(sight.canGoBack).toBe(false); });
  it('goes to the whole image and back', () => { sight.put({ zoom: 20, x: 0.4, y: 0.3 }); expect(sight.jump('whole')).toBe('there'); expect(sight.zoom).toBe(1); expect(sight.jump('whole')).toBe('back'); expect(sight.zoom).toBe(20); near(sight.place, { x: 0.4, y: 0.3 }, page); });
  it('is a new jump on a screen with other pixels', () => { sight.jump('pixels'); page.dpr = 2; expect(sight.jump('pixels')).toBe('there'); expect(sight.scale).toBeCloseTo(1); });
  it('says nothing when there is nothing to do', () => { expect(sight.jump('whole')).toBeUndefined(); });
  it('shows a pixel as a pixel also when the scroll bars come with it, and holds the point', () => { page.bar = 12; sight.jump('pixels', { x: 0.3, y: 0.3, width: 0.01, height: 0.01 }); expect(sight.scale).toBeCloseTo(1, 6); expect(sight.jump('pixels')).toBe('back'); expect(sight.zoom).toBe(1); });
  it('shows a pixel as a pixel', () => { sight.jump('pixels'); expect(sight.scale).toBeCloseTo(1); });
  it('makes a region of one pixel no larger than twice its pixels', () => { sight.jump('region', { x: 0.5, y: 0.5, width: 1 / 20000, height: 1 / 14000 }); expect(sight.scale).toBeCloseTo(2); });
});

it('says which part is in view', () => { sight.put({ zoom: 10, x: 0.5, y: 0.5 }); const part = sight.part!; expect(part.width).toBeCloseTo(0.1); expect(part.x).toBeCloseTo(0.45); expect(sight.isPart).toBe(true); sight.zoomTo(1); expect(sight.isPart).toBe(false); });

it('holds the place through 3,000 random acts, beside a model of its own', () => {
  let seed = 8; const random = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  sight.put({ zoom: 8, x: 0.5, y: 0.5 });
  for (let i = 0; i < 3000; i++) {
    const at = { x: 100 + random() * page.wide, y: 50 + random() * page.high }, before = sight.at(at), kind = Math.floor(random() * 5), { place } = sight;
    if (kind === 0) sight.turn(wheel(at.x, at.y, (random() - 0.5) * 60)); else if (kind === 1) sight.zoomTo(sight.after(random() < 0.6 ? 1 : -1), at);
    else if (kind === 2) sight.centreOn({ x: random(), y: random() }); else if (kind === 3) { page.wide = 200 + Math.floor(random() * 900); page.high = 200 + Math.floor(random() * 700); sight.resized(); }
    else sight.jump(['whole', 'pixels'][Math.floor(random() * 2)] as 'whole');
    // An edge of the image can hold the view back. Away from the edges, the model is exact.
    const { width, height } = page.image, isFree = page.left > 1 && page.top > 1 && page.left < width - page.wide - 1 && page.top < height - page.high - 1;
    if (isFree && kind < 2) near(sight.at(at), before, page, 1.5); if (isFree && kind === 3) near(sight.place, place, page, 1.5);
    expect(sight.zoom).toBeGreaterThanOrEqual(1); expect(sight.zoom).toBeLessThanOrEqual(sight.largest * (1 + 1e-9) + 1e-9);
  }
});
