import type { BrokenRegion, Geometry, ImageRef, Region } from './types';
import { geometryIsUsable } from './geometry';
import { DIGITS } from './pixels';
import { isImage } from './image-paths';
import { isPdf, pageIn, pageOfLink, pagePath, sayPath } from './page-paths';
import { headOf, lineWith, propertyLine, swapLines } from './note-properties';

/** The language of the crop block, and the property names of a region note. Changing one orphans every note. */
export const CROP_LANGUAGE = 'image-region';
export const P = { id: 'region_id', image: 'image', source: 'source', url: 'source_url', shape: 'shape' } as const;


/** `rect x y width height` or `polygon x,y x,y …`, in fractions of the image, to four decimals, or to more where the shape needs them. */
export function formatShape(geometry: Geometry, digits = geometry.digits ?? DIGITS): string {
  const number = (value: number) => String(Number(value.toFixed(digits)));
  if (geometry.type === 'polygon') return `polygon ${geometry.points.map((p) => `${number(p.x)},${number(p.y)}`).join(' ')}`;
  const x = Number(geometry.x.toFixed(digits)), y = Number(geometry.y.toFixed(digits));
  // Rounding both ends up could push the far edge past the image; take the difference from the edge.
  const width = Math.min(Number(geometry.width.toFixed(digits)), Number((1 - x).toFixed(digits)));
  const height = Math.min(Number(geometry.height.toFixed(digits)), Number((1 - y).toFixed(digits)));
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
  // Every shape in the vault is read at the start, and few have more decimals.
  if (!/\.\d{5}/.test(text)) return geometry;
  const digits = Math.min(6, Math.max(...rest.flatMap((part) => part.split(',')).map((part) => part.split('.')[1]?.length ?? 0)));
  return { ...geometry, digits };
}

/** A property's text. A link without quotation marks is a list in a list to YAML; it is read as the link it was meant to be. */
function textOf(value: unknown): { text: string; isBare: boolean } {
  const inner: unknown = Array.isArray(value) && value.length === 1 ? value[0] : undefined;
  if (Array.isArray(inner)) return { text: `[[${inner.join(', ')}]]`, isBare: true };
  return { text: typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value), isBare: false };
}

/** A property's text, as a region is read from it. */
export const propertyText = (value: unknown): string => textOf(value).text;

