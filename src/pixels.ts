import type { Geometry, Point } from './types';
import { cropBox, geometryIsUsable, handlePoints, translateGeometry } from './geometry';

/** The size of an image, in its own pixels, turned as the owner sees it. */
export interface Size { width: number; height: number }
/** The numbers a shape is known by: whole pixels of the image, from its left and top edge. */
export interface PixelBox { left: number; top: number; width: number; height: number }

/** Decimals that a note holds for a shape, and what it holds on an image where that is too coarse. */
export const DIGITS = 4;
/**
 * The decimals a note needs so that each whole pixel is read back as itself. Four are enough below
 * 5,000 pixels. On an image of 20,000 pixels they would put an edge up to a pixel away, and some steps would do nothing.
 */
export function digitsFor({ width, height }: Size): number {
  let digits = DIGITS;
  while (digits < 6 && Math.max(width, height) * 10 ** -digits >= 0.5) digits += 1;
  return digits;
}
const rounded = (value: number, digits: number) => Number(value.toFixed(digits));
/** Marks a shape whose numbers need more than the usual decimals. Others stay as they are. */
export const exact = <G extends Geometry>(geometry: G, size: Size): G => {
  const { digits: _old, ...rest } = geometry, digits = digitsFor(size);
  return (digits > DIGITS ? { ...rest, digits } : rest) as G;
};

export const pixelOf = (point: Point, size: Size): Point => ({ x: Math.round(point.x * size.width), y: Math.round(point.y * size.height) });
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
/** A place on the edges between pixels, 0 to the size of the image, as a fraction. */
export function pointAt(pixel: Point, size: Size): Point {
  const digits = digitsFor(size);
  return { x: rounded(clamp(pixel.x, 0, size.width) / size.width, digits), y: rounded(clamp(pixel.y, 0, size.height) / size.height, digits) };
}

/** The least pixels a side of a rectangle can have, so that every version of the plugin still reads it as a shape. */
export function leastSide(side: number, size: Size): number {
  return Math.floor(side * (0.001 + 10 ** -digitsFor(size))) + 1;
}

export function pixelBox(geometry: Geometry, size: Size): PixelBox {
  const box = cropBox(geometry), from = pixelOf(box, size), to = pixelOf({ x: box.x + box.width, y: box.y + box.height }, size);
  return { left: from.x, top: from.y, width: to.x - from.x, height: to.y - from.y };
}

/** The rectangle between two places, which stay exactly where they are. */
export function rectBetween(a: Point, b: Point, size: Size): Extract<Geometry, { type: 'rect' }> {
  const digits = digitsFor(size), x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return exact({ type: 'rect', x, y, width: rounded(Math.abs(a.x - b.x), digits), height: rounded(Math.abs(a.y - b.y), digits) }, size);
}
/** Why an outline cannot be written, for a person who sees it large on the screen. Every version reads an outline only from this area on. */
const outlineTooSmall = (size: Size) => { const side = Math.ceil(Math.sqrt(size.width * size.height * 0.0005)); return `The outline is too small. On this image it needs an area of about ${side} × ${side} px. A rectangle can be smaller.`; };
export const polygonOf = (points: Point[], size: Size): Extract<Geometry, { type: 'polygon' }> => exact({ type: 'polygon', points: points.map((point) => ({ ...point })) }, size);

/** Whether a shape can be written, and read again, as a region. Says why not. */
export function tooSmall(geometry: Geometry, size: Size): string | undefined {
  if (geometry.type === 'rect') {
    const box = pixelBox(geometry, size), least = { x: leastSide(size.width, size), y: leastSide(size.height, size) };
    if (box.width >= least.x && box.height >= least.y) return undefined;
    return `The region is too small. On this image it needs at least ${least.x} × ${least.y} px.`;
  }
  return geometryIsUsable(geometry) ? undefined : geometry.points.length < 3 ? 'A polygon needs at least three points.' : outlineTooSmall(size);
}

/**
 * A shape after a step of whole pixels. `held` is one of its `handlePoints`; without it the whole shape
 * moves, and each edge and point goes by the same pixels, so that its size on the screen stays. An edge
 * that moves alone lands on a whole pixel, and an edge that does not move keeps every decimal.
 * A step past the image, or past the opposite edge, goes as far as it can.
 */
