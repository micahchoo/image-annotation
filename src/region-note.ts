import type { BrokenRegion, Geometry, ImageRef, Region } from './types';
import { geometryIsUsable } from './geometry';

/** The language of the crop block, and the property names of a region note. Changing one orphans every note. */
export const CROP_LANGUAGE = 'image-region';
const P = { id: 'region_id', image: 'image', source: 'source', url: 'source_url', shape: 'shape' } as const;

const number = (value: number) => String(Number(value.toFixed(4)));

/** `rect x y width height` or `polygon x,y x,y …`, in fractions of the image, to four decimals. */
export function formatShape(geometry: Geometry): string {
  if (geometry.type === 'polygon') return `polygon ${geometry.points.map((p) => `${number(p.x)},${number(p.y)}`).join(' ')}`;
  const x = Number(geometry.x.toFixed(4)), y = Number(geometry.y.toFixed(4));
  // Rounding both ends up could push the far edge past the image; take the difference from the edge.
  const width = Math.min(Number(geometry.width.toFixed(4)), Number((1 - x).toFixed(4)));
  const height = Math.min(Number(geometry.height.toFixed(4)), Number((1 - y).toFixed(4)));
  return `rect ${number(x)} ${number(y)} ${number(width)} ${number(height)}`;
}

const inside = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;

export function parseShape(text: unknown): Geometry {
  const fail = () => new Error('The shape property is not a rectangle or polygon inside the image.');
  if (typeof text !== 'string') throw fail();
  const [kind, ...rest] = text.trim().split(/\s+/);
  let geometry: Geometry;
  if (kind === 'rect' && rest.length === 4) {
    const [x, y, width, height] = rest.map(Number);
    if (![x, y, width, height].every(inside) || x + width > 1 + 1e-9 || y + height > 1 + 1e-9) throw fail();
    geometry = { type: 'rect', x, y, width, height };
  } else if (kind === 'polygon') {
    const points = rest.map((pair) => { const [x, y] = pair.split(',').map(Number); return { x, y }; });
    if (points.some((p) => !inside(p.x) || !inside(p.y))) throw fail();
    geometry = { type: 'polygon', points };
  } else throw fail();
  if (!geometryIsUsable(geometry)) throw fail();
  return geometry;
}

/** The path inside `[[path|alias]]`, or the text itself when it is not a link. */
function linkTarget(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const match = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/.exec(value.trim());
  return (match ? match[1] : value).trim();
}

/**
 * The region a note describes: undefined when the note is not a region note, a BrokenRegion
 * when it is one whose image or shape cannot be read. `resolve` finds a link's file, as
 * Obsidian's metadata cache does, from the note's own folder.
 */
export function readRegion(properties: Record<string, unknown>, resolve: (link: string) => string | undefined, notePath: string): Region | BrokenRegion | undefined {
  const id = properties[P.id];
  if (typeof id !== 'string' || !id) return undefined;
  const imageLink = linkTarget(properties[P.image]);
  if (!imageLink) return { id, notePath, problem: 'This region note has no image property.' };
  const path = resolve(imageLink);
  if (!path) return { id, notePath, problem: `The image “${imageLink}” is not in this vault.` };
  let geometry: Geometry;
  try { geometry = parseShape(properties[P.shape]); } catch (error) { return { id, notePath, problem: (error as Error).message }; }
  const source: ImageRef = { path };
  const sourceLink = linkTarget(properties[P.source]);
  const articlePath = sourceLink ? resolve(sourceLink) : undefined;
  if (articlePath) source.articlePath = articlePath;
  const url = properties[P.url];
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) source.originalUrl = url;
  const title = notePath.slice(notePath.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  return { id, title, notePath, source, geometry };
}

/** A region note's full text: its properties, then the crop block, then room to write. */
export function newRegionNote(region: Pick<Region, 'id' | 'source' | 'geometry'>, link: (path: string) => string): string {
  const lines = ['---', `${P.image}: ${JSON.stringify(link(region.source.path))}`];
  // Written even when empty, so the owner sees the property and can fill it in.
  lines.push(`${P.source}: ${JSON.stringify(region.source.articlePath ? link(region.source.articlePath) : '')}`);
  if (region.source.originalUrl) lines.push(`${P.url}: ${JSON.stringify(region.source.originalUrl)}`);
  lines.push(`${P.shape}: ${JSON.stringify(formatShape(region.geometry))}`, `${P.id}: ${JSON.stringify(region.id)}`, '---', `\`\`\`${CROP_LANGUAGE}`, '```', '', '');
  return lines.join('\n');
}

