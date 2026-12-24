import { describe, expect, it } from 'vitest';
import { laid } from '../src/picture-lay';
import { judge, type Now, type Seen } from '../src/picture-match';
import type { Geometry } from '../src/types';
import { cut, draw, mirror, scene, turnRight, type Scene } from './scene';

const W = 1600, H = 1200, rect = (x: number, y: number, width: number, height: number): Geometry => ({ type: 'rect', x, y, width, height }), EYES = rect(.5, .4, .2, .3);
const seen = (from: Scene, width = W, height = H): Seen => ({ width, height, small: laid(draw(from, 640, Math.round(640 * height / width)), 160, Math.round(160 * height / width)) });
const now = (from: Scene, width = W, height = H): Now => { const k = 640 / Math.max(width, height); return { width, height, copy: draw(from, Math.round(width * k), Math.round(height * k)) }; };
/** Whether each shape is known to be right still. */
const one = async (to: Now, shape = EYES, from = scene(1)) => (await judge(seen(from), to, [shape]))[0];

describe('a picture that changed, and its regions stay right', () => {
  it.each<[string, Now]>([
    ['another size', now(scene(1), 800, 600)], ['stretched to another shape', now(scene(1), 1200, 1200)],
    ['more contrast', now((x, y) => Math.max(0, Math.min(255, (scene(1)(x, y) - 128) * 1.5 + 128)))], ['lighter', now((x, y) => 255 * (scene(1)(x, y) / 255) ** .6)],
    ['a small mark elsewhere', now((x, y) => (Math.abs(x - y / 3) < .01 && x < .3 ? 0 : scene(1)(x, y)))],
  ])('%s', async (_, to) => { expect(await one(to)).toBe(true); });
  // Two ways to make a small copy can put a thin line a part of a point apart.
  it.each([.0012, -.0012])('one thin line on plain ground, saved again and off by %s', async (by) => { const line = (at: number): Scene => (x, y) => (Math.abs(y - at) < .0021 && x > .2 && x < .7 ? 150 : 235); expect(await one(now(line(.4 + by)), rect(.1, .1, .2, .2), line(.4))).toBe(true); });
  // Upside down it looks nearly the same, and a little better by chance.
  const grid: Scene = (x, y) => 235 - ([.2, .5, .8].some((at) => Math.abs(x - at) < .002) || [.25, .5, .75].some((at) => Math.abs(y - at) < .0026) ? 40 : 0), speck = (seed: number, by: number): Scene => (x, y) => { const value = Math.sin(Math.floor(x * 160) * 127.1 + Math.floor(y * 120) * 311.7 + seed) * 43758.5453; return (value - Math.floor(value) - .5) * by; };
  it('paper with lines, with other noise', async () => {
    const noise = speck(5, 6), old: Scene = (x, y) => grid(x, y) + noise(x, y), to: Scene = (x, y) => grid(x, y) + noise(1 - x, 1 - y) * .25 + speck(9, 3)(x, y);
    expect(await one(now(to), rect(.1, .1, .2, .2), old)).toBe(true);
  });
  it('one plain colour is itself', async () => { expect(await one(now(() => 200), EYES, () => 200)).toBe(true); expect(await one(now(() => 0), EYES, () => 255)).toBe(false); });
});

describe('a picture whose old one is at another place in it', () => {
  it.each<[string, Now]>([
    ['cut at the left', now(cut(scene(1), .3, 0, 1, 1), 1120, 1200)], ['cut at all sides', now(cut(scene(1), .1, .2, .9, .95), 1280, 900)], ['with a margin', now(cut(scene(1), -.25, -.25, 1.25, 1.25), 2400, 1800)],
    ['turned to the right', now(turnRight(scene(1)), H, W)], ['mirrored', now(mirror(scene(1)))], ['turned, and half the size', now(turnRight(scene(1)), H / 2, W / 2)],
    ['moved a little in a file of the same size', now(cut(scene(1), .04, 0, 1.04, 1))],
  ])('%s', async (_, to) => { expect(await one(to)).toBe(false); });
});

