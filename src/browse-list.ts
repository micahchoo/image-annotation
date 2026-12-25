import type { Fault, Geometry } from './types';

/** A region as it stands among the others: what a person can know of it before they see it. */
export interface Entry {
  notePath: string; id: string; title: string;
  /** Its image, and the note that the image came from. */
  image?: string; article?: string;
  /** With their “#”. */
  tags: string[];
  /** Undefined when it cannot be read. */
  geometry?: Geometry;
  /** Why it cannot be shown. */
  fault?: Fault; problem?: string;
}
export const ORDERS = { new: 'Newest first', image: 'By image', note: 'By source note' } as const;
export type Order = keyof typeof ORDERS;
/** One image, one source note, or one tag with the tags under it. */
export interface Limit { kind: 'image' | 'note' | 'tag'; value: string }
export interface Wish { words: string; order: Order; limits: Limit[] }
/** `says` is the part of its note where the words were found, when nothing else of it holds them. */
export interface Found { entry: Entry; says?: string }
export interface Group { kind?: 'image' | 'note'; /** The path of the image or the note. */ of?: string; title: string; found: Found[] }

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
/** One form of each accent, in small letters. */
const plain = (text: string) => text.normalize('NFC').toLowerCase();
/** For a search: small letters without their accents, so that “istanbul” finds “İstanbul”. Signs that are vowels, as in Hindi, stay. */
const loose = (text: string) => text.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').normalize('NFC');
/** The names of files, in the order of `paths`. Where two have the same name, the paths tell them apart. */
export function namesOf(paths: string[]): string[] {
  const names = paths.map((path) => plain(nameOf(path)));
  return paths.map((path, at) => (names.indexOf(names[at]) === names.lastIndexOf(names[at]) ? nameOf(path) : path.replace(/\.md$/, '')));
}
/** The shortest end of each path that tells a file from the others with its name: “1201/page” and “1208/page”. For a place that has no room for a path. */
export function shortNamesOf(paths: Iterable<string>): Map<string, string> {
  const alike = new Map<string, string[]>(), names = new Map<string, string>();
  for (const path of new Set(paths)) { const key = plain(nameOf(path)), held = alike.get(key); if (held) held.push(path); else alike.set(key, [path]); }
  const endOf = (path: string, parts: number) => path.replace(/\.[^./]+$/, '').split('/').slice(-parts).join('/');
  for (const group of alike.values()) for (const path of group) {
    let parts = 1; const most = path.split('/').length, isAlone = () => group.every((other) => other === path || plain(endOf(other, parts)) !== plain(endOf(path, parts)));
    while (parts < most && !isAlone()) parts++;
    // Only the ending is another one, or nothing but the case.
    names.set(path, isAlone() ? endOf(path, parts) : path);
  }
  return names;
}
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const isUnder = (tag: string, top: string) => plain(tag) === plain(top) || plain(tag).startsWith(`${plain(top)}/`);
/** By the time in its region_id, as the store sorts them. */
const older = (a: Entry, b: Entry) => (a.id === b.id ? 0 : a.id < b.id ? -1 : 1);

/** A limit in words. */
export const wordFor = ({ kind, value }: Limit) => (kind === 'tag' ? value : nameOf(value));
export const isSameLimit = (a: Limit, b: Limit) => a.kind === b.kind && a.value === b.value;
const allows = ({ kind, value }: Limit, { image, article, tags }: Entry) => (kind === 'image' ? image === value : kind === 'note' ? article === value : tags.some((tag) => isUnder(tag, value)));
/** The limits after a file got another path. */
export const followed = (limits: Limit[], oldPath: string, path: string): Limit[] => limits.map((limit) => (limit.kind !== 'tag' && limit.value === oldPath ? { ...limit, value: path } : limit));
/** The limits with one more. A region has one image and one source note, so another one takes the place of the first. */
export const withLimit = (limits: Limit[], limit: Limit): Limit[] => [...limits.filter((held) => (limit.kind === 'tag' ? !isSameLimit(held, limit) : held.kind !== limit.kind)), limit];

/** How well a word fits: 0 in the name, 1 in the names of the image, the note and the tags, 2 in what is written. Undefined when it is nowhere. */
function fit(word: string, entry: Entry, text: string): number | undefined {
  if (loose(entry.title).includes(word)) return 0;
  if ([entry.image ?? '', entry.article ?? '', ...entry.tags].some((name) => loose(name).includes(word))) return 1;
  return text.includes(word) ? 2 : undefined;
}
/** Some words around the first place of `word` in a text. */
function around(text: string, word: string): string {
  // A letter can be longer or shorter than its loose form, so the place is counted letter by letter.
  const wanted = Math.max(0, loose(text).indexOf(word)); let at = 0, passed = 0;
  for (const letter of text) { if (passed >= wanted) break; passed += loose(letter).length; at += letter.length; }
  const from = at < 24 ? 0 : text.indexOf(' ', at - 24) + 1 || at, start = from > at ? at : from;
  return `${start ? '…' : ''}${text.slice(start, start + 120).trim()}`;
}

/**
 * The regions that a person asked for, in groups. All words must be there, each in any place. With words, the
 * region that has them as its name comes first, then those that have them in the name: who types a name wants that one. `textOf` gives what is written in a note.
 */
