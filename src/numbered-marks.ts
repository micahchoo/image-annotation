import { cropBox, handlePoints } from './geometry';
import type { Size } from './pixels';
import type { Geometry, Point } from './types';

export const ORDERS = { place: 'From top to bottom', made: 'Oldest first' } as const;
export type NumberOrder = keyof typeof ORDERS;
/** Regions whose tops are so near to each other, in parts of the height of the image, are read as one line. */
const LINE = 0.08;

/** The regions in the order of their numbers. By place, a reader finds the next number to the right of the last one, or below it. */
export function inOrder<R extends { id: string; geometry: Geometry }>(regions: readonly R[], order: NumberOrder): R[] {
  const made = [...regions].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (order === 'made') return made;
  const placed = made.map((region) => ({ region, box: cropBox(region.geometry) })).sort((a, b) => a.box.y - b.box.y), lines: Array<typeof placed> = [];
  for (const one of placed) { const line = lines.at(-1); if (line && one.box.y - line[0].box.y < LINE) line.push(one); else lines.push([one]); }
  return lines.flatMap((line) => line.sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y).map(({ region }) => region));
}

/** Where a number stands, and the place on the outline that a line leads to when the number is not on it. */
export interface Mark { x: number; y: number; to?: Point }
interface Box { x: number; y: number; width: number; height: number }
const reaches = ({ x, y }: Point, r: number, box: Box) => Math.hypot(x - Math.max(box.x, Math.min(x, box.x + box.width)), y - Math.max(box.y, Math.min(y, box.y + box.height))) < r;

/**
 * Places for the numbers, in pixels of the picture: `r` is half as wide as a number. No two lie on each other, and none lies on a
 * small region, its own included, as long as there is another place. A number is on the outline of its region, or a line leads there.
 */
export function placeMarks(shapes: readonly Geometry[], size: Size, r: number): Mark[] {
  const scaled = shapes.map((shape) => ({ box: cropBox(shape, size.width, size.height), corners: handlePoints(shape).map(({ x, y }) => ({ x: x * size.width, y: y * size.height })) }));
  const isSmall = ({ width, height }: Box) => Math.min(width, height) < 4 * r, small = scaled.flatMap(({ box }) => (isSmall(box) ? [box] : [])), marks: Mark[] = [], placed: Point[] = [];
  const inside = ({ x, y }: Point): Point => ({ x: Math.max(r, Math.min(size.width - r, x)), y: Math.max(r, Math.min(size.height - r, y)) });
  const isFree = (at: Point) => placed.every((other) => Math.hypot(other.x - at.x, other.y - at.y) >= 2.15 * r), isClear = (at: Point) => !small.some((box) => reaches(at, r, box));
  // The smallest first: it has the fewest places.
  for (const at of scaled.map((_, i) => i).sort((a, b) => scaled[a].box.width * scaled[a].box.height - scaled[b].box.width * scaled[b].box.height)) {
    const { box, corners } = scaled[at], middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }, first = [...corners].sort((a, b) => a.x + a.y - b.x - b.y);
    const sides = corners.map((corner, i) => { const next = corners[(i + 1) % corners.length]; return { x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2 }; });
    /** On the outline, or for a small region just beside it, so that the number hides nothing of it. */
    const beside = (on: Point): Point => { if (!isSmall(box)) return on; const far = Math.hypot(on.x - middle.x, on.y - middle.y) || 1; return { x: on.x + ((on.x - middle.x) / far) * 1.5 * r, y: on.y + ((on.y - middle.y) / far) * 1.5 * r }; };
    const near = [...first, ...sides].map((on) => ({ at: inside(beside(on)), on }));
    const far = function* () { for (let ring = 2; ring < 24; ring++) for (let turn = 0; turn < 12; turn++) { const angle = ((turn + ring / 2) / 12) * 2 * Math.PI, on = first[0]; yield { at: inside({ x: on.x - Math.cos(angle) * ring * 1.6 * r, y: on.y - Math.sin(angle) * ring * 1.6 * r }), on }; } };
    let found = near.find((one) => isFree(one.at) && isClear(one.at)), spare = found ? undefined : near.find((one) => isFree(one.at));
    if (!found) for (const one of far()) { if (!isFree(one.at)) continue; if (isClear(one.at)) { found = one; break; } spare ??= one; }
    const { at: place, on } = found ?? spare ?? near[0]; placed.push(place);
    // The nearest corner or side, not the one that was tried.
    const to = [...first, ...sides].reduce((best, point) => (Math.hypot(point.x - place.x, point.y - place.y) < Math.hypot(best.x - place.x, best.y - place.y) - 1e-6 ? point : best), on);
    marks[at] = { ...place, ...(Math.hypot(to.x - place.x, to.y - place.y) > 1.45 * r ? { to } : {}) };
  }
  return marks;
}