describe('what cannot be shown', () => {
  const tiles8: Scene = (x, y) => ((Math.floor(x * 8) + Math.floor(y * 6)) % 2 ? 60 : 200);
  const tiles: Scene = (x, y) => ((Math.floor(x * 16) + Math.floor(y * 12)) % 2 ? 30 : 220);
  it.each<[string, Scene, Now]>([
    ['another picture', scene(1), now(scene(2))], ['a pattern that repeats, cut', tiles, now(cut(tiles, .25, 0, 1, 1), 1200, 1200)],
    ['tilted', scene(1), now((x, y) => scene(1)(x * Math.cos(.06) + y * Math.sin(.06), y * Math.cos(.06) - x * Math.sin(.06)))],
    ['a pattern that repeats, mirrored', tiles8, now(mirror(tiles8))], ['cut, and then made a little higher', scene(1), now(cut(scene(1), .2, .01, 1, .99), 1280, 1200)],
    ['cut, and then made as large as it was', scene(1), now(cut(scene(1), .1, .1, .9, .9))],
  ])('%s', async (_, from, to) => { expect(await one(to, EYES, from)).toBe(false); });
  it('a region that was painted over, beside one that was not', async () => {
    const to = now((x, y) => (x > .5 && x < .7 && y > .4 && y < .7 ? scene(3)(x, y) : scene(1)(x, y)));
    expect((await judge(seen(scene(1)), to, [EYES, rect(.05, .1, .2, .2)]))).toEqual([false, true]);
  });
  // These three were found on real pictures: a dark one, a drawing on a plain ground, and soft ones.
  const faint: Scene = (x, y) => 8 + scene(1)(x, y) * .03, soft: Scene = (x, y) => 128 + 90 * Math.sin(x * 5 + 1) * Math.cos(y * 4) + 30 * Math.sin(x * 9 + y * 7);
  const tilted = (from: Scene, by: number): Scene => (x, y) => { const u = (x - .5) * W, v = (y - .5) * H; return from((u * Math.cos(by) + v * Math.sin(by)) / W + .5, (v * Math.cos(by) - u * Math.sin(by)) / H + .5); };
  it('a dark picture with little in it is not an empty one', async () => { expect(await one(now(mirror(faint)), EYES, faint)).toBe(false); expect(await one(now(tilted(faint, .05)), EYES, faint)).toBe(false); expect(await one(now(faint, 800, 600), EYES, faint)).toBe(true); });
  it.each([.03, .05, -.05])('a soft picture, tilted by %s', async (by) => { expect(await one(now(tilted(soft, by)), EYES, soft)).toBe(false); });
  it('a soft picture, tilted and then stretched', async () => { expect(await one(now(tilted(soft, .05), 1200, 1200), EYES, soft)).toBe(false); });
  it('a drawing on a plain ground, tilted, with white corners', async () => {
    const drawing: Scene = (x, y) => { const u = (x - .5) * W * 2, v = (y - .5) * H * 2; return Math.max(Math.abs(u), Math.abs(v)) < 300 ? 80 + (scene(2)(u / 1200 + .5, v / 1200 + .5) - 128) * .4 : 80; }, back = tilted(drawing, .052);
    expect((await one(now((x, y) => { const u = (x - .5) * W, v = (y - .5) * H, a = u * Math.cos(.052) + v * Math.sin(.052), b = v * Math.cos(.052) - u * Math.sin(.052); return Math.abs(a) > W / 2 || Math.abs(b) > H / 2 ? 255 : back(x, y); }), rect(.05, .4, .1, .15), drawing))).toBe(false);
  });
  it.each([.02, .03, .05])('a soft picture, cut by %s and made as large as it was', async (by) => { expect(await one(now(cut(soft, by, by / 2, 1, 1 - by / 2)), rect(.05, .1, .2, .3), soft)).toBe(false); });
});

