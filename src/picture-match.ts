import type { Geometry, Point } from './types';
import { Difference, laid, type Axis, type Grey } from './picture-lay';
import { shifts, soft } from './picture-shift';

/** What is kept of a picture: its size in pixels and a small grey copy, of which one side is `SMALL` or less. */
export interface Seen { width: number; height: number; small: Grey }
/** A picture that is here: its size in pixels, and a grey copy that is fine enough to look for the small one in it. */
export interface Now { width: number; height: number; copy: Grey }

/** The longest side of the small copy that is kept, and of the copy that it is looked for in. */
export const SMALL = 160, FINE = 640;

/** Quarter turns to the right, after a mirror when `isMirrored`. */
interface Turn { quarters: 0 | 1 | 2 | 3; isMirrored: boolean }
/** Where an old picture is in a new one: turned, then for each axis scaled and moved, all in fractions of a picture. */
interface Placing { turn: Turn; x: Axis; y: Axis }

const TURNS: Turn[] = [false, true].flatMap((isMirrored) => ([0, 1, 2, 3] as const).map((quarters) => ({ quarters, isMirrored })));

function turnPoint({ x, y }: Point, { quarters, isMirrored }: Turn): Point {
  let u = isMirrored ? 1 - x : x, v = y;
  for (let turn = 0; turn < quarters; turn++) [u, v] = [1 - v, u];
  return { x: u, y: v };
}
function turned(picture: Grey, turn: Turn): Grey {
  if (!turn.quarters && !turn.isMirrored) return picture;
  const isOnSide = turn.quarters % 2 === 1, width = isOnSide ? picture.height : picture.width, height = isOnSide ? picture.width : picture.height, data = new Float32Array(picture.data.length);
  for (let row = 0; row < picture.height; row++) for (let column = 0; column < picture.width; column++) {
    const { x, y } = turnPoint({ x: (column + .5) / picture.width, y: (row + .5) / picture.height }, turn);
    data[Math.floor(y * height) * width + Math.floor(x * width)] = picture.data[row * picture.width + column];
  }
  return { width, height, data };
}
/** The points that say where a shape is. */
const corners = (shape: Geometry): Point[] => (shape.type === 'polygon' ? shape.points : [shape, { x: shape.x + shape.width, y: shape.y + shape.height }]);
const WHOLE: Placing = { turn: TURNS[0], x: { scale: 1, start: 0 }, y: { scale: 1, start: 0 } };

/** A picture tilted about its middle by some degrees. */
function tilted({ width, height, data }: Grey, degrees: number): Grey {
  const by = degrees * Math.PI / 180, cos = Math.cos(by), sin = Math.sin(by), to = new Float32Array(width * height), most = (value: number, size: number) => Math.max(0, Math.min(size - 1.001, value));
  if (width < 2 || height < 2) return { width, height, data };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x + .5 - width / 2, v = y + .5 - height / 2, s = most(u * cos - v * sin + width / 2 - .5, width), t = most(u * sin + v * cos + height / 2 - .5, height), i = Math.floor(s), j = Math.floor(t), p = s - i, q = t - j, at = j * width + i;
    to[y * width + x] = (data[at] * (1 - p) + data[at + 1] * p) * (1 - q) + (data[at + width] * (1 - p) + data[at + width + 1] * p) * q;
  }
  return { width, height, data: to };
}

/** Where the new picture begins on the old one, in points of the small copy, and its pixels for each old one. */
interface Place { turn: Turn; scale: number; /** How much more it was made higher than wider. */ stretch?: number; dx: number; dy: number }
/** Two pictures laid over each other. */
class Search {
  private readonly turns = new Map<Turn, { sharp: Grey; soft: Grey }>();
  /** A copy that is only fine enough to find a place between two points. */
  readonly quick: Grey;
  constructor(readonly old: Seen, readonly now: Now) { const { copy } = now, by = Math.min(1, 2 * SMALL / Math.max(copy.width, copy.height)); this.quick = by < 1 ? laid(copy, Math.max(1, Math.round(copy.width * by)), Math.max(1, Math.round(copy.height * by))) : copy; }

  /** The small copy, turned. */
  before(turn: Turn): { sharp: Grey; soft: Grey } {
    let made = this.turns.get(turn);
    if (!made) { const sharp = turned(this.old.small, turn); this.turns.set(turn, made = { sharp, soft: soft(sharp) }); }
    return made;
  }
  /** The sides of the old picture in pixels, when it is turned. */
  sides({ quarters }: Turn): [number, number] { const { width, height } = this.old; return quarters % 2 ? [height, width] : [width, height]; }
  /** The scales at which the old picture is as large as the new one: none, or one, when it was not stretched by much. */
  fit(turn: Turn): number[] { const [width, height] = this.sides(turn), a = this.now.width / width, b = this.now.height / height; return Math.abs(a / b - 1) < .02 ? [Math.sqrt(a * b)] : []; }

