import type { App, TFile } from 'obsidian';
import type { Compared } from './compare-table';
import { freeName, titleOf } from './region-note';
import type { RegionStore } from './store';
import { isFile } from './store';

/** A region as the tab remembers it. The id finds it again when its note was renamed. */
export interface Ref { id: string; note: string }
/** The regions of a comparison: chosen one by one, or those that a note shows. `without` are regions of the note that were taken away in the tab. */
export interface Chosen { regions: Ref[]; note?: string; without?: string[] }

const fileAt = (app: App, path: string): TFile | undefined => { const file = app.vault.getAbstractFileByPath(path); return isFile(file) ? file : undefined; };

/** The region notes that a note embeds, in its order, each once. The note itself is none of them. */
export function shownIn(app: App, store: RegionStore, note: TFile): Ref[] {
  const found = new Map<string, Ref>();
  for (const { link } of app.metadataCache.getFileCache(note)?.embeds ?? []) {
    const file = app.metadataCache.getFirstLinkpathDest(link.split('#')[0], note.path), region = file && file.path !== note.path ? store.regionAt(file.path) : undefined;
    if (region && !found.has(region.id)) found.set(region.id, { id: region.id, note: region.notePath });
  }
  return [...found.values()];
}

/** The regions of a comparison now. A note that is not there any more leaves the regions that it showed last. */
export function refsOf(app: App, store: RegionStore, { regions, note, without = [] }: Chosen): Ref[] {
  const file = note === undefined ? undefined : fileAt(app, note);
  return file ? shownIn(app, store, file).filter(({ id }) => !without.includes(id)) : regions;
}

/** What is there for a region now: by its id, wherever its note is, and else by the note. */
export function comparedOf(app: App, store: RegionStore, ref: Ref): Compared {
  const region = store.getRegion(ref.id) ?? store.regionAt(ref.note);
  if (!region) return { key: ref.id, notePath: ref.note, title: titleOf(ref.note), problem: 'This region is not in the vault.', isGone: true };
  const { notePath } = region, about = { key: ref.id, notePath, title: titleOf(notePath) };
  if ('problem' in region) return { ...about, ...(region.imagePath ? { image: region.imagePath } : {}), problem: region.problem };
  const { source: { path }, geometry } = region;
  return { ...about, image: path, geometry, ...(fileAt(app, path) ? {} : { problem: `The image “${path}” is not in this vault.` }) };
}

/** The text of the note that keeps a comparison: an embed of each region, which shows its crop and its words also without this tab. */
export const noteOf = (embeds: string[]): string => `${embeds.join('\n\n')}\n\n`;
/** So much of each name that two of them fit in a file name, which has at most 255 bytes. A letter of Hindi has three. */
const NAME_BYTES = 100;
function shortName(title: string): string {
  const size = new TextEncoder(); let short = '', bytes = 0;
  for (const letter of title) { bytes += size.encode(letter).length; if (short.length >= 50 || bytes > NAME_BYTES) return `${short.trimEnd()}…`; short += letter; }
  return title;
}
/** A name for that note, from the names of the first regions. Never the name of a region alone: that is the name of its own note. */
export function nameFor(titles: string[]): string {
  const [a, b] = titles.map(shortName);
  if (a === undefined) return 'Comparison';
  return b === undefined ? `Comparison of ${a}` : titles.length === 2 ? `${a} and ${b}` : `${a}, ${b} and ${titles.length - 2} more`;
}
/** Obsidian finds a note by its name alone, in any folder. So a new note takes no name that another note has: it would take over the links to that one. */
export function freeNoteName(app: App, title: string): string {
  const names = new Set(app.vault.getMarkdownFiles().map(({ path }) => titleOf(path).toLowerCase()));
  return freeName(title, (name) => names.has(name.toLowerCase()));
}
/** What a workspace file says of a comparison. A person or another program can have changed it. */
export function chosenIn(state: unknown): Chosen {
  const { regions, note, without } = (state ?? {}) as Partial<Record<keyof Chosen, unknown>>, isText = (value: unknown): value is string => typeof value === 'string' && !!value;
  const refs = Array.isArray(regions) ? (regions as Array<Partial<Ref> | null>).flatMap((ref) => (isText(ref?.id) && isText(ref.note) ? [{ id: ref.id, note: ref.note }] : [])) : [];
  return { regions: refs, ...(isText(note) ? { note } : {}), ...(Array.isArray(without) ? { without: without.filter(isText) } : {}) };
}
