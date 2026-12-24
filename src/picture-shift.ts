import type { Grey } from './picture-lay';

/** A Fourier transform in place, of `count` lines of `size` values that are `step` apart; the lines are `row` apart. */
function transform(real: Float64Array, imaginary: Float64Array, size: number, step: number, count: number, row: number, isBack: boolean): void {
  const a = new Float64Array(size), b = new Float64Array(size), order = new Uint32Array(size), cos = new Float64Array(size / 2), sin = new Float64Array(size / 2);
  for (let i = 1, j = 0; i < size; i++) { let bit = size >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; order[i] = j; }
  for (let i = 0; i < size / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / size); sin[i] = (isBack ? 1 : -1) * Math.sin(2 * Math.PI * i / size); }
  for (let line = 0; line < count; line++) {
    const from = line * row;
    for (let i = 0; i < size; i++) { a[order[i]] = real[from + i * step]; b[order[i]] = imaginary[from + i * step]; }
    for (let half = 1; half < size; half *= 2) for (let k = 0, skip = size / 2 / half; k < half; k++) {
      const c = cos[k * skip], s = sin[k * skip];
      for (let i = k; i < size; i += 2 * half) { const j = i + half, x = a[j] * c - b[j] * s, y = a[j] * s + b[j] * c; a[j] = a[i] - x; b[j] = b[i] - y; a[i] += x; b[i] += y; }
    }
    for (let i = 0; i < size; i++) { real[from + i * step] = a[i]; imaginary[from + i * step] = b[i]; }
  }
}

/** A softer picture: a thin line keeps nearly the same value wherever it lies between the points. */
export function soft({ width, height, data }: Grey): Grey {
  const along = (from: Float32Array, step: number, size: number): Float32Array => from.map((value, at) => { const place = step === 1 ? at % width : Math.floor(at / width); return value / 2 + (from[place ? at - step : at] + from[place < size - 1 ? at + step : at]) / 4; });
  return { width, height, data: along(along(data, 1, width), width, height) };
}

/** The sums of a picture and of its squares, over all points above and left of each. */
function areas({ width, height, data }: Grey): (x0: number, y0: number, x1: number, y1: number) => [number, number] {
  const line = width + 1, sums = new Float64Array(line * (height + 1)), squares = new Float64Array(line * (height + 1));
  for (let y = 0; y < height; y++) for (let x = 0, a = 0, b = 0; x < width; x++) { const value = data[y * width + x], at = (y + 1) * line + x + 1; a += value; b += value * value; sums[at] = sums[at - line] + a; squares[at] = squares[at - line] + b; }
  return (x0, y0, x1, y1) => { const at = [y1 * line + x1, y0 * line + x1, y1 * line + x0, y0 * line + x0]; return [sums[at[0]] - sums[at[1]] - sums[at[2]] + sums[at[3]], squares[at[0]] - squares[at[1]] - squares[at[2]] + squares[at[3]]]; };
}

export interface Shift { dx: number; dy: number; value: number }
/**
 * Every place of `b` on `a`, by whole points, where they are more alike than at all places beside it and than `least`,
 * the best first. They must lie on each other for `most` of the smaller one and `part` of `a`.
 */
export function shifts(a: Grey, b: Grey, least: number, most: number, part: number): Shift[] {
  const size = (length: number) => 2 ** Math.ceil(Math.log2(length)), width = size(a.width + b.width), height = size(a.height + b.height), real = new Float64Array(width * height), imaginary = new Float64Array(width * height);
  const middle = ({ data }: Grey) => data.reduce((sum, value) => sum + value, 0) / data.length, [ma, mb] = [middle(a), middle(b)];
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) real[y * width + x] = a.data[y * a.width + x] - ma;
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) imaginary[y * width + x] = b.data[y * b.width + x] - mb;
  transform(real, imaginary, width, 1, Math.max(a.height, b.height), width, false); transform(real, imaginary, height, width, width, 1, false);
  // The two were transformed as one, and are taken apart while they are multiplied.
  const toReal = new Float64Array(real.length), toImaginary = new Float64Array(real.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, j = (height - y) % height * width + (width - x) % width, ar = (real[i] + real[j]) / 2, ai = (imaginary[i] - imaginary[j]) / 2, br = (imaginary[i] + imaginary[j]) / 2, bi = (real[j] - real[i]) / 2;
    toReal[i] = ar * br + ai * bi; toImaginary[i] = ai * br - ar * bi;
  }
  transform(toReal, toImaginary, height, width, width, 1, true); transform(toReal, toImaginary, width, 1, height, width, true);
  const sumA = areas(a), sumB = areas(b), all = a.width * a.height, smaller = Math.min(all, b.width * b.height), wide = a.width + b.width + 1, values = new Float32Array(wide * (a.height + b.height + 1)).fill(-1);
  for (let dy = 1 - b.height; dy < a.height; dy++) for (let dx = 1 - b.width; dx < a.width; dx++) {
    const x0 = Math.max(0, dx), x1 = Math.min(a.width, b.width + dx), y0 = Math.max(0, dy), y1 = Math.min(a.height, b.height + dy), n = (x1 - x0) * (y1 - y0);
    if (n < smaller * most || n < all * part) continue;
    const [p, pp] = sumA(x0, y0, x1, y1), [q, qq] = sumB(x0 - dx, y0 - dy, x1 - dx, y1 - dy), together = toReal[(dy + height) % height * width + (dx + width) % width] / (width * height) + ma * q + mb * p - n * ma * mb;
    const spread = (pp / n - (p / n) ** 2) * (qq / n - (q / n) ** 2);
    values[(dy + b.height) * wide + dx + b.width] = spread > 1e-3 ? (together / n - p * q / n / n) / Math.sqrt(spread) : 0;
  }
  const found: Shift[] = [], beside = [-wide - 1, -wide, 1 - wide, -1, 1, wide - 1, wide, wide + 1];
  for (let at = wide; at < values.length - wide; at++) if (values[at] > least && beside.every((by) => values[at + by] <= values[at])) found.push({ dx: at % wide - b.width, dy: Math.floor(at / wide) - b.height, value: values[at] });
  return found.sort((one, other) => other.value - one.value);
}