// Pages on which nearly the same thing comes again and again. The small copy shows the frames well and the words hardly.
describe('a page that repeats', () => {
  const noise = (seed: number) => { const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return value - Math.floor(value); };
  /** Dark dashes as wide as letters, other ones for every `line`. */
  const words = (x: number, y: number, line: number, from: number, to: number, height: number) => x > from && x < to && Math.abs(y) < height && noise(Math.floor(x * 160) + line * 977) > .45;
  /** Fields one below the other, each with its own label: `by` rows are above the top. */
  const form = (by: number, answers = 0): Scene => (x, y) => {
    if (x < 0 || x > 1 || y < 0 || y > 1) return 255;
    const place = y * 13.75 + by, line = Math.floor(place), at = place - line, isFrame = x > .29 && x < .955 && at > .25 && at < .78 && (x < .293 || x > .952 || at < .275 || at > .755);
    return isFrame ? 90 : words(x, at - .5, line, .02, .02 + .1 * (1 + noise(line)), .09) || (line === 6 && words(x, at - .5, answers, .32, .6, .09)) ? 60 : 255;
  };
  const ruled: Scene = (x, y) => (Math.abs(((y * 24) % 1) - .5) < .03 || Math.abs(x - .1) < .002 ? 150 : 255), page = (from: Scene) => seen(from, 900, 1100), field = rect(.29, .5, .66, .06);
  const after = (from: Scene) => now(from, 900, 1100);
  it.each<[string, Scene, Scene]>([
    ['a form, cut at the top with white added below', form(.3), cut(form(.3), 0, .256, 1, 1.256)], ['a form, cut by about two fields', form(0), cut(form(0), 0, .147, 1, 1.147)],
    ['ruled paper, cut at the top', ruled, cut(ruled, 0, .11, 1, 1.11)],
  ])('%s is not known to be the same', async (_, from, to) => { expect((await judge(page(from), after(to), [field]))).toEqual([false]); });
  // Three equal columns, made wider or cut to two: both explain it.
  const columns: Scene = (x, y) => { const u = (x * 3) % 1, v = (y * 8) % 1; return u > .02 && u < .98 && ((v > .3 && v < .36) || (v > .79 && v < .85)) ? 225 : 255; };
  it('a page of equal columns, of which one was cut away, is not known to be the same', async () => { expect(await judge(seen(columns, 1500, 800), now(cut(columns, 0, 0, 2 / 3, 1), 1000, 800), [rect(.4, .3, .2, .2)])).toEqual([false]); });
  it('the same form with other answers is not the same picture under an answer', async () => { expect((await judge(page(form(0, 100)), after(form(0, 900)), [rect(.29, .455, .5, .05), rect(.02, .455, .2, .05)]))).toEqual([false, true]); });
  it('a page that was scrolled under a fixed head does not leave a region right that is partly in the head', async () => {
    const scrolled: Scene = (x, y) => scene(1)(x, y < .15 ? y : Math.min(1, y + .1));
    expect((await judge(seen(scene(1)), now(scrolled), [rect(.3, .1, .3, .3)]))[0]).toBe(false);
  });
  it.each<[string, Scene]>([['higher', (x, y) => scene(1)(1 - x, .5 + (y - .5) / 1.04)], ['wider', (x, y) => scene(1)(1 - (.5 + (x - .5) / 1.04), y)]])('mirrored, and a little %s', async (_, to) => { expect((await judge(seen(scene(1)), now(to), [rect(.05, .05, .1, .1)]))[0]).toBe(false); });
  it('another picture whose light comes from the other side is no negative', async () => {
    const lit = (seed: number, way: number): Scene => (x, y) => 100 + way * 40 * (x - .5) + (scene(seed)(x, y) - 128) * .15;
    expect(await judge(seen(lit(1, 1)), now(lit(2, -1)), [rect(.1, .1, .2, .2), rect(.6, .1, .2, .2), rect(.4, .6, .2, .2)])).toEqual([false, false, false]);
  });
  it('a negative is the same picture', async () => { expect(await one(now((x, y) => 255 - scene(1)(x, y)))).toBe(true); });
});
