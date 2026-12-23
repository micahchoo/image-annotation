import type { App, MarkdownView, TAbstractFile, TFile } from 'obsidian';
import type { BrokenRegion, Geometry, ImageRef, KeptNote, PathSnapshot, Region, RestoredNote } from './types';
import { ensureFolder } from './folders';
import { snapshotSourceName } from './image-paths';
import { formatShape, freeName, newRegionNote, parseShape, readRegion, setShape, shapeOf, swapShape } from './region-note';
import { isSameNote, linkTargets, rewriteLinks } from './note-links';

/** The plugin's folder, and the index inside it that Image Graph reads. Neither name may change. */
export const ROOT = 'Image Annotation';
export const INDEX_PATH = `${ROOT}/index.json`;

/** FNV-1a, as four base-36 characters: a short name for a path that every device computes alike. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash.toString(36).padStart(4, '0').slice(-4);
}

const isFile = (file: TAbstractFile | null): file is TFile => !!file && 'extension' in file;
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
/** A note called `name` in `folder`, which is empty for the vault's root. */
const pathIn = (folder: string, name: string) => (folder ? `${folder}/${name}.md` : `${name}.md`);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const textOf = (bytes: ArrayBuffer) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
const sameBytes = (a: ArrayBuffer, b: ArrayBuffer) => { const x = new Uint8Array(a), y = new Uint8Array(b); return x.length === y.length && x.every((byte, index) => byte === y[index]); };

/**
 * A change that was not made, because the vault is no longer as it was. Nothing was written.
 * `retry` is true when the owner can clear the way and ask again.
 */
export class Refused extends Error { constructor(reason: string, readonly retry = false) { super(reason); } }

/**
 * The regions, read from their notes. A region note is the only record of a region: this
 * store keeps a map of them for fast lookup and writes every change through Obsidian's own
 * file operations, so renames update links and deletions follow the owner's trash setting.
 */
export class RegionStore {
  /**
   * In the order of the list. A region that goes leaves its place empty, so one that is renamed,
   * reshaped or brought back stands where it was.
   */
  private regions = new Map<string, Region | undefined>();
  private broken = new Map<string, BrokenRegion>();
  /** Which region each note path holds, readable or broken. */
  private idByPath = new Map<string, string>();
  private snapshot?: PathSnapshot;

  /** `folder` names where new region notes go; it is read at each creation, so a changed setting applies at once. */
  constructor(private readonly app: App, private readonly folder: () => string) {}

