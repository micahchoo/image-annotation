import { describe, expect, it, vi } from 'vitest';
import type { Geometry } from '../src/types';
import { carryTo, leastSide, longStep, numbersOf, pixelBox, pixelOf, pointAt, rectBetween, shapeFrom, stepShape, tooSmall } from '../src/pixels';
import { formatShape, parseShape } from '../src/region-note';
import { geometryIsUsable } from '../src/geometry';
vi.mock('obsidian', () => ({ Platform: { isMacOS: false } }));
const { KEY_TABLE } = await import('../src/editor-keys');
const { readFileSync } = await import('node:fs');

const sides = [1, 2, 3, 7, 999, 1000, 1001, 4999, 5000, 9999, 20000, 49999];
const kept = (geometry: Geometry) => parseShape(formatShape(geometry));
describe('pixels of an image', () => {
  it('reads each pixel back as itself from what a note holds, up to an image of 50,000 pixels', () => {
    for (const side of sides) for (let pixel = 0; pixel <= side; pixel += Math.max(1, Math.floor(side / 1500))) {
      const size = { width: side, height: side }, at = pointAt({ x: pixel, y: side - pixel }, size);
      expect(pixelOf(at, size)).toEqual({ x: pixel, y: side - pixel });
    }
  });
  it('keeps four decimals where they are enough, so that a note looks as it did', () => {
    expect(formatShape(rectBetween(pointAt({ x: 1, y: 1 }, { width: 4999, height: 700 }), pointAt({ x: 901, y: 333 }, { width: 4999, height: 700 }), { width: 4999, height: 700 }))).toBe('rect 0.0002 0.0014 0.18 0.4743');
  });
  it('moves one pixel for each step, and back to the same place, on any size', () => {
    for (const side of sides) { const size = { width: side, height: side }; let shape = kept(rectBetween({ x: 0, y: 0 }, pointAt({ x: Math.max(leastSide(side, size), Math.ceil(side / 2)), y: side }, size), size)); const room = Math.min(5, side - pixelBox(shape, size).width);
      for (let i = 1; i <= room; i++) { shape = kept(stepShape(shape, undefined, { x: 1, y: 0 }, size)); expect(pixelBox(shape, size).left).toBe(i); } for (let i = room - 1; i >= 0; i--) { shape = kept(stepShape(shape, undefined, { x: -1, y: 0 }, size)); expect(pixelBox(shape, size).left).toBe(i); } }
  });
  it('never makes a side that a note cannot hold', () => {
    for (const side of sides) { const size = { width: side, height: side }, least = leastSide(side, size); if (least > side) continue; for (let from = 0; from + least <= side; from += Math.max(1, Math.floor(side / 400))) { const shape = rectBetween(pointAt({ x: from, y: 0 }, size), pointAt({ x: from + least, y: side }, size), size); expect(tooSmall(shape, size)).toBeUndefined(); expect(geometryIsUsable(kept(shape)), `${side} from ${from}`).toBe(true); } }
  });
  it('moves every edge and point by the same pixels, also where a mouse put them between two', () => {
    let state = 7, crossed = 0; const next = () => (state = state * 48271 % 2147483647) / 2147483647;
    for (let run = 0; run < 6000; run++) {
      const size = { width: [317, 1400, 3400, 4999, 5000, 20000][run % 6], height: 4021 }, some = () => Number((0.1 + next() * 0.5).toFixed(4)), x = some(), y = some();
      const text = run % 2 ? formatShape({ type: 'rect', x, y, width: Number((0.05 + next() * 0.2).toFixed(4)), height: 0.2 }) : formatShape({ type: 'polygon', points: [{ x, y }, { x: x + 0.3, y: some() }, { x: some(), y: y + 0.31 }] }) + ` ${x},0.99`; let shape: Geometry; try { shape = parseShape(text); } catch { crossed++; continue; } // Lines that cross can leave no area.
      const from = numbersOf(shape, size).split(/[ ,]/).map(Number); let gone = 0;
      for (let step = 0; step < 4; step++) { const by = Math.round((next() - 0.4) * 9); shape = kept(stepShape(shape, undefined, { x: by, y: 0 }, size)); gone += by; expect(numbersOf(shape, size).split(/[ ,]/).map(Number), `run ${run}, step ${step}`).toEqual(from.map((one, index) => (index % 2 || (shape.type === 'rect' && index > 1) ? one : one + gone))); }
    }
    expect(crossed).toBeLessThan(100);
  });
  it('leaves the edges that are not held as they were, to the last decimal', () => {
    const size = { width: 317, height: 211 }, shape = parseShape('rect 0.1111 0.2222 0.3333 0.4444') as Extract<Geometry, { type: 'rect' }>, next = stepShape(shape, 2, { x: 3, y: 0 }, size) as typeof shape;
    expect([next.x, next.y, next.height]).toEqual([0.1111, 0.2222, 0.4444]); expect(pixelOf({ x: next.x + next.width, y: 0 }, size).x).toBe(144);
  });
  it('stops at the edge of the image and at the opposite edge', () => {
    const size = { width: 100, height: 100 }, shape = parseShape('rect 0.1 0.1 0.2 0.2'); expect(numbersOf(stepShape(shape, undefined, { x: 500, y: -500 }, size), size)).toBe('80 0 20 20'); expect(numbersOf(stepShape(shape, 0, { x: 500, y: 0 }, size), size)).toBe('29 10 1 20'); expect(numbersOf(carryTo(shape, { x: 0, y: 1 }, size), size)).toBe('0 80 20 20');
  });
  it('gives back a shape from its own numbers without a change', () => { for (const text of ['rect 0.1111 0.2222 0.3333 0.4444', 'polygon 0.1234,0.4321 0.9876,0.1111 0.5,0.9']) { const shape = parseShape(text), size = { width: 640, height: 481 }, read = shapeFrom(numbersOf(shape, size), shape.type, size, shape); expect('geometry' in read && formatShape(read.geometry)).toBe(text); } });
  it('reads numbers with any space between them, and no others', () => { const size = { width: 100, height: 100 }; expect(shapeFrom(' 1, 2;30 × 40 ', 'rect', size)).toHaveProperty('geometry'); for (const wrong of ['', '1 2 3', '1 2 3 4 5', '1.5 2 3 4', '-1 2 3 4', '1e1 2 3 4', '0x1 2 3 4', '80 0 30 10', '1 1 0 5']) expect(shapeFrom(wrong, 'rect', size), wrong).toHaveProperty('problem'); });
  it('takes a round number for the long step', () => { expect([50, 99, 100, 249, 250, 1000, 1400, 4000, 20000].map(longStep)).toEqual([1, 1, 2, 2, 5, 20, 20, 50, 200]); });
});
it('prints the table of keys in the guide as the editor shows it', () => {
  const guide = readFileSync('docs/guide.md', 'utf8').split('## Editor keys')[1].split('\n## ')[0];
  const rows = guide.split('\n').filter((line) => line.startsWith('| ') && !/^\| (Key|---)/.test(line)).map((line) => line.split('|').slice(1, 3).map((cell) => cell.trim()));
  expect(rows).toEqual(KEY_TABLE.flatMap(({ keys }) => keys.map(([key, does]) => [key, does]))); expect(Array.from(guide.matchAll(/^### (.*)$/gm), (match) => match[1])).toEqual(KEY_TABLE.map(({ title }) => title));
});
