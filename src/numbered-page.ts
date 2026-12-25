import { cropBox, handlePoints } from './geometry';
import { cutWords, lettersOf, piecesOf } from './legend-words';
import { placeMarks, type Mark } from './numbered-marks';
import type { Size } from './pixels';
import type { Geometry } from './types';

/** The longest side of the image in the picture, and its most pixels: about 300 dots per inch on a sheet of A4. A small image is drawn larger, so that the letters beside it are sharp. */
const LONGEST = 3500, POINTS = 9e6, LEAST = 1600;
/** The most that all of the picture can be. More than this is not opened by some phones. */
const PAGE = 16e6, HIGHEST = 16000;
/** A narrower page than this has letters that nobody can read. */
const NARROWEST = 1000;
/** So many letters stand beside each other on a page. On a sheet of A4 they are then as large as in a book. */
const LETTERS = 62;
/** A region with no longer side than this part of the image is too small to be seen in it, and is shown large in the legend. */
const TINY = 0.1;
/** More regions than this are no picture that a person can read. */
export const MOST = 400;
/** With more regions than this the columns are narrower and the parts that are shown large are smaller, so that the page does not become a strip. The letters are smaller too, and of each text there is half as much. */
const MANY = 24;
/** Letters of the start of a text. */
export const START = 240;

/** One for each region, in turn, so that two outlines that cross can be told apart. White can be read on each, and without colours the numbers are enough. */
const COLOURS = ['#0b57a4', '#b3261e', '#17693a', '#7a3a9e', '#8a4600', '#00626e', '#a01a58'];
const colourOf = (i: number) => COLOURS[i % COLOURS.length];
const INK = '#1a1a1a', FAINT = '#555555', PAPER = '#ffffff', LINES = '#c8c8c8';

export interface Entry { key: string; title: string; words: string; geometry: Geometry }
/** `words`: how many letters of each text. */
export interface PageWish { image: Size; title: string; from: string; entries: readonly Entry[]; words: number }
/** How wide a text is. */
export type Measure = (text: string, size: number, isBold: boolean) => number;

interface Box { x: number; y: number; width: number; height: number }
interface Line { text: string; x: number; y: number; size: number; isBold: boolean; colour: string; isRight: boolean }
interface Badge { x: number; y: number; text: string; colour: string }
/** Everything that is drawn, and where. All of it is in units of the page, which has `scale` pixels for each. */
export interface Page {
  width: number; height: number; scale: number; em: number; image: Box; lines: Line[]; badges: Badge[];
  marks: Array<Mark & { colour: string; corners: Array<{ x: number; y: number }>; text: string }>;
  /** The regions that are shown large, and the part of the image for each, in fractions. */
  close: Array<Box & { key: string; part: Box; colour: string }>;
  /** The keys of the regions whose text is not there as a whole. */
  cut: string[];
  /** There is room for the names only. */
  hasNoTexts: boolean;
}

const isFromRight = (text: string) => /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(text);
/** A text in lines that are no wider than `width`. */
export function wrap(text: string, width: number, wide: (text: string) => number): string[] {
  return text.split('\n').flatMap((given) => {
    const lines: string[] = []; let line = '';
    const add = (piece: string) => { if (line && wide((line + piece).trimEnd()) > width) { lines.push(line.trimEnd()); line = piece.trimStart(); } else line += piece; };
    for (const piece of piecesOf(given)) { if (wide(piece.trimEnd()) <= width) add(piece); else for (const letter of lettersOf(piece)) add(letter); }
    return [...lines, line.trimEnd()];
  });
}