  async load(): Promise<void> {
    this.regions.clear(); this.broken.clear(); this.idByPath.clear(); this.snapshot = undefined;
    const found: Array<{ file: TFile; region: Region | BrokenRegion }> = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const region = this.read(file);
      if (region) found.push({ file, region });
    }
    // A note copied with Obsidian's "Make a copy" carries its original's id. The shorter path
    // keeps it, which is the original, because Obsidian names a copy "Eyes 1".
    found.sort((a, b) => a.file.path.length - b.file.path.length || a.file.path.localeCompare(b.file.path));
    for (const { file, region } of found) await this.adopt(file, region);
  }

  allRegions(): Region[] { return [...this.regions.values()].filter((region) => region !== undefined); }
  brokenRegions(): BrokenRegion[] { return [...this.broken.values()]; }
  getRegion(id: string): Region | undefined { return this.regions.get(id); }
  regionAt(notePath: string): Region | BrokenRegion | undefined { const id = this.idByPath.get(notePath); return id ? this.regions.get(id) ?? this.broken.get(id) : undefined; }
  regionsForImage(path: string): Region[] { return this.allRegions().filter((region) => region.source.path === path); }

  /** The image paths the regions use, as one frozen snapshot until the regions change. */
  imagePaths(): PathSnapshot {
    return this.snapshot ??= Object.freeze({ paths: Object.freeze([...new Set(this.allRegions().map((region) => region.source.path))]) });
  }

  /** Re-reads one note after it changed. True when the regions changed. */
  async noteChanged(file: TFile): Promise<boolean> {
    const before = this.regionAt(file.path);
    let region = this.read(file);
    // An image that is away for a moment, by sync or by hand, does not end its regions.
    if (region && 'problem' in region && before && 'source' in before && before.id === region.id && !this.app.vault.getAbstractFileByPath(before.source.path)) region = this.read(file, before.source.path);
    if (same(before, region)) return false;
    this.forget(file.path);
    if (region) await this.adopt(file, region);
    return true;
  }

  /** Re-reads one note after a file its links lead to came, went or moved. True when the regions changed. */
  async linksResolved(file: TFile): Promise<boolean> {
    const region = this.read(file);
    return !!region && !('problem' in region) && this.noteChanged(file);
  }

  /** Follows an image or a source note to its new path. Obsidian changes the link in the region note, if it must, later. */
  fileRenamed(oldPath: string, path: string): boolean {
    const uses = this.allRegions().filter(({ source }) => source.path === oldPath || source.articlePath === oldPath);
    const now = (old: string) => (old === oldPath ? path : old);
    for (const region of uses) this.remember({ ...region, source: { ...region.source, path: now(region.source.path), ...(region.source.articlePath ? { articlePath: now(region.source.articlePath) } : {}) } });
    return uses.length > 0;
  }

  noteRemoved(path: string): boolean {
    if (!this.idByPath.has(path)) return false;
    this.forget(path);
    return true;
  }

  async noteRenamed(file: TFile, oldPath: string): Promise<boolean> {
    const moved = this.noteRemoved(oldPath);
    return (await this.noteChanged(file)) || moved;
  }

  async create(source: ImageRef, geometry: Geometry, title: string, folder = this.folder()): Promise<Region> {
    await ensureFolder(this.app, folder);
    const name = freeName(title, this.isTaken(folder));
    const notePath = `${folder}/${name}.md`;
    const region: Region = { id: `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, title: name, notePath, source, geometry };
    await this.app.vault.create(notePath, newRegionNote(region, (path) => this.link(path, notePath)));
    this.remember(region);
    return region;
  }

  /**
   * Writes a shape, and nothing else in the note. `text` is the shape as the property holds it.
   * With `expected`, refuses when the property holds anything else. Returns both texts, for undo.
   */
  async setShape(id: string, shape: Geometry | string, expected?: string): Promise<{ region: Region; before: string; after: string }> {
    const region = this.require(id), after = typeof shape === 'string' ? shape : formatShape(shape);
    // Read it as every later reader will, before it is written: a shape that rounds to nothing is no region.
    const geometry = parseShape(after);
    let before = '';
    const check = (found: string) => { if (expected !== undefined && found !== expected) throw new Refused('its shape was changed somewhere else'); before = found; };
    let unusual = false;
    await this.app.vault.process(this.fileOf(region), (text) => {
      const found = shapeOf(text);
      if (found === undefined) { unusual = true; return text; }
      check(found); return swapShape(text, after);
    });
    // The property is written in a way only a YAML parser reads. Obsidian's own then rewrites the properties.
    if (unusual) await this.app.fileManager.processFrontMatter(this.fileOf(region), (properties: Record<string, unknown>) => { check(String(properties.shape)); setShape(properties, after); });
    const updated = { ...region, geometry };
    this.remember(updated);
    return { region: updated, before, after };
  }

  /** Names a region, numbered when the name is taken. */
  async rename(id: string, title: string): Promise<Region> {
    const region = this.require(id), folder = parentOf(region.notePath);
    const isTaken = this.isTaken(folder), name = freeName(title, (candidate) => candidate !== region.title && isTaken(candidate));
    return this.moveTo(region, name);
  }

  /** Gives a region called `expected` exactly the name `title`, or refuses. */
  async renameBack(id: string, title: string, expected: string): Promise<Region> {
    const region = this.checkName(id, title, expected);
    return this.moveTo(region, title);
  }

  /** Refuses when `renameBack` would. */
  checkName(id: string, title: string, expected: string): Region {
    const region = this.require(id);
    if (region.title !== expected) throw new Refused(`it was renamed to “${region.title}” somewhere else`);
    const path = pathIn(parentOf(region.notePath), title);
    if (this.app.vault.getAbstractFileByPath(path)) throw new Refused(`another note is now at “${path}”. Rename or move that note, then try again`, true);
    return region;
  }

  /** The region's note as it is now, unsaved words included, so it can be brought back or compared. */
  async keep(id: string): Promise<KeptNote> {
    const region = this.require(id), file = this.fileOf(region);
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view as Partial<MarkdownView>;
      if (view.file?.path === file.path) await view.save?.();
    }
    const bytes = await this.app.vault.readBinary(file), { ctime, mtime } = file.stat;
    return { region, bytes, dates: { ctime, mtime }, ...this.filesOf(region), links: linkTargets(textOf(bytes), (path) => this.app.metadataCache.getFirstLinkpathDest(path, file.path)) };
  }

  /**
   * Deletes a region's note as the owner's trash setting says, and returns it as it was. With
   * `expected`, refuses when the note holds anything else. Links that followed a moved file do not count.
   */
  async remove(id: string, expected?: KeptNote): Promise<KeptNote> {
    const kept = await this.keep(id), file = this.fileOf(kept.region);
    if (expected && !sameBytes(kept.bytes, expected.bytes) && !isSameNote(textOf(kept.bytes), this.follow(expected).text)) throw new Refused('its note was changed after that');
    await this.app.fileManager.trashFile(file);
    // Obsidian reports a trash that does not work in a notice of its own, not as an error.
    if (this.app.vault.getAbstractFileByPath(file.path)) throw new Error('Obsidian could not move its note to the trash.');
    this.forget(file.path);
    return kept;
  }

  /**
   * Writes a deleted region's note again at the path it had, byte for byte, with its dates. Never
   * over another note. Only a link to a file that moved meanwhile is changed, as Obsidian would have.
   */
  async restore(kept: KeptNote): Promise<RestoredNote> {
    const { region, dates } = kept, path = region.notePath;
    const held = this.regions.get(region.id)?.notePath ?? this.broken.get(region.id)?.notePath;
    if (held) throw new Refused(`it is already back, at “${held}”`);
    if (this.app.vault.getAbstractFileByPath(path) || await this.app.vault.adapter.exists(path)) throw new Refused(`another note is now at “${path}”. Rename or move that note, then try again`, true);
    const folder = parentOf(path);
    if (folder) await ensureFolder(this.app, folder);
    const { text, count } = this.follow(kept);
    const bytes = count ? new TextEncoder().encode(text).buffer : kept.bytes;
    await this.app.vault.createBinary(path, bytes, count ? { ctime: dates.ctime, mtime: Date.now() } : dates);
    const now = (file?: TFile) => file && (this.alive(file) ?? this.app.metadataCache.getFirstLinkpathDest(file.name, path))?.path;
    const image = now(kept.image), article = now(kept.article);
    if (!image) { this.remember({ id: region.id, notePath: path, problem: `The image “${region.source.path}” is not in this vault.` }); return { note: { ...kept, bytes }, followed: count }; }
    const source: ImageRef = { ...region.source, path: image };
    if (article) source.articlePath = article; else delete source.articlePath;
    const restored = { ...region, source };
    this.remember(restored);
    return { note: { region: restored, bytes, dates, ...this.filesOf(restored), links: linkTargets(text, (link) => this.app.metadataCache.getFirstLinkpathDest(link, path)) }, region: restored, followed: count };
  }

  /** A region that can be changed, or the reason why not. */
  standing(id: string): Region {
    const region = this.regions.get(id), broken = this.broken.get(id);
    if (region) return region;
    if (broken) throw new Refused(`its note cannot be read as a region. ${broken.problem} Correct that, then try again`, true);
    throw new Refused('its note is not in the vault any more');
  }

  /** A new note beside the original, with the same image and shape and none of its text. */
  async duplicate(id: string): Promise<Region> {
    const region = this.require(id);
    return this.create(region.source, region.geometry, region.title, parentOf(region.notePath) || this.folder());
  }

  /** The cache Image Graph reads: index version 1, with the connections of the old model left empty. */
  indexText(): string {
    const regions = this.allRegions().map(({ id, title, notePath, source, geometry }) => ({ id, title, notePath, source, geometry }));
    return `${JSON.stringify({ version: 1, regions, connections: [] }, null, 2)}\n`;
  }

  /**
   * The note an image came from, when the editor was not opened from it. Another region of the
   * same image knows it, a snapshot's name starts with it, or exactly one note embeds the image in its text. A region note or an
   * Image Graph note links the image only in a property, so neither counts. When several notes
   * embed it, only the owner knows which one it came from: `choose` lists them.
   */
  sourceNoteOf(imagePath: string): { known?: string; choose?: string[] } {
    const known = this.regionsForImage(imagePath).find((region) => region.source.articlePath)?.source.articlePath;
    if (known) return { known };
    const named = snapshotSourceName(imagePath);
    const fromName = named === undefined ? undefined : this.app.metadataCache.getFirstLinkpathDest(named, imagePath)?.path;
    if (fromName) return { known: fromName };
    const embedding = Object.entries(this.app.metadataCache.resolvedLinks)
      .filter(([from, links]) => links[imagePath] && this.embeds(from, imagePath))
      .map(([from]) => from);
    if (embedding.length === 1) return { known: embedding[0] };
    return embedding.length ? { choose: embedding.sort() } : {};
  }

  private filesOf({ source }: Region): { image?: TFile; article?: TFile } {
    const file = (path?: string) => { const found = path ? this.app.vault.getAbstractFileByPath(path) : null; return isFile(found) ? found : undefined; };
    return { image: file(source.path), article: file(source.articlePath) };
  }
  /** The file a kept link led to, wherever it is now. Undefined when it is gone: another file at its path is not it. */
  private alive(file: TFile | undefined): TFile | undefined { return file && this.app.vault.getAbstractFileByPath(file.path) === file ? file : undefined; }
  /** A kept note's text, its links changed that no longer lead to the file they led to. */
  private follow(kept: KeptNote): { text: string; count: number } {
    const from = kept.region.notePath, { metadataCache } = this.app;
    return rewriteLinks(textOf(kept.bytes), (link, isWiki) => {
      const file = this.alive(kept.links.get(link));
      if (!file || metadataCache.getFirstLinkpathDest(link, from) === file) return undefined;
      return metadataCache.fileToLinktext(file, from, isWiki && !/\.md$/i.test(link));
    });
  }

  /** A name another note has, or one that a link would take for another file: [[Eyes.png]] is the picture. */
  private isTaken(folder: string): (name: string) => boolean {
    return (name) => !!this.app.vault.getAbstractFileByPath(pathIn(folder, name)) || (name.includes('.') && this.app.vault.getFiles().some((file) => file.name.toLowerCase() === name.toLowerCase()));
  }

  private async moveTo(region: Region, title: string): Promise<Region> {
    if (title === region.title) return region;
    const notePath = pathIn(parentOf(region.notePath), title);
    await this.app.fileManager.renameFile(this.fileOf(region), notePath);
    this.forget(region.notePath);
    const renamed = { ...region, title, notePath };
    this.remember(renamed);
    return renamed;
  }

  private embeds(notePath: string, imagePath: string): boolean {
    const file = this.app.vault.getAbstractFileByPath(notePath);
    if (!isFile(file)) return false;
    return (this.app.metadataCache.getFileCache(file)?.embeds ?? []).some((embed) => this.app.metadataCache.getFirstLinkpathDest(embed.link.split('#')[0], notePath)?.path === imagePath);
  }

  /** `away` is the path of an image that is missing for now: a link that names it still means it. */
  private read(file: TFile, away?: string): Region | BrokenRegion | undefined {
    const properties = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!properties) return undefined;
    const isAway = (link: string) => away?.split('/').pop() === link.split('/').pop();
    return readRegion(properties, (link) => this.app.metadataCache.getFirstLinkpathDest(link, file.path)?.path ?? (isAway(link) ? away : undefined), file.path);
  }

  /** Takes a note's region, giving it a new id first when another note already holds that one. */
  private async adopt(file: TFile, region: Region | BrokenRegion): Promise<void> {
    const holder = this.regions.get(region.id)?.notePath ?? this.broken.get(region.id)?.notePath;
    if (holder && holder !== file.path) {
      const id = `${region.id}-${shortHash(file.path)}`;
      await this.app.fileManager.processFrontMatter(file, (properties: Record<string, unknown>) => { properties.region_id = id; });
      region = { ...region, id };
    }
    this.remember(region);
  }

  private remember(region: Region | BrokenRegion): void {
    if ('problem' in region) this.broken.set(region.id, region); else this.regions.set(region.id, region);
    this.idByPath.set(region.notePath, region.id);
    this.snapshot = undefined;
  }

  private forget(path: string): void {
    const id = this.idByPath.get(path);
    if (!id) return;
    this.idByPath.delete(path);
    if (this.regions.get(id)?.notePath === path) this.regions.set(id, undefined);
    if (this.broken.get(id)?.notePath === path) this.broken.delete(id);
    this.snapshot = undefined;
  }

  private require(id: string): Region {
    const region = this.regions.get(id);
    if (!region) throw new Error('This region could not be found. Its note may have been deleted or renamed outside Obsidian.');
    return region;
  }

  private fileOf(region: Region): TFile {
    const file = this.app.vault.getAbstractFileByPath(region.notePath);
    if (!isFile(file)) throw new Error(`The region note “${region.notePath}” is missing.`);
    return file;
  }

  /** A wikilink, because Obsidian tracks and renames only wikilinks in properties. */
  private link(path: string, from: string): string {
    const file = this.app.vault.getAbstractFileByPath(path);
    return `[[${isFile(file) ? this.app.metadataCache.fileToLinktext(file, from, true) : path}]]`;
  }
}
