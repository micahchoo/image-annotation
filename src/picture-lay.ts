/** A picture as grey values from 0 to 255, row by row. */
export interface Grey { width: number; height: number; data: Float32Array }
/** Where a picture lies along one side, in fractions of the other: a point `p` of the one is at `p * scale + start` of the other. */
export interface Axis { scale: number; start: number }

/** What each of `count` points covers of a side of `size` points, as pairs of a point and its part. Nothing for a point that lies outside, also in part. */
function covers(count: number, { scale, start }: Axis, size: number): Array<number[] | undefined> {
  const step = scale * size / count, from = start * size, reach = Math.max(1, step) / 2, over = .02 * step;
  return Array.from({ length: count }, (_, index) => {
    if (from + index * step < -over || from + (index + 1) * step > size + over) return undefined;
    const middle = from + (index + .5) * step, low = middle - reach, high = middle + reach, parts: number[] = [];
    for (let at = Math.floor(low); at < high; at++) { const part = Math.min(at + 1, high) - Math.max(at, low); if (part > 1e-6) parts.push(Math.max(0, Math.min(size - 1, at)), part / (2 * reach)); }
    return parts;
  });
}
const ALL: Axis = { scale: 1, start: 0 };

/** A picture on the points of another one, and which of those points it covers. */
interface Laid extends Grey { x0: number; x1: number; y0: number; y1: number }
/**
 * Lays a fine picture on `width` × `height` points, each the mean of exactly what it covers. A thin line gives another
 * value when it lies between two points, so pictures are never compared at a place that was rounded to a point.
 */
export function laid(fine: Grey, width: number, height: number, x: Axis = ALL, y: Axis = ALL): Laid {
  const across = covers(width, x, fine.width), down = covers(height, y, fine.height), data = new Float32Array(width * height), rows = new Map<number, Float32Array>();
  const [x0, y0] = [across, down].map((side) => Math.max(0, side.findIndex(Boolean))), [x1, y1] = [across, down].map((side) => side.findLastIndex(Boolean) + 1);
  const row = (at: number): Float32Array => {
    let made = rows.get(at);
    if (made) return made;
    rows.set(at, made = new Float32Array(width));
    for (let i = x0; i < x1; i++) { const parts = across[i]!; let sum = 0; for (let k = 0; k < parts.length; k += 2) sum += fine.data[at * fine.width + parts[k]] * parts[k + 1]; made[i] = sum; }
    return made;
  };
  for (let j = y0; j < y1; j++) { const parts = down[j]!; for (let k = 0; k < parts.length; k += 2) { const from = row(parts[k]); for (let i = x0; i < x1; i++) data[j * width + i] += from[i] * parts[k + 1]; } }
  return { width, height, data, x0, x1, y0, y1 };
}

/** The side of the square parts that are compared, and the points from one to the next. */
const PART = 6, STEP = 2;
/** How much further apart than its sharpness explains a plain part must be to count as much. */
const PLAIN = .4;
/** Grey values by which a part spreads when there is something in it. */
const DETAIL = 4;

/** What differs between a small picture and another one that was laid on its points, when a change of light is left out. */
export class Difference {
  /** How alike the two are on the whole, from -1 to 1. Zero when one of them is flat. */
  readonly value: number;
  /** How far the grey values of the two spread, and how far their means are from each other, before the light is left out. */
  readonly spread: [number, number];
  readonly apart: number;
  private readonly pairs: [Float32Array, Float32Array];
  private made?: Float64Array;

  constructor(small: Grey, private readonly other: Laid) {
    const { x0, x1, y0, y1, width } = other, count = Math.max(0, x1 - x0) * Math.max(0, y1 - y0), was = new Float32Array(count), is = new Float32Array(count);
    for (let y = y0, at = 0; y < y1; y++) for (let x = x0; x < x1; x++, at++) { was[at] = small.data[y * width + x]; is[at] = other.data[y * width + x]; }
    let a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (let at = 0; at < count; at++) { const p = was[at], q = is[at]; a += p; b += q; aa += p * p; bb += q * q; ab += p * q; }
    const n = Math.max(1, count), va = Math.max(0, aa / n - (a / n) ** 2), vb = Math.max(0, bb / n - (b / n) ** 2);
    this.value = va > 1e-3 && vb > 1e-3 ? (ab / n - (a / n) * (b / n)) / Math.sqrt(va * vb) : 0;
    this.spread = [Math.sqrt(va), Math.sqrt(vb)]; this.apart = Math.abs(a - b) / n;
    this.pairs = [was, is];
  }
  /** Made when it is first asked for: most places are left for another one before that. */
  private get sums(): Float64Array { return this.made ??= this.summed(this.pairs[0], inTheLightOf(...this.pairs)); }

  /** The parts of the picture up to each point, summed: five values for a point, so that any part is found with four of them. */
  private summed(was: Float32Array, is: Float32Array): Float64Array {
    const { x0, x1, y0, y1 } = this.other, wide = x1 - x0, high = y1 - y0, line = (wide + 1) * 5, sums = new Float64Array(line * (high + 1)), run = new Float64Array(5);
    for (let y = 0, at = 0; y < high; y++) {
      run.fill(0);
      for (let x = 0; x < wide; x++, at++) {
        const p = was[at], q = is[at], to = (y + 1) * line + (x + 1) * 5;
        run[0] += p; run[1] += q; run[2] += p * p; run[3] += q * q; run[4] += p * q;
        for (let k = 0; k < 5; k++) sums[to + k] = sums[to - line + k] + run[k];
      }
    }
    return sums;
  }