/** Writes a new shape into a region note's properties, as `processFrontMatter` hands them over. */
export function setShape(properties: Record<string, unknown>, shape: string): void { properties[P.shape] = shape; }

/** A shape property on one line: what stands before the value, its quote, the value, and what follows. */
const SHAPE_LINE = new RegExp(`^(${P.shape}:[ \\t]+)(["']?)((?:rect|polygon) [-+0-9.,e \\t]*[0-9.])(\\2[ \\t]*(?:[ \\t]#.*)?)$`);
/** Where that line is. Undefined when there is none, or the value goes on in the next line. */
function findShape(text: string): { start: number; end: number; parts: RegExpExecArray } | undefined {
  const properties = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!properties) return undefined;
  let start = text.indexOf('\n') + 1;
  const lines = properties[1].split('\n');
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, ''), parts = SHAPE_LINE.exec(line);
    if (parts) return /^[ \t]+\S/.test(lines[index + 1] ?? '') ? undefined : { start, end: start + line.length, parts };
    start += raw.length + 1;
  }
  return undefined;
}
/** The shape as a note's text holds it. Undefined when only a YAML parser can tell. */
export const shapeOf = (text: string): string | undefined => findShape(text)?.parts[3];
/** The note's text with another shape in it. No other character changes: comments, quotes and order stay. */
export function swapShape(text: string, shape: string): string {
  const found = findShape(text);
  return found ? `${text.slice(0, found.start)}${found.parts[1]}${found.parts[2]}${shape}${found.parts[4]}${text.slice(found.end)}` : text;
}

/** A typed name as Obsidian writes it in a path: one form of each accent, and plain spaces. Nobody sees a difference. */
// eslint-disable-next-line no-control-regex -- a pasted control character is not part of a name
export const tidyName = (title: string): string => title.normalize('NFC').replace(/[\u00a0\u202f\x00-\x1f\x7f]/g, ' ').trim();

/**
 * The nearest name to `title` that works as a note's name on every system Obsidian runs on:
 * - a character that a file system or a link cannot hold becomes "-";
 * - a first dot goes, because Obsidian does not show such a file: ".5 mm" is "0.5 mm", ".name" is "-name";
 * - a name Windows keeps for itself, such as NUL, gets a "-".
 * When this differs from `tidyName`, the owner must agree to it before it is used.
 */
export function noteName(title: string): string {
  return tidyName(title).replace(/[\\/:*?"<>|#^[\]]/g, '-').replace(/^\.(?=\d)/, '0.').replace(/^\.+/, '-')
    .replace(/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i, '$1-');
}

/** A note name for `title` that `taken` does not hold, numbered as Obsidian numbers "Untitled 1". */
export function freeName(title: string, taken: (name: string) => boolean): string {
  const base = noteName(title) || 'Untitled region';
  if (!taken(base)) return base;
  for (let n = 1; ; n++) if (!taken(`${base} ${n}`)) return `${base} ${n}`;
}

/** The start of what the owner wrote in a region note: no properties, no crop block, one line, cut at a word. */
export function excerpt(text: string, length = 160): string {
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(new RegExp(`\`\`\`${CROP_LANGUAGE}\\n\`\`\`\\n?`), '');
  const line = body.replace(/\s+/g, ' ').trim();
  if (line.length <= length) return line;
  const cut = line.slice(0, length - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

/** Where an embed goes on the cursor's line: at the cursor when the line is empty, else on a new line after it. */
export function embedInsertion(line: string, ch: number, embed: string): { ch: number; text: string } {
  return line.trim() ? { ch: line.length, text: `\n${embed}` } : { ch, text: embed };
}

/** A note with an embed added at its end, after one blank line. */
export function appendEmbed(text: string, embed: string): string {
  const body = text.trimEnd();
  return body ? `${body}\n\n${embed}\n` : `${embed}\n`;
}