export function stepShape(geometry: Geometry, held: number | undefined, step: Point, size: Size): Geometry {
  const digits = digitsFor(size), at = (pixel: number, side: number) => rounded(pixel / side, digits);
  if (held === undefined) {
    const box = cropBox(geometry);
    const along = (start: number, length: number, by: number, side: number) => (by ? clamp(at(Math.round(start * side) + by, side), 0, 1 - length) - start : 0);
    const by = { x: along(box.x, box.width, step.x, size.width), y: along(box.y, box.height, step.y, size.height) }, moved = translateGeometry(geometry, by.x, by.y);
    const first = pixelOf(box, size), now = pixelOf(cropBox(moved), size), shift = { x: now.x - first.x, y: now.y - first.y };
    // The roundings of two numbers can add up to the next pixel. Then the place is set, and not carried along.
    const land = (old: number, next: number, pixels: number, side: number) => { const want = Math.round(old * side) + pixels; return Math.round(next * side) === want ? next : at(clamp(want, 0, side), side); };
    if (geometry.type === 'polygon' && moved.type === 'polygon') return exact({ ...moved, points: moved.points.map((point, index) => ({ x: land(geometry.points[index].x, point.x, shift.x, size.width), y: land(geometry.points[index].y, point.y, shift.y, size.height) })) }, size);
    if (geometry.type !== 'rect' || moved.type !== 'rect') return geometry;
    const far = { x: moved.x + moved.width, y: moved.y + moved.height }, right = land(geometry.x + geometry.width, far.x, shift.x, size.width), bottom = land(geometry.y + geometry.height, far.y, shift.y, size.height);
    return exact({ ...moved, width: right === far.x ? moved.width : rounded(right - moved.x, 6), height: bottom === far.y ? moved.height : rounded(bottom - moved.y, 6) }, size);
  }
  if (geometry.type === 'polygon') {
    const along = (value: number, by: number, side: number) => (by ? at(clamp(Math.round(value * side) + by, 0, side), side) : value);
    return exact({ ...geometry, points: geometry.points.map((point, index) => (index === held ? { x: along(point.x, step.x, size.width), y: along(point.y, step.y, size.height) } : point)) }, size);
  }
  const side = (start: number, length: number, isFar: boolean, by: number, whole: number): [number, number] => {
    if (!by) return [start, length];
    const near = Math.round(start * whole), far = Math.round((start + length) * whole), least = Math.min(leastSide(whole, size), Math.max(0, far - near));
    if (isFar) return [start, rounded(at(clamp(far + by, near + least, whole), whole) - start, 6)];
    const next = at(clamp(near + by, 0, far - least), whole);
    return [next, rounded(start + length - next, 6)];
  };
  const [x, width] = side(geometry.x, geometry.width, held === 1 || held === 2, step.x, size.width);
  const [y, height] = side(geometry.y, geometry.height, held >= 2, step.y, size.height);
  return exact({ type: 'rect', x, y, width, height }, size);
}

/** A shape carried with its middle to a place, and kept inside the image. */
export function carryTo(geometry: Geometry, middle: Point, size: Size): Geometry {
  const box = cropBox(geometry), corner = pixelOf({ x: middle.x - box.width / 2, y: middle.y - box.height / 2 }, size), now = pixelOf(box, size);
  return stepShape(geometry, undefined, { x: corner.x - now.x, y: corner.y - now.y }, size);
}

/** The step of Shift and an arrow: a round number of pixels, about a fiftieth of what is in view. */
export function longStep(inView: number): number {
  const aim = inView / 50;
  if (aim < 2) return 1;
  const ten = 10 ** Math.floor(Math.log10(aim)), times = aim / ten;
  return Math.round(ten * (times >= 5 ? 5 : times >= 2 ? 2 : 1));
}