/** How large the image is drawn. */
export function drawnSize({ width, height }: Size): Size {
  const long = Math.max(width, height), most = Math.min(LONGEST / long, Math.sqrt(POINTS / (width * height))), scale = Math.min(most, Math.max(1, LEAST / long));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
export const isTiny = (geometry: Geometry, { width, height }: Size): boolean => { const box = cropBox(geometry, width, height); return Math.max(box.width, box.height) < TINY * Math.max(width, height); };

/** One region in the legend, laid out from its own top left corner. */
interface Block { height: number; put(x: number, y: number): void }

function layOut(wish: PageWish, words: number, isBeside: boolean, measure: Measure, isTight = false): Page {
  const isLarge = (geometry: Geometry) => !isTight && isTiny(geometry, wish.image);
  const { entries, image, title, from } = wish, drawn = drawnSize(image), side = isBeside ? Math.round(drawn.height * 0.5) : 0;
  const inner = isBeside ? drawn.width + side : Math.max(drawn.width, Math.round(drawn.height * 0.62)), isMany = entries.length > MANY, em = inner / (isMany ? 1.5 * LETTERS : LETTERS), pad = 1.6 * em, width = inner + 2 * pad + (isBeside ? pad : 0);
  const page: Page = { width, height: 0, scale: 1, em, image: { x: 0, y: 0, ...drawn }, lines: [], badges: [], marks: [], close: [], cut: [], hasNoTexts: false };
  const leading = 1.42, write = (text: string, x: number, y: number, room: number, size: number, isBold: boolean, colour: string) => {
    let at = y; for (const line of wrap(text, room, (part) => measure(part, size, isBold))) {
      const isRight = isFromRight(line);
      // An empty line between two paragraphs is half as high.
      if (line) page.lines.push({ text: line, x: isRight ? x + room : x, y: at + size * 1.05, size, isBold, colour, isRight }); at += size * leading * (line ? 1 : 0.5);
    } return at;
  };
  let y = pad;
  if (title.trim()) y = write(title.trim(), pad, y, width - 2 * pad, 1.45 * em, true, INK) + 0.5 * em;
  page.image = { ...page.image, x: isBeside ? pad : (width - drawn.width) / 2, y };

  const isShort = !entries.some((entry) => (words && entry.words) || isLarge(entry.geometry)), columns = isBeside ? 1 : Math.min(entries.length, isMany ? 4 : isShort ? 3 : 2) || 1, gap = 2 * em, column = isBeside ? side : (width - 2 * pad - gap * (columns - 1)) / columns;
  const left = 2.5 * em, room = column - left, texts = entries.map((entry) => (words ? cutWords(entry.words, words) : { text: '', isCut: false }));
  page.cut = entries.filter((entry, i) => (words > 0 ? texts[i].isCut : wish.words > 0 && !!entry.words)).map(({ key }) => key); page.hasNoTexts = !words && page.cut.length > 0;
  const blocks = entries.map((entry, i): Block => {
    const { text } = texts[i], part = isLarge(entry.geometry) ? cropBox(entry.geometry) : undefined;
    // No more than four times as large as it is: larger shows only squares.
    const own = part && { width: part.width * image.width, height: part.height * image.height }, zoom = own && Math.min(room / own.width, ((isMany ? 4 : 8) * em) / own.height, 4 * Math.max(1, drawn.width / image.width)), shown = own && zoom && { width: own.width * zoom, height: own.height * zoom };
    const put = (x: number, top: number) => {
      const first = page.lines.length;
      page.badges.push({ x: x + em, y: top + 0.78 * em, text: String(i + 1), colour: colourOf(i) });
      let at = write(entry.title, x + left, top, room, 1.06 * em, true, INK);
      if (part && shown) { page.close.push({ key: entry.key, x: x + left, y: at + 0.25 * em, ...shown, part, colour: colourOf(i) }); at += shown.height + 0.6 * em; }
      if (text) at = write(text, x + left, at + 0.1 * em, room, em, false, INK);
      // Words that go from right to left share one edge. It is as near to their number as the longest line lets it be: at the far end of a wide column nobody sees which number they belong to.
      const rights = page.lines.slice(first).filter(({ isRight }) => isRight), edge = Math.min(room, Math.max(0, ...rights.map((line) => measure(line.text, line.size, line.isBold))));
      for (const line of rights) line.x = x + left + edge;
      return at - top;
    };
    // Laid out once to know its height, and taken out again.
    const had = [page.lines.length, page.badges.length, page.close.length], height = Math.max(1.7 * em, put(0, 0)); [page.lines, page.badges, page.close].forEach((list, n) => { list.length = had[n]; });
    return { height: height + 0.75 * em, put };
  });
  const top = isBeside ? y : y + drawn.height + 1.4 * em;
  /** How many columns it takes when none is higher than `most`. */
  const needed = (most: number) => { let count = 1, high = 0; for (const { height } of blocks) { if (high && high + height > most) { count++; high = 0; } high += height; } return count; };
  let low = Math.max(0, ...blocks.map(({ height }) => height)), high = blocks.reduce((sum, { height }) => sum + height, 0);
  while (high - low > 1) { const middle = (low + high) / 2; if (needed(middle) <= columns) high = middle; else low = middle; }
  let nth = 0, at = 0, bottom = top;
  for (const block of blocks) { if (at && at + block.height > high + 0.5) { nth++; at = 0; } block.put((isBeside ? pad + drawn.width + pad : pad) + nth * (column + gap), top + at); at += block.height; bottom = Math.max(bottom, top + at); }
  bottom = isBeside ? Math.max(bottom, y + drawn.height + em) : bottom;
  if (from.trim()) bottom = write(from.trim(), pad, bottom + 0.2 * em, width - 2 * pad, 0.82 * em, false, FAINT);
  page.height = bottom + pad * 0.8;
  return page;
}

/** Puts the numbers on the image. */
function mark(page: Page, { entries }: PageWish): Page {
  const { image: { x, y, width, height }, em } = page;
  page.marks = placeMarks(entries.map(({ geometry }) => geometry), { width, height }, 0.95 * em).map((at, i) => ({ x: x + at.x, y: y + at.y, ...(at.to ? { to: { x: x + at.to.x, y: y + at.to.y } } : {}), colour: colourOf(i), text: String(i + 1), corners: handlePoints(entries[i].geometry).map((point) => ({ x: x + point.x * width, y: y + point.y * height })) }));
  return page;
}

/** The picture: the image with a number on each region, and what each number means below it, or beside a tall image when there is room. Undefined when there are more regions than one picture can hold. */
export function pageOf(wish: PageWish, measure: Measure): Page | undefined {
  if (wish.entries.length > MOST) return undefined;
  const { width, height } = wish.image, longest = Math.max(0, ...wish.entries.map(({ words }) => words.length));
  const fit = (words: number, isTight = false): Page | undefined => {
    let page: Page | undefined;
    if (width < 0.8 * height) { const beside = layOut(wish, words, true, measure, isTight); if (beside.height <= beside.image.y + beside.image.height + 6 * beside.em) page = beside; }
    page ??= layOut(wish, words, false, measure, isTight);
    page.scale = Math.min(1, Math.sqrt(PAGE / (page.width * page.height)), HIGHEST / page.height);
    return page.width * page.scale >= Math.min(NARROWEST, page.width) ? mark(page, wish) : undefined;
  };
  const wished = wish.words === START && wish.entries.length > MANY ? START / 2 : wish.words;
  for (let words = Math.min(wished, longest); ; words = words > 20 ? Math.floor(words / 2) : 0) {
    const page = fit(words); if (page) return page;
    // With names alone it is still too long: then small regions are not shown large.
    if (!words) return fit(0, true);
  }
}

/** What is drawn into the page: the whole image, and the parts that are shown large. */
export interface Pictures { whole: CanvasImageSource; close: ReadonlyMap<string, CanvasImageSource> }
export const fontOf = (size: number, isBold: boolean) => `${isBold ? '600' : '400'} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif`;

export function paint(canvas: HTMLCanvasElement, page: Page, { whole, close }: Pictures): void {
  canvas.width = Math.round(page.width * page.scale); canvas.height = Math.round(page.height * page.scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This device could not make a drawing area.');
  const { em, image } = page, thin = 0.13 * em;
  // Paper, also in a dark theme and under an image that is clear in parts.
  context.fillStyle = PAPER; context.fillRect(0, 0, canvas.width, canvas.height); context.scale(page.scale, page.scale);
  context.imageSmoothingQuality = 'high'; context.lineJoin = 'round'; context.drawImage(whole, image.x, image.y, image.width, image.height);
  context.strokeStyle = LINES; context.lineWidth = thin / 2; context.strokeRect(image.x, image.y, image.width, image.height);
  /** A line in its colour with white on both sides: it is seen on a dark and on a light image. */
  const stroke = (colour: string, wide: number) => { context.strokeStyle = PAPER; context.lineWidth = wide * 2.2; context.stroke(); context.strokeStyle = colour; context.lineWidth = wide; context.stroke(); };
  const badge = ({ x, y, text, colour }: Badge) => {
    context.beginPath(); context.arc(x, y, 0.95 * em, 0, 2 * Math.PI); context.fillStyle = PAPER; context.fill(); context.beginPath(); context.arc(x, y, 0.84 * em, 0, 2 * Math.PI); context.fillStyle = colour; context.fill();
    const size = (text.length > 2 ? 0.75 : 1) * em; context.font = fontOf(size, true); context.fillStyle = PAPER; context.textAlign = 'center'; context.direction = 'ltr'; context.fillText(text, x, y + size * 0.355);
  };
  context.save(); context.beginPath(); context.rect(image.x, image.y, image.width, image.height); context.clip();
  for (const { corners, colour } of page.marks) { context.beginPath(); corners.forEach(({ x, y }) => context.lineTo(x, y)); context.closePath(); stroke(colour, thin); }
  for (const { to, x, y, colour } of page.marks) if (to) { context.beginPath(); context.moveTo(x, y); context.lineTo(to.x, to.y); stroke(colour, thin * 0.8); }
  context.restore();
  for (const mark of page.marks) badge(mark);
  for (const { key, x, y, width, height, colour } of page.close) { const part = close.get(key); if (!part) continue; context.drawImage(part, x, y, width, height); context.strokeStyle = colour; context.lineWidth = thin; context.strokeRect(x, y, width, height); }
  for (const one of page.badges) badge(one);
  for (const { text, x, y, size, isBold, colour, isRight } of page.lines) { context.font = fontOf(size, isBold); context.fillStyle = colour; context.direction = isRight ? 'rtl' : 'ltr'; context.textAlign = isRight ? 'right' : 'left'; context.fillText(text, x, y); }
}

/** The same in words, for a mail beside the picture or for a reader who cannot see it. */
export function legendText({ title, from, entries, words }: PageWish): string {
  const parts = entries.map((entry, i) => [`${i + 1}. ${entry.title}`, words ? cutWords(entry.words, words).text : ''].filter(Boolean).join('\n'));
  return `${[title.trim(), ...parts, from.trim()].filter(Boolean).join('\n\n')}\n`;
}
