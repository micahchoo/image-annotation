import type { Geometry, Point } from './types';

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

export function normalizePoint(point: Point): Point {
  return { x: clamp01(point.x), y: clamp01(point.y) };
}

export function normalizeRect(start: Point, end: Point): Extract<Geometry, { type: 'rect' }> {
  const a = normalizePoint(start);
  const b = normalizePoint(end);
  return {
    type: 'rect',
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Number(Math.abs(a.x - b.x).toFixed(6)),
    height: Number(Math.abs(a.y - b.y).toFixed(6)),
  };
}

export function normalizePolygon(points: Point[]): Extract<Geometry, { type: 'polygon' }> {
  return { type: 'polygon', points: points.map(normalizePoint) };
}

export function geometryIsUsable(geometry: Geometry): boolean {
  if (geometry.type === 'rect') {
    return geometry.width > 0.001 && geometry.height > 0.001;
  }
  if (geometry.points.length < 3) return false;
  let doubledArea = 0;
  for (let index = 0; index < geometry.points.length; index += 1) {
    const point = geometry.points[index];
    const next = geometry.points[(index + 1) % geometry.points.length];
    doubledArea += point.x * next.y - next.x * point.y;
  }
  return Math.abs(doubledArea) > 0.001;
}

export function geometryToSvgPoints(points: Point[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(' ');
}

const round = (value: number) => Number(value.toFixed(6));

/** Moves a shape by a fraction of the image, stopping at the image's edge. */
export function translateGeometry<G extends Geometry>(geometry: G, dx: number, dy: number): G {
  const xs = geometry.type === 'rect' ? [geometry.x, geometry.x + geometry.width] : geometry.points.map((p) => p.x);
  const ys = geometry.type === 'rect' ? [geometry.y, geometry.y + geometry.height] : geometry.points.map((p) => p.y);
  const x = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dx));
  const y = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dy));
  if (geometry.type === 'rect') return { ...geometry, x: round(geometry.x + x), y: round(geometry.y + y) };
  return { ...geometry, points: geometry.points.map((p) => ({ x: round(p.x + x), y: round(p.y + y) })) };
}

/** The part of the image a shape covers. */
export function geometryArea(geometry: Geometry): number {
  if (geometry.type === 'rect') return geometry.width * geometry.height;
  return Math.abs(geometry.points.reduce((sum, a, index) => { const b = geometry.points[(index + 1) % geometry.points.length]; return sum + a.x * b.y - b.x * a.y; }, 0)) / 2;
}

/** Whether a shape is another one moved, and not reshaped. The tolerance covers a shape rounded in its note. */
export function isTranslation(before: Geometry, after: Geometry): boolean {
  const from = handlePoints(before), to = handlePoints(after);
  if (before.type !== after.type || from.length !== to.length) return false;
  const x = to[0].x - from[0].x, y = to[0].y - from[0].y;
  return to.every((point, index) => Math.hypot(point.x - from[index].x - x, point.y - from[index].y - y) < 3e-4);
}

/** The points a shape can be dragged by: a rectangle's corners clockwise from top left, or a polygon's vertices. */
export function handlePoints(geometry: Geometry): Point[] {
  if (geometry.type === 'polygon') return geometry.points;
  const { x, y, width, height } = geometry;
  return [{ x, y }, { x: round(x + width), y }, { x: round(x + width), y: round(y + height) }, { x, y: round(y + height) }];
}

/** Drags one handle from `handlePoints` to a new point. A rectangle keeps the opposite corner fixed. */
export function dragHandle<G extends Geometry>(geometry: G, index: number, point: Point): G {
  if (geometry.type === 'polygon') return { ...geometry, points: geometry.points.map((p, i) => (i === index ? normalizePoint(point) : p)) };
  return normalizeRect(handlePoints(geometry)[(index + 2) % 4], point) as G;
}

/** A shape's bounding box, in pixels of an image `width` by `height`, or in fractions when both are 1. */
export function cropBox(geometry: Geometry, width = 1, height = 1): { x: number; y: number; width: number; height: number } {
  const points = handlePoints(geometry);
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x: round(x * width), y: round(y * height), width: round((Math.max(...xs) - x) * width), height: round((Math.max(...ys) - y) * height) };
}

/** Whether a point is inside a shape, edges included for a rectangle. */
export function geometryContains(geometry: Geometry, point: Point): boolean {
  if (geometry.type === 'rect') return point.x >= geometry.x && point.x <= geometry.x + geometry.width && point.y >= geometry.y && point.y <= geometry.y + geometry.height;
  let inside = false;
  geometry.points.forEach((a, index) => {
    const b = geometry.points[(index + 1) % geometry.points.length];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  });
  return inside;
}
