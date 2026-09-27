import { describe, expect, it } from 'vitest';
import { cropBox, dragHandle, geometryIsUsable, geometryToSvgPoints, handlePoints, normalizePoint, normalizePolygon, normalizeRect, translateGeometry } from '../src/geometry';

describe('region geometry', () => {
  it('clamps points and normalizes a rectangle regardless of drag direction', () => {
    expect(normalizePoint({ x: -1, y: 2 })).toEqual({ x: 0, y: 1 });
    expect(normalizeRect({ x: 0.8, y: 0.7 }, { x: 0.2, y: 0.1 })).toEqual({ type: 'rect', x: 0.2, y: 0.1, width: 0.6, height: 0.6 });
  });

  it('normalizes polygon points and emits SVG coordinates', () => {
    const polygon = normalizePolygon([{ x: 0, y: 0 }, { x: 1.2, y: 0.4 }, { x: 0.5, y: -1 }]);
    expect(polygon).toEqual({ type: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0.4 }, { x: 0.5, y: 0 }] });
    expect(geometryToSvgPoints(polygon.points)).toBe('0,0 1,0.4 0.5,0');
  });

  it('rejects degenerate shapes before create is called', () => {
    expect(geometryIsUsable(normalizeRect({ x: 0, y: 0 }, { x: 0.0001, y: 0.5 }))).toBe(false);
    expect(geometryIsUsable({ type: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] })).toBe(false);
    expect(geometryIsUsable({ type: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] })).toBe(true);
  });
});

describe('editing a saved shape', () => {
  it('moves a shape and keeps it inside the image', () => {
    const rect = normalizeRect({ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.4 });
    expect(translateGeometry(rect, 0.2, 0.1)).toEqual({ type: 'rect', x: 0.3, y: 0.2, width: 0.2, height: 0.3 });
    expect(translateGeometry(rect, 0.9, -0.5)).toEqual({ type: 'rect', x: 0.8, y: 0, width: 0.2, height: 0.3 });
    const triangle = normalizePolygon([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.4 }]);
    expect(translateGeometry(triangle, -0.5, 0).points.map((p) => p.x)).toEqual([0, 0.4, 0.2]);
  });

  it('drags a rectangle corner and lets it cross the opposite corner', () => {
    const rect = normalizeRect({ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.5 });
    expect(dragHandle(rect, 2, { x: 0.8, y: 0.9 })).toEqual({ type: 'rect', x: 0.2, y: 0.2, width: 0.6, height: 0.7 });
    expect(dragHandle(rect, 0, { x: 0.7, y: 0.1 })).toEqual({ type: 'rect', x: 0.6, y: 0.1, width: 0.1, height: 0.4 });
  });

  it('drags one polygon vertex and leaves the others', () => {
    const triangle = normalizePolygon([{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.4 }]);
    expect(dragHandle(triangle, 1, { x: 0.9, y: 1.4 }).points).toEqual([{ x: 0.1, y: 0.1 }, { x: 0.9, y: 1 }, { x: 0.3, y: 0.4 }]);
  });

  it('lists handles as rectangle corners clockwise from top left, or polygon vertices', () => {
    expect(handlePoints(normalizeRect({ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.5 }))).toEqual([{ x: 0.2, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.6, y: 0.5 }, { x: 0.2, y: 0.5 }]);
  });
});

describe('the crop a region shows', () => {
  it('is the region’s bounding box in pixels of the image', () => {
    expect(cropBox({ type: 'rect', x: 0.1, y: 0.2, width: 0.5, height: 0.25 }, 1000, 800)).toEqual({ x: 100, y: 160, width: 500, height: 200 });
    expect(cropBox(normalizePolygon([{ x: 0.1, y: 0.5 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.4 }]), 1000, 1000)).toEqual({ x: 100, y: 100, width: 400, height: 400 });
  });
});
