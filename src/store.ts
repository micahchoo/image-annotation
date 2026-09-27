import type { App, TAbstractFile, TFile } from 'obsidian';
import type { BrokenRegion, Geometry, ImageRef, PathSnapshot, Region } from './types';
import { ensureFolder } from './folders';
import { snapshotSourceName } from './image-paths';
import { freeName, newRegionNote, readRegion, setShape } from './region-note';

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
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The regions, read from their notes. A region note is the only record of a region: this
 * store keeps a map of them for fast lookup and writes every change through Obsidian's own
 * file operations, so renames update links and deletions follow the owner's trash setting.
 */
export class RegionStore {
  private regions = new Map<string, Region>();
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
    const order = this.app.vault.getMarkdownFiles().map((file) => file.path);
    this.regions = new Map([...this.regions].sort(([, a], [, b]) => order.indexOf(a.notePath) - order.indexOf(b.notePath)));
  }

  allRegions(): Region[] { return [...this.regions.values()]; }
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
    const region = this.read(file);
    if (same(before, region)) return false;
    this.forget(file.path);
    if (region) await this.adopt(file, region);
    return true;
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
    const name = freeName(title, (candidate) => !!this.app.vault.getAbstractFileByPath(`${folder}/${candidate}.md`));
    const notePath = `${folder}/${name}.md`;
    const region: Region = { id: `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, title: name, notePath, source, geometry };
    await this.app.vault.create(notePath, newRegionNote(region, (path) => this.link(path, notePath)));
    this.remember(region);
    return region;
  }

  async setShape(id: string, geometry: Geometry): Promise<Region> {
    const region = this.require(id);
    await this.app.fileManager.processFrontMatter(this.fileOf(region), (properties: Record<string, unknown>) => setShape(properties, geometry));
    const updated = { ...region, geometry };
    this.remember(updated);
    return updated;
  }

  async rename(id: string, title: string): Promise<Region> {
    const region = this.require(id);
    const folder = parentOf(region.notePath);
    const name = freeName(title, (candidate) => candidate !== region.title && !!this.app.vault.getAbstractFileByPath(`${folder}/${candidate}.md`));
    if (name === region.title) return region;
    const notePath = folder ? `${folder}/${name}.md` : `${name}.md`;
    await this.app.fileManager.renameFile(this.fileOf(region), notePath);
    this.forget(region.notePath);
    const renamed = { ...region, title: name, notePath };
    this.remember(renamed);
    return renamed;
  }

  async remove(id: string): Promise<void> {
    const region = this.require(id);
    await this.app.fileManager.trashFile(this.fileOf(region));
    this.forget(region.notePath);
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

  private embeds(notePath: string, imagePath: string): boolean {
    const file = this.app.vault.getAbstractFileByPath(notePath);
    if (!isFile(file)) return false;
    return (this.app.metadataCache.getFileCache(file)?.embeds ?? []).some((embed) => this.app.metadataCache.getFirstLinkpathDest(embed.link.split('#')[0], notePath)?.path === imagePath);
  }

  private read(file: TFile): Region | BrokenRegion | undefined {
    const properties = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!properties) return undefined;
    return readRegion(properties, (link) => this.app.metadataCache.getFirstLinkpathDest(link, file.path)?.path, file.path);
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
    if (this.regions.get(id)?.notePath === path) this.regions.delete(id);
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
