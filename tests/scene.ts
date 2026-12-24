import type { Grey } from '../src/picture-lay';

/** An invented picture as a function of a place in fractions, so that it can be cut, turned and made larger exactly. */
export type Scene = (x: number, y: number) => number;
const made = new Map<number, Scene>();
/** The same seed gives the same scene. */
export function scene(seed: number): Scene { if (!made.has(seed)) made.set(seed, invent(seed)); return made.get(seed)!; }
function invent(seed: number): Scene {
  let state = seed * 7919 + 13;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const blobs = Array.from({ length: 40 }, () => ({ x: random(), y: random(), r: .02 + random() * .09, v: random() * 220 - 110 }));
  return (x, y) => Math.max(0, Math.min(255, blobs.reduce((sum, blob) => sum + ((x - blob.x) ** 2 + (y - blob.y) ** 2 < blob.r ** 2 ? blob.v : 0), 128)));
}
export const draw = (from: Scene, width: number, height: number): Grey => ({ width, height, data: Float32Array.from({ length: width * height }, (_, at) => from((at % width + .5) / width, (Math.floor(at / width) + .5) / height)) });
/** The part of a scene from `left`, `top` to `right`, `bottom`. Outside the scene it is white. */
export const cut = (from: Scene, left: number, top: number, right: number, bottom: number): Scene => (x, y) => { const u = left + x * (right - left), v = top + y * (bottom - top); return u < 0 || v < 0 || u > 1 || v > 1 ? 255 : from(u, v); };
/** Turned to the right by 90 degrees: what was at the left is at the top. */
export const turnRight = (from: Scene): Scene => (x, y) => from(y, 1 - x);
export const mirror = (from: Scene): Scene => (x, y) => from(1 - x, y);
