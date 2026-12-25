import type { Size } from './pixels';
import type { Box } from './sight';

/** The most regions beside each other. With more, each gets too small to compare. */
export const MOST = 12;
/** How large the regions are beside each other: each fills its place, or one pixel of each image is equally large. */
export const MEASURES = { size: 'Same size', scale: 'Same scale' } as const;
export type Measure = keyof typeof MEASURES;
/** How far a place was moved from its region, in pixels of its image, and how much it was enlarged. */
export interface Turn { x: number; y: number; zoom: number }
export const HOME: Readonly<Turn> = { x: 0, y: 0, zoom: 1 };
/** One image under its place: the image's size, and the region's box in its pixels. */
export interface Under { size: Size; box: Box }
/** The pixel of the image in the middle of its place, and pixels of the screen for one of the image. */
export interface Look { x: number; y: number; scale: number }

/** The share of its place that a region fills. A little of the image around it tells where it is from. */
const FILLS = 0.9;
/** How large one pixel gets at most, in pixels of the screen, and how far a small region can be enlarged in any case. */
const PIXEL = 16, TIMES = 4;

const fit = (what: { width: number; height: number }, place: Size) => Math.min(place.width / Math.max(1, what.width), place.height / Math.max(1, what.height));

/** Pixels of the screen for one of each image, before anything was enlarged. Undefined where there is no image. */
export function basesOf(all: ReadonlyArray<Under | undefined>, place: Size, measure: Measure): Array<number | undefined> {
  const fits = all.map((under) => under && fit(under.box, place) * FILLS);
  if (measure === 'size') return fits;
  const least = Math.min(...fits.filter((value) => value !== undefined));
  return fits.map((value) => value && least);
}
export const lookOf = ({ box }: Under, base: number, { x, y, zoom }: Turn): Look => ({ x: box.x + box.width / 2 + x, y: box.y + box.height / 2 + y, scale: base * zoom });
/** The part of the image in its place, as fractions of the image. It can go past the edges. */
export const viewOf = ({ size }: Under, { x, y, scale }: Look, place: Size): Box => ({ x: (x - place.width / scale / 2) / size.width, y: (y - place.height / scale / 2) / size.height, width: place.width / scale / size.width, height: place.height / scale / size.height });

/** Everything that one step of the hand needs. `at` is the place under the hand, and `alone` moves only that one. */
export interface Hand { all: ReadonlyArray<Under | undefined>; bases: ReadonlyArray<number | undefined>; place: Size; at: number; alone: boolean }

/**
 * Moves what is seen by pixels of the screen, all images alike. The middle of the place under the hand stays on its image;
 * the others follow it, also past their edges. So they are in step again when the hand comes back.
 */
export function moved(turns: readonly Turn[], by: { x: number; y: number }, { all, bases, at, alone }: Hand): Turn[] {
  const under = all[at], base = bases[at];
  if (!under || !base) return [...turns];
  const { x, y, scale } = lookOf(under, base, turns[at]), held = (now: number, step: number, side: number) => Math.max(0, Math.min(side, now + step / scale)) - now;
  const step = { x: held(x, by.x, under.size.width) * scale, y: held(y, by.y, under.size.height) * scale };
  return turns.map((turn, index) => { const own = bases[index]; return !own || (alone && index !== at) ? turn : { ...turn, x: turn.x + step.x / (own * turn.zoom), y: turn.y + step.y / (own * turn.zoom) }; });
}

/** Enlarges, all images alike. The point under the hand stays where it is, counted from the middle of the place. The image under the hand says where it ends. */
export function zoomed(turns: readonly Turn[], times: number, point: { x: number; y: number }, hand: Hand): Turn[] {
  const { all, bases, place, at, alone } = hand, under = all[at], base = bases[at];
  if (!under || !base) return [...turns];
  const now = base * turns[at].zoom, ratio = window.devicePixelRatio || 1, most = Math.max(PIXEL / ratio, base * TIMES), least = Math.min(base, fit(under.size, place));
  const next = Math.max(Math.min(least, now), Math.min(Math.max(most, now), now * times)), by = next / now;
  const larger = turns.map((turn, index) => {
    const own = bases[index];
    if (!own || (alone && index !== at)) return turn;
    const before = own * turn.zoom, after = before * by, shift = (from: number) => from / before - from / after;
    return { x: turn.x + shift(point.x), y: turn.y + shift(point.y), zoom: turn.zoom * by };
  });
  return moved(larger, { x: 0, y: 0 }, hand);
}

export interface Grid { columns: number; place: Size }
/** What the places need besides the images: the words below each, the gap between two, and the least size of an image. */
export interface Room { words: number; gap: number; least: Size }
/** Lays out the places so that the regions get as large as they can. `ratio` is the width of a usual region for its height. */
export function gridFor(count: number, ratio: number, area: Size, { words, gap, least }: Room): Grid {
  let best: (Grid & { shown: number }) | undefined;
  for (let columns = 1; columns <= Math.max(1, count); columns++) {
    const rows = Math.ceil(count / columns), width = Math.floor((area.width - gap * (columns - 1)) / columns), height = Math.floor((area.height - gap * (rows - 1)) / rows) - words;
    if (columns > 1 && width < least.width) break;
    // Too many for the height: they get the least height, and the tab scrolls.
    const place = { width: Math.max(1, width), height: Math.max(least.height, height) }, shown = Math.min(place.width / ratio, place.height) - (height < least.height ? 1e5 * rows : 0);
    if (!best || shown > best.shown) best = { columns, place, shown };
  }
  const { columns, place } = best!;
  return { columns, place };
}
/** The middle one of the shapes: one very wide region must not decide for all. */
export function usualRatio(all: ReadonlyArray<Under | undefined>): number {
  const ratios = all.flatMap((under) => (under ? [Math.max(1, under.box.width) / Math.max(1, under.box.height)] : [])).sort((a, b) => a - b);
  return ratios[ratios.length >> 1] ?? 1;
}
