import { describe, expect, it } from 'vitest';
import { inOrder, placeMarks } from '../src/numbered-marks';
import { drawnSize, isTiny, legendText, pageOf, wrap, type Entry, type PageWish } from '../src/numbered-page';
import type { Geometry } from '../src/types';

const rect = (x: number, y: number, width: number, height: number): Geometry => ({ type: 'rect', x, y, width, height });
const wide = (text: string, size: number) => Array.from(text).length * size * 0.5;
const entry = (n: number, geometry = rect((n % 10) / 11, Math.floor(n / 10) / 11, 0.05, 0.05), words = ''): Entry & { id: string } => ({ id: `r-${String(n).padStart(4, '0')}`, key: `r-${n}`, title: `Region ${n}`, words, geometry });
const wish = (more: Partial<PageWish> = {}): PageWish => ({ image: { width: 4000, height: 3000 }, title: 'The harbour', from: '', entries: [entry(1), entry(2)], words: 240, ...more });
/** No text of the page goes beyond its edges, and none lies on another one. */
function isTidy(page: NonNullable<ReturnType<typeof pageOf>>) {
  const boxes = page.lines.map(({ text, x, y, size, isRight }) => { const w = wide(text, size); return { left: isRight ? x - w : x, right: isRight ? x : x + w, top: y - size * 0.8, bottom: y + size * 0.2 }; });
  expect(boxes.every(({ left, right, top, bottom }) => left >= 0 && right <= page.width + 1 && top >= 0 && bottom <= page.height)).toBe(true);
  const sorted = [...boxes].sort((a, b) => a.top - b.top); sorted.forEach((a, i) => { for (const b of sorted.slice(i + 1)) { if (b.top >= a.bottom) break; expect(a.right <= b.left || b.right <= a.left).toBe(true); } });
}