  /** The places at one turn and scale where the pictures are alike. */
  places(turn: Turn, scale: number): Array<Place & { value: number }> {
    const { sharp, soft: before } = this.before(turn), density = sharp.width / this.sides(turn)[0] / scale, [width, height] = [this.now.width, this.now.height].map((side) => Math.round(side * density));
    if (Math.min(width, height) < 8 || Math.max(width, height) > FAR_LARGER * SMALL) return [];
    return shifts(before, soft(laid(this.now.copy, width, height)), LEAST, MOST_OF, PART).map((shift) => ({ turn, scale, ...shift }));
  }
  /** Where the old picture is in the new one at a place. */
  placing({ turn, scale, stretch = 1, dx, dy }: Place): Placing {
    const [width, height] = this.sides(turn), { sharp } = this.before(turn), axis = (side: number, size: number, points: number, begin: number, by: number): Axis => ({ scale: side * by / size, start: -begin * side / points * by / size });
    return { turn, x: axis(width, this.now.width, sharp.width, dx, scale), y: axis(height, this.now.height, sharp.height, dy, scale * stretch) };
  }
  at({ turn, x, y }: Placing, copy = this.now.copy): Difference { const { sharp } = this.before(turn); return new Difference(sharp, laid(copy, sharp.width, sharp.height, x, y)); }
  /** The best place between the points near one, and how alike the pictures are there. */
  nearest(from: Place, copy = this.quick): { place: Place; value: number } {
    let best = { place: from, value: this.at(this.placing(from), copy).value };
    for (const by of [.5, .25, .1]) for (const [x, y] of [[1, 0], [0, 1]]) for (const way of [1, -1]) {
      let isBetter = false;
      for (let steps = 0; steps < 4; steps++) { const place = { ...best.place, dx: best.place.dx + x * way * by, dy: best.place.dy + y * way * by }, { value } = this.at(this.placing(place), copy); if (value <= best.value) break; best = { place, value }; isBetter = true; }
      if (isBetter) break;
    }
    return best;
  }
  /** Whether a place is the one where nothing was turned, cut or added, but for a part of a point. */
  isHere({ turn, scale, stretch = 1, dx, dy }: Place): boolean {
    const [width, height] = this.sides(turn), { sharp } = this.before(turn);
    const isAll = (begin: number, points: number, side: number, size: number) => { const point = side / points; return Math.abs(begin * point) < .8 * point && Math.abs(side - size / scale) < .8 * point; };
    return !turn.quarters && !turn.isMirrored && isAll(dx, sharp.width, width, this.now.width) && isAll(dy, sharp.height, height, this.now.height / stretch);
  }
}
/** A new picture that is so many times larger than the old one in it is not looked at. */
const FAR_LARGER = 3;
/** The smaller of two pictures must lie on the other for this part of it, and on this part of the old one. */
const MOST_OF = .7, PART = .15;

/** From here two pictures are the same one on the whole. */
const SURE = .9;
/** From here too, when no part of them is far apart, or most parts are not. Small bright points, such as stars, come out a little other each time. */
const LIKELY = .6;
/** Grey values that the same part can differ by in the small copy: under a region, and anywhere in a picture. */
const AGREE = 12, ALL_AGREE = 14;
/** Two places that are alike by less than this are equally good. */
const EQUAL = .02;
/** Grey values, for all of a picture, that come and go when it is saved again. */
const NOISE = .2;
/** The places that are tried at one turn and size, and how alike the pictures must be there. */
const FIRST = 3, LEAST = .5;
/** A whole picture that spreads less than this is empty. A dark one with little in it is not. Two empty ones are the same when they are nearer to each other than `FAR`. */
const EMPTY = .5, FAR = 70;
/** Cells on each side of a picture. When this part of those with something in them agrees, it is the same picture with something new on it. */
const CELLS = 6, MOST_CELLS = .5;
/** Sizes and degrees by which a picture is changed, to see if it fits better so. */
const SIZES = [.94, .97, .985, 1.015, 1.03, 1.06], STRETCHES = [.97, .985, 1.015, 1.03], TILTS = [-4, -2.5, -1.2, 1.2, 2.5, 4];