  /** Whether there is something to compare in a part of the small picture, given in fractions. */
  hasDetail({ x, y, width, height }: { x: number; y: number; width: number; height: number }): boolean {
    const { x0, x1, y0, y1 } = this.other, line = (x1 - x0 + 1) * 5, along = (part: number, size: number, first: number, end: number) => Math.max(0, Math.min(end - first, Math.round(part * size) - first));
    const left = along(x, this.other.width, x0, x1), right = along(x + width, this.other.width, x0, x1), top = along(y, this.other.height, y0, y1), bottom = along(y + height, this.other.height, y0, y1), n = (right - left) * (bottom - top);
    const sum = (k: number) => (this.sums[bottom * line + right * 5 + k] - this.sums[top * line + right * 5 + k] - this.sums[bottom * line + left * 5 + k] + this.sums[top * line + left * 5 + k]) / n;
    return n > 0 && sum(2) - sum(0) ** 2 >= DETAIL ** 2;
  }

  /**
   * How far the two are apart in the part where they differ most, in grey values, between two points of the small
   * picture. A sharp part may differ a little more: the small copy is not exact there.
   */
  worst(from = { x: 0, y: 0 }, to = { x: this.other.width, y: this.other.height }): number {
    const { x0, x1, y0, y1 } = this.other, line = (x1 - x0 + 1) * 5;
    const range = (low: number, high: number, first: number, end: number): [number, number] => {
      let a = Math.max(first, Math.min(end, Math.floor(low))), b = Math.min(end, Math.max(first, Math.ceil(high)));
      while (b - a < PART && (a > first || b < end)) { if (a > first) a--; if (b - a < PART && b < end) b++; }
      return [a - first, b - first];
    };
    const [left, right] = range(from.x, to.x, x0, x1), [top, bottom] = range(from.y, to.y, y0, y1), wide = Math.min(PART, right - left), high = Math.min(PART, bottom - top), n = wide * high;
    if (n <= 0) return 0;
    const { sums } = this;
    let most = 0;
    for (let y = top; ; y = Math.min(y + STEP, bottom - high)) {
      for (let x = left; ; x = Math.min(x + STEP, right - wide)) {
        const a = y * line + x * 5, b = a + wide * 5, c = a + high * line, d = c + wide * 5, sum = (k: number) => (sums[d + k] - sums[b + k] - sums[c + k] + sums[a + k]) / n;
        const p = sum(0), q = sum(1), va = Math.max(0, sum(2) - p * p), vb = Math.max(0, sum(3) - q * q), off = Math.sqrt(Math.max(0, va + vb - 2 * (sum(4) - p * q)));
        most = Math.max(most, off / Math.sqrt(1 + (va + vb) / 5000), PLAIN * Math.abs(p - q));
        if (x >= right - wide) break;
      }
      if (y >= bottom - high) break;
    }
    return most;
  }
}

/** The grey values `is` as they would be in the light of `was`: a line through most of the pairs, bent where many of them ask for it. */
function inTheLightOf(was: Float32Array, is: Float32Array): Float32Array {
  const count = was.length;
  let gain = 1, lift = 0, limit = Infinity;
  for (let turn = 0; turn < 4; turn++) {
    let n = 0, a = 0, b = 0, bb = 0, ab = 0;
    for (let at = 0; at < count; at++) { const p = was[at], q = is[at]; if (Math.abs(p - gain * q - lift) > limit) continue; n++; a += p; b += q; bb += q * q; ab += p * q; }
    if (n < count * .1 || !n) break;
    const spread = bb / n - (b / n) ** 2;
    gain = spread > 1 ? (ab / n - a * b / n / n) / spread : 1; lift = a / n - gain * b / n;
    const far: number[] = [];
    for (let at = 0; at < count; at += 7) far.push(Math.abs(was[at] - gain * is[at] - lift));
    limit = Math.max(4, 2.5 * far.sort((x, y) => x - y)[Math.floor(far.length * .7)]);
  }
  const BINS = 16, bend = new Float64Array(BINS), many = new Float64Array(BINS), to = new Float32Array(count);
  for (let at = 0; at < count; at++) { const off = was[at] - gain * is[at] - lift, bin = Math.max(0, Math.min(BINS - 1, Math.floor(is[at] / 256 * BINS))); if (Math.abs(off) <= 2 * limit) { bend[bin] += off; many[bin]++; } }
  for (let bin = 0; bin < BINS; bin++) bend[bin] = many[bin] > count * .02 ? bend[bin] / many[bin] : 0;
  for (let at = 0; at < count; at++) {
    const place = Math.max(0, Math.min(BINS - 1.001, is[at] / 256 * BINS - .5)), low = Math.floor(place), part = place - low;
    to[at] = gain * is[at] + lift + bend[low] * (1 - part) + bend[low + 1] * part;
  }
  return to;
}