/** A link to an image or to a page of a PDF, however it is written. An address on the web is another person's. */
export const linksImage = (text: string): boolean => { const path = /\[\[([^\]|#]+)/.exec(text)?.[1].trim() ?? ''; return isImage(path) || (isPdf(path) && pageOfLink(text) !== undefined); };
/** A shape as this plugin writes it, or what is left of one: with numbers, so that “shape: polygon” is not taken for ours. */
export const isShapeLike = (text: string): boolean => /^\W*(?:rect|polygon)\b.*\d/i.test(text) || /^\W*[\d.]+(?:[\s,;]+[-+]?[\d.]+){3}\W*$/.test(text);
/** The signs of a region note that its properties show. */
export function signsOf(properties: Record<string, unknown>): { id: boolean; image: boolean; shape: boolean } {
  const id = properties[P.id];
  return { id: typeof id === 'string' && !!id, image: linksImage(propertyText(properties[P.image])), shape: isShapeLike(propertyText(properties[P.shape])) };
}

/** A property as a template holds it, before a new note fills it in. Without quotation marks YAML reads {{title}} as a map in a map. */
const isTemplate = (value: unknown) => /\{\{|<%/.test(propertyText(value)) || /^\[*\{"\{/.test(JSON.stringify(value) ?? '');

const LINK = /^(\s*\[\[)([^\]|#]+)((?:#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*)$/;
/** The path inside `[[path|alias]]`, or the text itself when it is not a link. Empty when there is none. */
export const linkTarget = (text: string): string => (LINK.exec(text)?.[2] ?? text).trim();
/** The same link to another file: what is shown for it stays, and what stands behind “#”, unless `path` names a page of its own or the old page would be left on an image. */
export function linkTo(text: string, path: string): string {
  const parts = LINK.exec(text);
  if (!parts) return `[[${path}]]`;
  const isStale = !!pageIn(path) || (isPdf(parts[2].trim()) && isImage(path));
  return `${parts[1]}${path}${isStale ? parts[3].replace(/^#[^\]|]*/, '') : parts[3]}`;
}

export const titleOf = (notePath: string): string => notePath.slice(notePath.lastIndexOf('/') + 1).replace(/\.md$/i, '');

/**
 * The region a note describes: undefined when the note is not a region note, a BrokenRegion
 * when it is one that cannot be shown. A name such as `region_id` can be another person's word for
 * another thing, so it takes two signs of a region note: a region_id, a link to an image, a shape with
 * numbers, the crop block (`hasBlock`). One is enough in a note that was a region before (`isKnown`).
 * `resolve` finds a link's file, as Obsidian's metadata cache does, from the note's own folder.
 */
export function readRegion(properties: Record<string, unknown>, resolve: (link: string) => string | undefined, notePath: string, { hasBlock = false, isKnown = false } = {}): Region | BrokenRegion | undefined {
  const { text: image, isBare } = textOf(properties[P.image]), link = linkTarget(image), given = properties[P.id];
  let geometry: Geometry | undefined, shapeProblem = '';
  try { geometry = parseShape(properties[P.shape]); } catch (error) { shapeProblem = (error as Error).message; }
  if ([P.id, P.image, P.shape].some((key) => isTemplate(properties[key]))) return undefined;
  const signs = Object.values(signsOf(properties)).filter(Boolean).length + (hasBlock ? 1 : 0);
  if (signs < (isKnown ? 1 : 2) && !(typeof given === 'string' && given && link && geometry)) return undefined;
  // Without quotation marks YAML splits a link at its commas, and forgets if a space came after them.
  const [spaced, tight] = link ? [resolve(link), isBare ? resolve(link.replace(/, /g, ',')) : undefined] : [], file = spaced ?? tight, page = pageOfLink(image), path = file && isPdf(file) && page ? pagePath(file, page) : file;
  if (typeof given !== 'string' || !given) return {
    id: idFromPath(notePath), notePath, fault: 'id', found: propertyText(given), ...(geometry ? { geometry } : {}), ...(path ? { imagePath: path } : {}),
    problem: propertyText(given) ? 'The region_id has no quotation marks, so Obsidian reads it as something other than text.' : `This note has ${geometry && link ? 'an image and a shape' : 'other parts of a region note'}, but no region_id.`,
  };
  const broken = (fault: BrokenRegion['fault'], problem: string, found: string, imagePath?: string): BrokenRegion => ({ id: given, notePath, fault, problem, found, ...(imagePath ? { imagePath } : {}), ...(geometry ? { geometry } : {}) });
  if (!link) return broken('link', 'This region note has no image property.', image);
  if (!path) return broken('image', `The image “${isPdf(link) && page ? sayPath(pagePath(link, page)) : link}” is not in this vault.`, image);
  if (isBare) return broken('link', 'The link in the image property has no quotation marks around it.', image, spaced && tight && spaced !== tight ? undefined : path);
  if (isPdf(path)) return broken('link', `The image property leads to the PDF “${path}”, and names no page of it.`, image);
  if (/\.(md|canvas|base)$/i.test(path)) return broken('link', `The image property leads to “${path}”, which is not an image.`, image);
  if (!geometry) return broken('shape', shapeProblem, propertyText(properties[P.shape]), path);
  const source: ImageRef = { path };
  const sourceLink = linkTarget(propertyText(properties[P.source]));
  const articlePath = sourceLink ? resolve(sourceLink) : undefined;
  if (articlePath) source.articlePath = articlePath;
  const url = properties[P.url];
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) source.originalUrl = url;
  return { id: given, title: titleOf(notePath), notePath, source, geometry };
}

/** Whether a note has all of a region: an id, a link and a good shape. The plugin writes unasked to no other note. */
export const isWhole = (region: Region | BrokenRegion): boolean => !('problem' in region) || (!!region.geometry && (region.fault === 'image' || region.fault === 'link') && !!linkTarget(region.found ?? ''));

/** Stands for the region_id of a note that has none that can be read. No real one has a slash. */
export const idFromPath = (notePath: string): string => `/${notePath}`;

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

/** The shape as a note's text holds it. Undefined when only a YAML parser can tell. */
export function shapeOf(text: string): string | undefined { const found = propertyLine(text, P.shape); return typeof found === 'string' ? undefined : found.value; }
/** The note's text with another shape in it. No other character changes: comments, quotes and order stay. */
export function swapShape(text: string, shape: string): string {
  const found = propertyLine(text, P.shape);
  return (typeof found === 'string' ? undefined : swapLines(text, found.line, lineWith(found.line, shape))?.text) ?? text;
}

/** A typed name as Obsidian writes it in a path: one form of each accent, and plain spaces. Nobody sees a difference. */
export const tidyName = (title: string): string => title.normalize('NFC').replace(/[\u00a0\u202f\p{Cc}]/gu, ' ').trim();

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

/** What the owner wrote in a region note, without its properties and the crop block. */
export const bodyOf = (text: string): string => text.slice(headOf(text)?.length ?? 0).replace(new RegExp(`\`\`\`${CROP_LANGUAGE}\\r?\\n\`\`\``), '');
/** The start of what the owner wrote in a region note: no properties, no crop block, one line, cut at a word. */
export function excerpt(text: string, length = 160): string {
  const line = bodyOf(text).replace(/\s+/g, ' ').trim();
  if (line.length <= length) return line;
  const cut = line.slice(0, length - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

/** Where an embed goes on the cursor's line: at the cursor when the line is empty, else on a new line after it. */
export function embedInsertion(line: string, ch: number, embed: string): { ch: number; text: string } {
  return line.trim() ? { ch: line.length, text: `\n${embed}` } : { ch, text: embed };
}

/** A note with an embed added at its end, after one blank line. What is there stays, also the blanks at its end. */
export function appendEmbed(text: string, embed: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n', end = /\s*$/.exec(text)![0], isEmpty = end.length === text.length;
  // Blanks in the last line would put the embed further in, and four of them make it code.
  const ends = end.split('\n').length - 1, isOpen = !!text && !text.endsWith('\n'), missing = Math.max(isOpen ? 1 : 0, isEmpty ? 0 : 2 - ends);
  return `${text}${eol.repeat(missing)}${embed}${eol}`;
}