describe('the order of the numbers', () => {
  const at = (id: string, x: number, y: number) => ({ id, geometry: rect(x, y, 0.1, 0.1) });
  it('goes along the lines of the image, or by age', () => {
    const all = [at('d', 0.1, 0.5), at('c', 0.7, 0.1), at('b', 0.1, 0.14), at('a', 0.4, 0.12)];
    expect(inOrder(all, 'place').map(({ id }) => id)).toEqual(['b', 'a', 'c', 'd']); expect(inOrder(all, 'made').map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('the places of the numbers', () => {
  const size = { width: 3000, height: 2000 }, r = 45;
  const apart = (marks: Array<{ x: number; y: number }>) => { marks.forEach((a, i) => marks.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(2 * r))); for (const { x, y } of marks) expect(x >= r && y >= r && x <= size.width - r && y <= size.height - r).toBe(true); };
  it('is the corner of a large region', () => { expect(placeMarks([rect(0.2, 0.2, 0.5, 0.5)], size, r)).toEqual([{ x: 600, y: 400 }]); });
  it('is never the same for two regions, also when they have one shape', () => { apart(placeMarks(Array.from({ length: 30 }, () => rect(0.2, 0.2, 0.5, 0.5)), size, r)); });
  it('does not hide a tiny region, and a line leads to it', () => {
    const [mark] = placeMarks([rect(0.5, 0.5, 0.01, 0.01)], size, r); expect(mark.x < 1500 - r * 0.9 || mark.y < 1000 - r * 0.9).toBe(true); expect(mark.to).toEqual({ x: 1500, y: 1000 });
  });
  it('keeps numbers apart in a crowd, and inside the image', () => { apart(placeMarks([...Array.from({ length: 60 }, (_, n) => rect(0.4 + (n % 8) * 0.012, 0.4 + Math.floor(n / 8) * 0.014, 0.01, 0.01)), rect(0, 0, 1, 1), rect(0, 0, 0.004, 0.004), rect(0.99, 0.99, 0.01, 0.01)], size, r)); });
});

describe('the page', () => {
  it('draws a large image smaller and a small one larger', () => { expect(drawnSize({ width: 20000, height: 14000 }).width).toBe(3500); expect(drawnSize({ width: 400, height: 300 })).toEqual({ width: 1600, height: 1200 }); expect(drawnSize({ width: 2000, height: 1500 })).toEqual({ width: 2000, height: 1500 }); });
  it('shows a region large when it cannot be seen in the image', () => {
    const page = pageOf(wish({ entries: [entry(1, rect(0.1, 0.1, 0.02, 0.02)), entry(2, rect(0.3, 0.3, 0.5, 0.5))] }), wide)!; expect(page.close.map(({ key }) => key)).toEqual(['r-1']); expect(isTiny(rect(0, 0, 0.02, 0.02), { width: 100, height: 100 })).toBe(true);
  });
  it('holds all words that were asked for, and says which are cut', () => {
    const long = 'word '.repeat(100).trim(), all = pageOf(wish({ entries: [entry(1, undefined, long), entry(2, undefined, 'short')], words: Infinity }), wide)!, start = pageOf(wish({ entries: [entry(1, undefined, long), entry(2, undefined, 'short')] }), wide)!;
    expect(all.cut).toEqual([]); expect(all.lines.map(({ text }) => text).join(' ').match(/word/g)).toHaveLength(100); expect(start.cut).toEqual(['r-1']); isTidy(all); isTidy(start);
  });
  it('keeps its size under what a phone can open, by cutting the longest texts', () => {
    const page = pageOf(wish({ entries: Array.from({ length: 40 }, (_, n) => entry(n, undefined, 'word '.repeat(4000))), words: Infinity }), wide)!;
    expect(page.width * page.height * page.scale ** 2).toBeLessThanOrEqual(16.1e6); expect(page.width * page.scale).toBeGreaterThanOrEqual(1000); expect(page.cut).toHaveLength(40); isTidy(page);
  });
  it('says that the texts are cut also when there is room for none of them', () => {
    const page = pageOf(wish({ entries: Array.from({ length: 400 }, (_, n) => ({ ...entry(n % 100, undefined, n ? 'some words' : ''), title: 'name '.repeat(46) })) }), wide)!; expect(page.lines.some(({ isBold }) => !isBold)).toBe(false); expect(page.hasNoTexts).toBe(true); expect(page.cut).toHaveLength(399);
  });
  it('gives nothing for more regions than one can read, and has room for the names of the most', () => { expect(pageOf(wish({ entries: Array.from({ length: 401 }, (_, n) => entry(n % 100)) }), wide)).toBeUndefined(); expect(pageOf(wish({ entries: Array.from({ length: 400 }, (_, n) => entry(n % 100)) }), wide)!.marks).toHaveLength(400); });
  it('puts the legend beside a tall image when it has room there', () => {
    const tall = { width: 1500, height: 3000 }, few = pageOf(wish({ image: tall }), wide)!, many = pageOf(wish({ image: tall, entries: Array.from({ length: 60 }, (_, n) => entry(n, undefined, 'word '.repeat(40))) }), wide)!;
    expect(few.badges.every(({ x }) => x > few.image.x + few.image.width)).toBe(true); expect(many.badges.every(({ y }) => y > many.image.y + many.image.height)).toBe(true); isTidy(few); isTidy(many);
  });
  it('writes Arabic near its number, with one edge for its name and its text', () => {
    const { lines, badges, width } = pageOf(wish({ entries: [{ ...entry(1, undefined, 'التلال خلف القرية القديمة'), title: 'التلال' }] }), wide)!, own = lines.filter(({ isRight }) => isRight), edges = new Set(own.map(({ x }) => Math.round(x)));
    expect(own).toHaveLength(2); expect(edges.size).toBe(1); expect(Math.min(...own.map(({ x, text, size }) => x - wide(text, size))) - badges[0].x).toBeLessThan(width / 20);
  });
  it('writes Arabic from the right', () => { const { lines } = pageOf(wish({ entries: [entry(1, undefined, 'التلال خلف')] }), wide)!; expect(lines.find(({ text }) => text.startsWith('الت'))!.isRight).toBe(true); expect(lines[0].isRight).toBe(false); });
  it('breaks a word that is wider than the line', () => { expect(wrap('abcdefgh ij', 4, (text) => text.length)).toEqual(['abcd', 'efgh', 'ij']); expect(wrap('a\n\nb', 4, (text) => text.length)).toEqual(['a', '', 'b']); });
  it('gives the same in words', () => { expect(legendText(wish({ from: 'Source: https://x.org', entries: [entry(1, undefined, 'Words.'), entry(2)] }))).toBe('The harbour\n\n1. Region 1\nWords.\n\n2. Region 2\n\nSource: https://x.org\n'); });
});