/** What the field of numbers holds for a shape: `120 80 640 480`, or `120,80 760,80 400,560`. */
export function numbersOf(geometry: Geometry, size: Size): string {
  if (geometry.type === 'polygon') return geometry.points.map((point) => { const { x, y } = pixelOf(point, size); return `${x},${y}`; }).join(' ');
  const { left, top, width, height } = pixelBox(geometry, size);
  return `${left} ${top} ${width} ${height}`;
}

/**
 * The shape that typed numbers name, or what is wrong with them. A number that is the one `now`
 * shows changes nothing, so a shape between two pixels keeps the sides that nobody typed.
 */
export function shapeFrom(text: string, type: Geometry['type'], size: Size, now?: Geometry): { geometry: Geometry } | { problem: string } {
  const typed = text.trim().split(/[\s,;×]+/).filter(Boolean), numbers = typed.map(Number), { width: wide, height: high } = size;
  const outside = { problem: `That goes outside the image, which is ${wide} × ${high} px.` };
  if (typed.some((one) => !/^\d+$/.test(one))) return { problem: `Use whole numbers of pixels, such as “${type === 'rect' ? '120 80 640 480' : '120,80 760,80 400,560'}”.` };
  const shown = now?.type === type ? numbersOf(now, size).split(/[\s,]+/).map(Number) : [];
  let geometry: Geometry;
  if (type === 'rect') {
    if (numbers.length !== 4) return { problem: `Type four numbers: left, top, width and height. ${numbers.length === 1 ? 'There is 1.' : `There are ${numbers.length}.`}` };
    const [left, top, width, height] = numbers;
    if (left + width > wide || top + height > high) return outside;
    const old = now?.type === 'rect' ? now : undefined, from = pointAt({ x: left, y: top }, size), to = pointAt({ x: left + width, y: top + height }, size);
    const x = old && shown[0] === left ? old.x : from.x, y = old && shown[1] === top ? old.y : from.y;
    geometry = exact({
      type: 'rect', x, y,
      width: rounded(old && shown[2] === width ? Math.min(old.width, 1 - x) : to.x - x, 6), height: rounded(old && shown[3] === height ? Math.min(old.height, 1 - y) : to.y - y, 6),
    }, size);
  } else {
    if (numbers.length % 2 || numbers.length < 6) return { problem: 'Type two numbers for each point, left and top, and at least three points.' };
    const pixels = numbers.flatMap((x, index) => (index % 2 ? [] : [{ x, y: numbers[index + 1] }]));
    if (pixels.some(({ x, y }) => x > wide || y > high)) return outside;
    const old = now?.type === 'polygon' && now.points.length === pixels.length ? now.points : [];
    geometry = polygonOf(pixels.map((pixel, index) => (old[index] && shown[index * 2] === pixel.x && shown[index * 2 + 1] === pixel.y ? old[index] : pointAt(pixel, size))), size);
  }
  const problem = tooSmall(geometry, size);
  return problem ? { problem } : { geometry };
}

const CORNERS = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'];
/** What is held, in words: a corner, or a point by its number. */
const nameOfHeld = (geometry: Geometry, held: number) => (geometry.type === 'rect' ? CORNERS[held] : `Point ${held + 1} of ${geometry.points.length}`);
/** Where a shape is, or the part of it that is held, in words that can be heard. */
export function placeInWords(geometry: Geometry, size: Size, held?: number): string {
  const { left, top, width, height } = pixelBox(geometry, size), all = `left ${left}, top ${top}, width ${width}, height ${height}`;
  if (held === undefined) return all;
  const { x, y } = pixelOf(handlePoints(geometry)[held], size);
  return `${nameOfHeld(geometry, held).toLowerCase()} at ${x}, ${y}${geometry.type === 'rect' ? `, width ${width}, height ${height}` : ''}`;
}
/** The same in figures, for the line above the image. */
export function placeInFigures(geometry: Geometry, size: Size, held?: number): string {
  const { left, top, width, height } = pixelBox(geometry, size), whole = `${left}, ${top} · ${width} × ${height} px`;
  if (held === undefined) return whole;
  const { x, y } = pixelOf(handlePoints(geometry)[held], size);
  return geometry.type === 'rect' ? `${x}, ${y} · ${width} × ${height} px` : `${held + 1}/${geometry.points.length} · ${x}, ${y} px`;
}