export function browse(entries: readonly Entry[], { words, order, limits }: Wish, textOf: (notePath: string) => string): Group[] {
  const asked = loose(words).split(/\s+/).filter(Boolean), phrase = asked.join(' '), ranked: Array<Found & { rank: number }> = [];
  for (const entry of entries) {
    if (!limits.every((limit) => allows(limit, entry))) continue;
    if (!asked.length) { ranked.push({ entry, rank: 0 }); continue; }
    const text = textOf(entry.notePath), low = loose(text), fits = asked.map((word) => fit(word, entry, low));
    if (fits.includes(undefined)) continue;
    const written = asked[fits.indexOf(2)];
    const title = loose(entry.title), rank = title === phrase ? -2 : title.includes(phrase) ? -1 : Math.max(...fits as number[]);
    ranked.push({ entry, rank, ...(written === undefined ? {} : { says: around(text, written) }) });
  }
  const show = ({ entry, says }: Found): Found => (says === undefined ? { entry } : { entry, says });
  if (order === 'new') return ranked.length ? [{ title: '', found: ranked.sort((a, b) => a.rank - b.rank || older(b.entry, a.entry)).map(show) }] : [];
  const groups = new Map<string, typeof ranked>();
  for (const one of ranked) { const key = (order === 'image' ? one.entry.image : one.entry.article) ?? ''; const held = groups.get(key); if (held) held.push(one); else groups.set(key, [one]); }
  const sorted = [...groups].sort(([a], [b]) => (a && b ? natural.compare(nameOf(a), nameOf(b)) || natural.compare(a, b) : a ? -1 : 1)), names = namesOf(sorted.map(([of]) => of));
  return sorted.map(([of, found], at) => ({ kind: order, ...(of ? { of } : {}), title: of ? names[at] : order === 'image' ? 'The image is not known' : 'No source note', found: found.sort((a, b) => a.rank - b.rank || older(a.entry, b.entry)).map(show) }));
}

/** One limit to choose, how many regions it leaves, and its name. No two of a kind have the same name. */
export interface Choice { limit: Limit; count: number; name: string }
/** What the regions on the screen can still be limited to. A limit that would leave all of them is no choice. */
export function limitsIn(found: readonly Found[]): Choice[] {
  const counts = new Map<string, { limit: Limit; count: number }>();
  for (const { entry: { image, article, tags } } of found) {
    const over = new Set(tags.flatMap((tag) => tag.split('/').map((_, at, parts) => parts.slice(0, at + 1).join('/'))));
    const limits: Limit[] = [...[...over].map((value) => ({ kind: 'tag' as const, value })), ...(image ? [{ kind: 'image' as const, value: image }] : []), ...(article ? [{ kind: 'note' as const, value: article }] : [])];
    for (const limit of limits) { const key = `${limit.kind} ${limit.kind === 'tag' ? plain(limit.value) : limit.value}`, held = counts.get(key); if (held) held.count++; else counts.set(key, { limit, count: 1 }); }
  }
  const kinds = ['tag', 'image', 'note'] as const;
  const choices = [...counts.values()].filter(({ count }) => count < found.length).sort((a, b) => kinds.indexOf(a.limit.kind) - kinds.indexOf(b.limit.kind) || natural.compare(wordFor(a.limit), wordFor(b.limit)) || natural.compare(a.limit.value, b.limit.value));
  return kinds.flatMap((kind) => { const own = choices.filter(({ limit }) => limit.kind === kind), names = kind === 'tag' ? own.map(({ limit }) => limit.value) : namesOf(own.map(({ limit }) => limit.value)); return own.map((choice, at) => ({ ...choice, name: names[at] })); });
}

/** One line of the wall: the heading of a group, or a row of regions. */
export interface Line { top: number; group?: Group; found?: Found[]; /** The place of its first region among all. */ first: number }
export interface Wall { lines: Line[]; height: number; count: number }
/** Puts the groups in lines of `columns` regions. All lines of a kind are equally high, so only those in view need to be made. */
export function wallOf(groups: readonly Group[], columns: number, { row, heading }: { row: number; heading: number }): Wall {
  const lines: Line[] = []; let top = 0, count = 0;
  for (const group of groups) {
    if (group.title) { lines.push({ top, group, first: count }); top += heading; }
    for (let at = 0; at < group.found.length; at += columns) { lines.push({ top, found: group.found.slice(at, at + columns), first: count + at }); top += row; }
    count += group.found.length;
  }
  return { lines, height: top, count };
}
/** The lines from one that begins above `top` to one that begins above `bottom`. */
export function linesIn({ lines }: Wall, top: number, bottom: number): [from: number, to: number] {
  const firstAfter = (value: number) => { let low = 0, high = lines.length; while (low < high) { const middle = (low + high) >> 1; if (lines[middle].top > value) high = middle; else low = middle + 1; } return low; };
  return [Math.max(0, firstAfter(top) - 1), firstAfter(bottom)];
}
/** The line that a region stands in. */
export const lineOf = ({ lines }: Wall, place: number): Line | undefined => lines.find(({ first, found }) => !!found && place >= first && place < first + found.length);
/** Which region a key goes to from the one at a place. Up and down keep the column, also over a heading. */
export function stepOn({ lines, count }: Wall, from: number, key: 'left' | 'right' | 'up' | 'down', by = 1): number {
  if (key === 'left' || key === 'right') return Math.max(0, Math.min(count - 1, from + (key === 'left' ? -1 : 1)));
  const rows = lines.filter((line) => line.found), at = rows.findIndex(({ first, found }) => from >= first && from < first + found!.length);
  if (at < 0) return 0;
  const to = rows[Math.max(0, Math.min(rows.length - 1, at + (key === 'up' ? -by : by)))];
  // Above the first row and under the last one there is nothing: the same region stays.
  return to === rows[at] ? from : to.first + Math.min(from - rows[at].first, to.found!.length - 1);
}