/**
 * Whether each of the regions `shapes` is known to mark the same part still. Looks for a place where the old picture fits
 * better than where it was: turned by quarters, mirrored, cut at its sides, with a margin added, made larger or tilted.
 * It does not say where: on a page that repeats, a wrong place can fit as well as the right one.
 * `pause` is awaited between parts of the work, so that nothing else has to wait for long.
 */
export async function judge(old: Seen, now: Now, shapes: Geometry[], pause: () => Promise<void> = async () => undefined): Promise<boolean[]> {
  const search = new Search(old, now), whole = search.at(WHOLE), { sharp } = search.before(TURNS[0]);
  const agrees = (shape: Geometry): boolean => {
    const points = corners(shape), xs = points.map(({ x }) => x * sharp.width), ys = points.map(({ y }) => y * sharp.height);
    return whole.worst({ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }) <= AGREE;
  };
  const stays = () => shapes.map(agrees), unknown = () => shapes.map(() => false);
  if (whole.spread.every((one) => one < EMPTY)) return whole.apart < FAR ? stays() : unknown();
  const [wide, high] = [now.width / old.width, now.height / old.height], isSized = Math.abs(now.width - old.width * high) < 1.5 || Math.abs(now.height - old.height * wide) < 1.5;
  if (whole.value > .9998 && isSized) return stays();

  const like = Math.abs(whole.value), doCellsAgree = () => {
    const cells = Array.from({ length: CELLS * CELLS }, (_, index) => ({ type: 'rect' as const, x: (index % CELLS) / CELLS, y: Math.floor(index / CELLS) / CELLS, width: 1 / CELLS, height: 1 / CELLS })).filter((cell) => whole.hasDetail(cell));
    return cells.length > 2 && cells.filter(agrees).length >= cells.length * MOST_CELLS;
  };
  if (!(like > SURE || (isSized && whole.value > LIKELY && (whole.worst() <= ALL_AGREE || doCellsAgree())))) return unknown();

  // A negative is the same picture only when it is at no other place as it was: a chessboard, mirrored, is its own negative.
  // In a soft picture nearly everything is alike, so what still differs is compared too.
  // Every other place is found between the points too, so this one is moved by a part of a point as well.
  const from: Place = { turn: TURNS[0], scale: wide, stretch: high / wide, dx: 0, dy: 0 }, here = search.nearest(from);
  const held = whole.value > 0 ? Math.max(like, search.isHere(here.place) ? here.value : 0) : SURE, left = (value: number) => whole.spread[0] * Math.sqrt(1 - value ** 2);
  const isBetter = (value: number) => (value > held + .003 || 1 - value < (1 - held) / 2) && left(held) - left(value) > NOISE;
  // With other sides it was stretched, or cut. A page of lines can be both, and then neither is certain.
  const isAsGood = (value: number) => isBetter(value) || (!isSized && value > held - EQUAL);
  // When all of it agrees at the same shape, a cut or a turn would have been seen, but for a turn of a picture that is nearly the same then.
  const isAll = isSized && whole.value > 0 && whole.worst() <= ALL_AGREE;
  let best: { place: Place; value: number } | undefined;
  for (const turn of TURNS) for (const scale of new Set([...isAll ? [] : [1], ...search.fit(turn)])) {
    for (const one of isAll ? [{ turn, scale, dx: 0, dy: 0, value: 1 }] : search.places(turn, scale).slice(0, FIRST)) {
      if (one.value < (best?.value ?? 0) - .25) break;
      const found = search.nearest(one);
      if (found.value > (best?.value ?? 0)) best = found;
    }
    await pause();
  }
  // Paper with lines looks nearly the same upside down. A page that was really turned fits much better so.
  if (best && (isAll ? 1 - best.value < (1 - held) / 2 && isBetter(best.value) : isAsGood(best.value)) && !search.isHere(best.place)) return unknown();

  // Or was it made a little larger about its middle, stretched or tilted?
  const more = (side: number, size: number, points: number, scale: number) => (size / from.scale - size / scale) / 2 * points / side;
  const sized = (by: number, stretch: number): Place => { const scale = from.scale * by; return { ...from, scale, stretch, dx: more(old.width, now.width, sharp.width, scale), dy: more(old.height, now.height, sharp.height, scale * stretch) }; };
  for (const place of [...SIZES.map((by) => sized(by, 1)), ...STRETCHES.map((by) => sized(1, by))]) { if (isBetter(search.nearest(place).value)) return unknown(); await pause(); }
  for (const tilt of TILTS) { if (isBetter(search.nearest(from, tilted(search.quick, tilt)).value)) return unknown(); await pause(); }
  return stays();
}
