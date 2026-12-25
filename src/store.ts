import { parseYaml, type App, type TAbstractFile, type TFile } from 'obsidian';
import type { BrokenRegion, Geometry, ImageRef, KeptNote, LastKnown, LineChange, NoteChange, NoteMove, PathSnapshot, Region, RestoredNote } from './types';
import { ensureFolder } from './folders';
import { geometryIsUsable } from './geometry';
import { snapshotSourceName } from './image-paths';
import { CROP_LANGUAGE, P, formatShape, idFromPath, isShapeLike, isWhole, linkTarget, linksImage, newRegionNote, parseShape, propertyText, readRegion, setShape, shapeOf, signsOf, swapShape, titleOf } from './region-note';
import { headOf, lineWith, propertyLine, swapLines, yamlOf } from './note-properties';
import { freeNoteName } from './note-names';
import { fileIn, inFile, isPdf, movedPath, pageIn, pageOfLink, pagePath, sayPath } from './page-paths';
import { isSameNote, linkTargets, rewriteLinks } from './note-links';
import { changeNote, outsideSeen, saveOpen } from './open-notes';
import { copyId, haveOneOrigin, isNamedAsCopy, whichNote, type RegionRef } from './same-region';

/** The plugin's folder, and the index inside it that Image Graph reads. Neither name may change. */
export const ROOT = 'Image Annotation';
export const INDEX_PATH = `${ROOT}/index.json`;

/** FNV-1a, as four base-36 characters: a short name for a path that every device computes alike. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash.toString(36).padStart(4, '0').slice(-4);
}

export const isFile = (file: TAbstractFile | null): file is TFile => !!file && 'extension' in file;
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
/** A note called `name` in `folder`, which is empty for the vault's root. */
const pathIn = (folder: string, name: string) => (folder ? `${folder}/${name}.md` : `${name}.md`);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const textOf = (bytes: ArrayBuffer) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
const sameBytes = (a: ArrayBuffer, b: ArrayBuffer) => { const x = new Uint8Array(a), y = new Uint8Array(b); return x.length === y.length && x.every((byte, index) => byte === y[index]); };

/** Where a YAML parser stopped, in lines of the note. The first line is the fence. */
const lineOfFault = (error: unknown): string => { const line = /at line (\d+)/.exec(error instanceof Error ? error.message : '')?.[1]; return line ? ` The fault is in line ${Number(line) + 1}, or just before it.` : ''; };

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
  private regions = new Map<string, Region>();
  /** The same regions in the order of the list, until they change. */
  private inOrder?: readonly Region[];
  private broken = new Map<string, BrokenRegion>();
  /** Which region each note path holds, readable or broken. */
  private idByPath = new Map<string, string>();
  private snapshot?: PathSnapshot;
  /** What each region note held when it could last be read, by path. Kept over a restart in the index. */
  private known = new Map<string, LastKnown>();
  /** The size in bytes of each file that the regions use: one renamed outside Obsidian still has it. For a page that is its PDF. */
  private sizes = new Map<string, number>();
  /** The images of regions that were in the vault since Obsidian started. Any other missing one can be on its way. */
  private here = new Set<string>();
  /** Region notes that Obsidian does not show, by path. */
  private hidden = new Map<string, BrokenRegion>();
  /** The ids of notes that cannot be read now, each with the note's path. */
  private held = new Map<string, string>();
  /** Where Obsidian renamed a region's note to, with the region_id it had. A name alone does not tell a renamed note from a copy. */
  private moved = new Map<string, string>();

  /** `folder` names where new region notes go; it is read at each creation, so a changed setting applies at once. */
  constructor(private readonly app: App, private readonly folder: () => string) {}

  /** Reads every note's properties from Obsidian's cache. `index` is the text of the last index, which knows what broken notes held. */
  async load(index?: string): Promise<void> {
    this.regions.clear(); this.broken.clear(); this.idByPath.clear(); this.held.clear(); this.snapshot = this.inOrder = undefined;
    this.recall(index);
    const found: Array<{ file: TFile; region: Region | BrokenRegion }> = [], unread: TFile[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const region = this.read(file);
      if (region) found.push({ file, region }); else if (this.mayBeUnread(file)) unread.push(file);
    }
    for (const file of unread) { const region = await this.inspect(file); if (region) found.push({ file, region }); }
    // A note copied with Obsidian's "Make a copy" carries its original's id. The shorter path
    // keeps it, which is the original, because Obsidian names a copy "Eyes 1".
    found.sort((a, b) => a.file.path.length - b.file.path.length || a.file.path.localeCompare(b.file.path));
    // A note that cannot be read now still has its id, whichever path is shorter.
    for (const { file, region } of found) if ('problem' in region && region.holds && !this.held.has(region.holds)) this.held.set(region.holds, file.path);
    for (const { file, region } of found) await this.adopt(file, region);
  }

  /**
   * In the order in which they were made, because a region_id begins with the time. The order in which Obsidian tells of
   * the notes is another one after each start. An id also stays when a region is renamed, reshaped or brought back.
   */
  allRegions(): Region[] { return [...this.inOrder ??= [...this.regions.values()].sort((a, b) => (a.id < b.id ? -1 : 1))]; }
  /** Every region that cannot be shown now, with the reason. One whose image went away while Obsidian runs is still a region, but it is here too. */
  brokenRegions(): BrokenRegion[] {
    const away = this.allRegions().filter(({ source }) => !this.fileAt(source.path)).map((region) => this.awayRegion(region)).filter((region) => region !== undefined);
    return [...this.broken.values(), ...away, ...this.hidden.values()];
  }
  lastKnown(notePath: string): LastKnown | undefined { return this.known.get(notePath); }
  /** The size an image has, or had when it was last there. */
  sizeOf(imagePath: string): number | undefined { const file = this.fileAt(imagePath); return file ? file.stat.size : this.sizes.get(fileIn(imagePath)); }
  /** The pictures in a file that regions, shown or broken, are on: the image itself, or pages of a PDF. */
  picturesIn(file: string): string[] { return this.imagePaths().paths.filter((path) => fileIn(path) === file); }
  /** Whether a region, shown or broken, needs this file. */
  usesImage(file: string): boolean { return this.picturesIn(file).length > 0; }
  getRegion(id: string): Region | undefined { return this.regions.get(id); }
  /** The region that a person has in hand, as it is now, wherever Obsidian moved its note. Undefined when that is not certain. */
  current(ref: RegionRef): Region | undefined { const found = this.meant(ref); return found && found !== 'unsure' && !('problem' in found) ? found : undefined; }
  regionAt(notePath: string): Region | BrokenRegion | undefined { const id = this.idByPath.get(notePath); return id ? this.regions.get(id) ?? this.broken.get(id) : undefined; }
  regionsForImage(path: string): Region[] { return this.allRegions().filter((region) => region.source.path === path); }

  /** The image paths the regions use, broken ones included, as one frozen snapshot until the regions change. */
  imagePaths(): PathSnapshot {
    return this.snapshot ??= Object.freeze({ paths: Object.freeze([...new Set([...this.allRegions().map((region) => region.source.path), ...[...this.broken.values(), ...this.hidden.values()].flatMap(({ notePath, imagePath }) => [imagePath, this.known.get(notePath)?.image]).filter((path) => path !== undefined)])]) });
  }

  /** Re-reads one note after it changed. True when the regions changed. */
  async noteChanged(file: TFile): Promise<boolean> {
    const before = this.regionAt(file.path);
    let region = this.read(file);
    // An image that is away for a moment, by sync or by hand, does not end its regions.
    if (region && 'problem' in region && before && 'source' in before && before.id === region.id && !this.fileAt(before.source.path)) region = this.read(file, before.source.path);
    if (!region && this.mayBeUnread(file)) region = await this.inspect(file);
    // Of two notes that are not whole and have one id, the second is kept by its path.
    if (same(before, before && region && before.id === idFromPath(file.path) ? { ...region, id: before.id } : region)) return this.learn(file, region);
    this.forget(file.path);
    if (region) await this.adopt(file, region);
    return true;
  }

  /** Re-reads one note after a file its links lead to came, went or moved. True when the regions changed. */
  async linksResolved(file: TFile): Promise<boolean> {
    const region = this.read(file);
    return !!region && (!('problem' in region) || !!region.takenBy) && this.noteChanged(file);
  }

  /** Reads again what an image decides by its size. A file that comes in parts had another size when it was first seen. */
  async imageChanged(path: string): Promise<boolean> {
    let isNew = false;
    for (const notePath of [...this.idByPath.keys()]) {
      const region = this.regionAt(notePath), file = region && 'problem' in region && region.takenBy && [region.takenBy, region.imagePath].some((used) => used !== undefined && fileIn(used) === path) ? this.app.vault.getAbstractFileByPath(notePath) : null;
      if (isFile(file) && await this.noteChanged(file)) isNew = true;
    }
    return isNew;
  }
  /** Whether an image was in the vault since Obsidian started. */
  wasHere(imagePath: string): boolean { return this.here.has(fileIn(imagePath)); }

  /** Follows an image or a source note to its new path. Obsidian changes the link in the region note, if it must, later. */
  fileRenamed(oldPath: string, path: string): boolean {
    for (const last of this.known.values()) last.image = movedPath(last.image, oldPath, path);
    if (this.here.has(oldPath)) this.here.add(path);
    const size = this.sizes.get(oldPath);
    if (size !== undefined) { this.sizes.delete(oldPath); this.sizes.set(path, size); }
    const uses = this.allRegions().filter(({ source }) => fileIn(source.path) === oldPath || source.articlePath === oldPath);
    const now = (old: string) => movedPath(old, oldPath, path);
    for (const region of uses) this.remember({ ...region, source: { ...region.source, path: now(region.source.path), ...(region.source.articlePath ? { articlePath: now(region.source.articlePath) } : {}) } });
    return uses.length > 0;
  }

  /** Takes the size of an image that was deleted: as a deletion, a rename outside Obsidian looks the same. */
  imageRemoved(file: TFile): void { if (this.usesImage(file.path)) this.sizes.set(file.path, file.stat.size); }

  noteRemoved(path: string): boolean {
    if (!this.idByPath.has(path)) return false;
    this.forget(path);
    return true;
  }

  async noteRenamed(file: TFile, oldPath: string): Promise<boolean> {
    const last = this.known.get(oldPath), id = this.idByPath.get(oldPath);
    if (id) this.moved.set(file.path, id);
    if (last) { this.known.delete(oldPath); this.known.set(file.path, last); }
    const moved = this.noteRemoved(oldPath);
    return (await this.noteChanged(file)) || moved;
  }

  async create(source: ImageRef, geometry: Geometry, title: string, folder = this.folder()): Promise<Region> {
    await ensureFolder(this.app, folder);
    const name = freeNoteName(this.app, title);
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
  async setShape(ref: string | RegionRef, shape: Geometry | string, expected?: string): Promise<{ region: Region; before: string; after: string }> {
    const region = this.require(ref), after = typeof shape === 'string' ? shape : formatShape(shape);
    // Read it as every later reader will, before it is written: a shape that rounds to nothing is no region.
    const geometry = parseShape(after);
    let before = '';
    const check = (found: string) => { if (expected !== undefined && found !== expected) throw new Refused('its shape was changed somewhere else'); before = found; };
    let unusual = false;
    await changeNote(this.app, this.fileOf(region), (text) => {
      const found = shapeOf(text), id = propertyLine(text, P.id);
      if (typeof id !== 'string' && id.value && !haveOneOrigin(id.value, region.id)) throw new Refused('another region is in its note now');
      if (found === undefined) { unusual = true; return text; }
      check(found); return swapShape(text, after);
    });
    // The property is written in a way only a YAML parser reads. Obsidian's own then rewrites the properties.
    if (unusual) await this.app.fileManager.processFrontMatter(this.fileOf(region), (properties: Record<string, unknown>) => { check(String(properties.shape)); setShape(properties, after); });
    const updated = { ...region, geometry };
    this.remember(updated);
    return { region: updated, before, after };
  }

  /** Names a region, numbered when another note has the name, in any folder. */
  async rename(ref: string | RegionRef, title: string): Promise<Region> {
    const region = this.require(ref);
    return this.moveTo(region, freeNoteName(this.app, title, region.notePath));
  }

  /** Gives a region called `expected` exactly the name `title`, or refuses. */
  async renameBack(ref: string | RegionRef, title: string, expected: string): Promise<Region> {
    const region = this.checkName(ref, title, expected);
    return this.moveTo(region, title);
  }

  /** Refuses when `renameBack` would. */
  checkName(ref: string | RegionRef, title: string, expected: string): Region {
    const region = this.require(ref);
    if (region.title !== expected) throw new Refused(`it was renamed to “${region.title}” somewhere else`);
    const path = pathIn(parentOf(region.notePath), title);
    if (this.app.vault.getAbstractFileByPath(path)) throw new Refused(`another note is now at “${path}”. Rename or move that note, then try again`, true);
    return region;
  }

  /** The region's note as it is now, unsaved words included, so it can be brought back or compared. */
  async keep(ref: string | RegionRef): Promise<KeptNote> {
    const region = this.require(ref), file = this.fileOf(region);
    await saveOpen(this.app, file);
    const bytes = await this.app.vault.readBinary(file), { ctime, mtime } = file.stat;
    return { region, bytes, dates: { ctime, mtime }, ...this.filesOf(region), links: linkTargets(textOf(bytes), (path) => this.app.metadataCache.getFirstLinkpathDest(path, file.path)) };
  }

  /**
   * Deletes a region's note as the owner's trash setting says, and returns it as it was. With
   * `expected`, refuses when the note holds anything else. Links that followed a moved file do not count.
   */
  async remove(ref: string | RegionRef, expected?: KeptNote): Promise<KeptNote> {
    const kept = await this.keep(ref), file = this.fileOf(kept.region);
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
    const held = this.holderOf(region.id);
    // A copy that came while the note was away has its region_id for now. It gives it back.
    if (held && !this.isOnlyCopy(held, path, region.id)) throw new Refused(`it is already back, at “${held}”`);
    if (this.app.vault.getAbstractFileByPath(path) || await this.app.vault.adapter.exists(path)) throw new Refused(`another note is now at “${path}”. Rename or move that note, then try again`, true);
    const folder = parentOf(path);
    if (folder) await ensureFolder(this.app, folder);
    const { text, count } = this.follow(kept);
    const bytes = count ? new TextEncoder().encode(text).buffer : kept.bytes;
    await this.app.vault.createBinary(path, bytes, count ? { ctime: dates.ctime, mtime: Date.now() } : dates);
    const now = (file?: TFile) => file && (this.alive(file) ?? this.app.metadataCache.getFirstLinkpathDest(file.name, path))?.path;
    const file = now(kept.image), image = file && inFile(region.source.path, file), article = now(kept.article);
    if (!image) { await this.take({ id: region.id, notePath: path, fault: 'image', problem: `The image “${sayPath(region.source.path)}” is not in this vault.`, imagePath: region.source.path, geometry: region.geometry }); return { note: { ...kept, bytes }, followed: count }; }
    const source: ImageRef = { ...region.source, path: image };
    if (article) source.articlePath = article; else delete source.articlePath;
    const restored = { ...region, source };
    await this.take(restored);
    return { note: { region: restored, bytes, dates, ...this.filesOf(restored), links: linkTargets(text, (link) => this.app.metadataCache.getFirstLinkpathDest(link, path)) }, region: restored, followed: count };
  }

  /** A region that can be changed, or the reason why not. */
  standing(ref: string | RegionRef): Region {
    const found = this.find(ref);
    if (!found) throw new Refused('its note is not in the vault any more');
    if ('problem' in found) throw new Refused(`its note cannot be read as a region. ${found.problem} Correct that, then try again`, true);
    return found;
  }

  /**
   * Repairs a broken region's note: `edit` reads the note as it is at the moment of writing, and
   * names the lines to change, or refuses. No other byte changes. `asIs` writes the lines with their own line ends.
   */
  async changeLines(file: TFile, id: string, edit: (text: string) => { before: string; after: string }, asIs = false): Promise<LineChange> {
    const last = this.known.get(file.path);
    let change: LineChange | undefined;
    await changeNote(this.app, file, (text) => {
      const lines = edit(text), next = swapLines(text, lines.before, lines.after, asIs);
      if (next === undefined) throw new Refused('its properties were changed somewhere else');
      change = { file, id, before: next.before, after: next.after, ...(last ? { last: { ...last } } : {}) };
      return next.text;
    });
    return change!;
  }

  /** Gives a hidden note a name that Obsidian shows. Only while it still holds a region. */
  async showHidden(notePath: string): Promise<NoteMove> {
    if (!await this.readHidden(notePath)) throw new Refused('the hidden note is not there any more, or it was changed');
    return this.move({ from: notePath, to: pathIn(parentOf(notePath), freeNoteName(this.app, titleOf(notePath))) });
  }

  /** Takes a repair back, or makes it again. Refuses when the note does not hold what the repair wrote. */
  async turnBack(change: NoteChange, back: boolean): Promise<NoteChange> {
    if (!('file' in change) && 'answer' in change) { change.answer[back ? 'undo' : 'redo'](); return change; }
    if ('from' in change) { if (back) await this.move({ from: change.to, to: change.from }); else await this.move(change); return change; }
    const held = this.alive(change.file) ? undefined : this.find({ id: change.id, notePath: change.file.path })?.notePath, found = held ? this.app.vault.getAbstractFileByPath(held) : null;
    const file = this.alive(change.file) ?? (isFile(found) ? found : undefined);
    if (!file) throw new Refused('its note is not in the vault any more');
    const [before, after] = back ? [change.after, change.before] : [change.before, change.after];
    const now = this.known.get(file.path);
    // Before the write, because Obsidian can read the note before the write returns.
    if (back && change.last) this.known.set(file.path, { ...change.last });
    try { await this.changeLines(file, change.id, () => ({ before, after }), true); }
    catch (error) { if (now) this.known.set(file.path, now); throw error; }
    // The note is the change. When what the plugin remembered was removed since, nothing is left to take back.
    try { change.answer?.[back ? 'undo' : 'redo'](); } catch (error) { if (!(error instanceof Refused)) throw error; }
    return { ...change, file };
  }

  /**
   * Looks for region notes with a leading dot in their names, in the folders that hold regions:
   * version 0.3.0 could make one. Obsidian does not list them, so they are read from the disk. Not part
   * of `load`, because the disk is slow and nothing else waits for them. True when they changed.
   */
  async findHidden(): Promise<boolean> {
    const folders = new Set([this.folder(), ...[...this.idByPath.keys()].map(parentOf)]), found = new Map<string, BrokenRegion>();
    for (const folder of folders) {
      if (folder && !this.app.vault.getAbstractFileByPath(folder)) continue;
      const { files } = await this.app.vault.adapter.list(folder || '/');
      for (const path of files.filter((path) => /(^|\/)\.[^/]*\.md$/i.test(path))) {
        const region = await this.readHidden(path);
        if (region) found.set(path, region);
      }
    }
    if (same([...found], [...this.hidden])) return false;
    this.hidden = found; this.snapshot = undefined;
    return true;
  }

  /** A new note beside the original, with the same image and shape and none of its text. */
  async duplicate(ref: string | RegionRef): Promise<Region> {
    const region = this.require(ref);
    return this.create(region.source, region.geometry, region.title, parentOf(region.notePath) || this.folder());
  }

  /** The cache Image Graph reads: index version 1, with the connections of the old model left empty. */
  indexText(answers: object = {}): string {
    const regions = this.allRegions().map(({ id, title, notePath, source, geometry }) => ({ id, title, notePath, source, geometry }));
    const known = this.rememberable(), lastKnown = Object.keys(answers).length ? { ...known, answers } : known;
    return `${JSON.stringify({ version: 1, regions, connections: [], ...(lastKnown ? { lastKnown } : {}) }, null, 2)}\n`;
  }
  /** What only this plugin reads from the index: the size of each image, the link of each region, and what the notes that cannot be shown were. No property of the owner. */
  private rememberable(): object | undefined {
    const images: Record<string, number> = {};
    for (const path of new Set(this.imagePaths().paths.map(fileIn))) { const size = this.sizeOf(path); if (size !== undefined) images[path] = size; }
    const links: Record<string, string> = {}, regions: object[] = [];
    for (const [notePath, id] of this.idByPath) {
      const last = this.known.get(notePath);
      if (!last) continue;
      if (this.regions.get(id)) { if (last.link !== undefined) links[notePath] = last.link; } else regions.push({ notePath, ...last });
    }
    return Object.keys(images).length || Object.keys(links).length || regions.length ? { images, links, regions } : undefined;
  }
  /** Takes what an index says of the notes as they were. The notes are the record: what is damaged or strange in it says nothing. */
  private recall(index?: string): void {
    type Entry = Record<string, unknown>;
    const entry = (value: unknown): Entry => (value && typeof value === 'object' && !Array.isArray(value) ? value as Entry : {}), list = (value: unknown): Entry[] => (Array.isArray(value) ? value.map(entry) : []);
    let value: Entry;
    try { value = entry(JSON.parse(index ?? '{}')); } catch { return; }
    const last = entry(value.lastKnown), links = new Map(Object.entries(entry(last.links))), text = (part: unknown) => (typeof part === 'string' ? part : undefined);
    for (const { notePath, id, source, geometry, ...held } of [...list(value.regions), ...list(last.regions)]) {
      try {
        const image = text(entry(source).path) ?? text(held.image), shape = geometry ? geometry as Geometry : parseShape(held.shape);
        if (typeof notePath !== 'string' || typeof id !== 'string' || !image || !geometryIsUsable(shape)) continue;
        const link = text(held.link) ?? text(links.get(notePath));
        this.known.set(notePath, { id, image, geometry: shape, ...(link === undefined ? {} : { link }) });
      } catch { /* An entry that is no region tells nothing. */ }
    }
    for (const [path, size] of Object.entries(entry(last.images))) if (typeof size === 'number') this.sizes.set(path, size);
  }

  /**
   * The note an image came from, when the editor was not opened from it. Another region of the
   * same image knows it, a snapshot's name starts with it, or exactly one note embeds the image in its text. A region note or an
   * Image Graph note links the image only in a property, so neither counts. When several notes
   * embed it, only the owner knows which one it came from: `choose` lists them.
   */
  sourceNoteOf(imagePath: string): { known?: string; choose?: string[] } {
    const file = fileIn(imagePath), known = [...this.regionsForImage(imagePath), ...this.allRegions().filter(({ source }) => fileIn(source.path) === file)].find((region) => region.source.articlePath)?.source.articlePath;
    if (known) return { known };
    const named = snapshotSourceName(imagePath);
    const fromName = named === undefined ? undefined : this.app.metadataCache.getFirstLinkpathDest(named, imagePath)?.path;
    if (fromName) return { known: fromName };
    const embedding = Object.entries(this.app.metadataCache.resolvedLinks)
      .filter(([from, links]) => links[file] && this.embeds(from, imagePath))
      .map(([from]) => from);
    if (embedding.length === 1) return { known: embedding[0] };
    return embedding.length ? { choose: embedding.sort() } : {};
  }

  private filesOf({ source }: Region): { image?: TFile; article?: TFile } {
    const file = (path?: string) => { const found = path ? this.app.vault.getAbstractFileByPath(path) : null; return isFile(found) ? found : undefined; };
    return { image: file(fileIn(source.path)), article: file(source.articlePath) };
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

  private async moveTo(region: Region, title: string): Promise<Region> {
    if (title === region.title) return region;
    const notePath = pathIn(parentOf(region.notePath), title);
    const file = this.fileOf(region);
    await outsideSeen(this.app, file);
    await this.app.fileManager.renameFile(file, notePath);
    this.forget(region.notePath); this.moved.set(notePath, region.id);
    const renamed = { ...region, title, notePath };
    this.remember(renamed);
    return renamed;
  }

  private embeds(notePath: string, imagePath: string): boolean {
    const file = this.app.vault.getAbstractFileByPath(notePath);
    if (!isFile(file)) return false;
    return (this.app.metadataCache.getFileCache(file)?.embeds ?? []).some(({ link }) => this.app.metadataCache.getFirstLinkpathDest(link.split('#')[0], notePath)?.path === fileIn(imagePath) && (pageOfLink(link) ?? pageIn(imagePath)?.page) === pageIn(imagePath)?.page);
  }

  /** `away` is the path of an image that is missing for now: a link that names it still means it. */
  private read(file: TFile, away?: string): Region | BrokenRegion | undefined {
    const properties = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!properties) return undefined;
    const awayFile = away && fileIn(away), isAway = (link: string) => awayFile?.split('/').pop() === link.split('/').pop();
    const region = readRegion(properties, (link) => this.app.metadataCache.getFirstLinkpathDest(link, file.path)?.path ?? (isAway(link) ? awayFile : undefined), file.path, { isKnown: this.known.has(file.path) });
    if (!region) return undefined;
    if (!('problem' in region)) return this.onAnother(region, propertyText(properties[P.image])) ?? region;
    if (region.fault !== 'image') return region;
    const was = this.whereWas(linkTarget(region.found ?? ''), file.path), page = pageOfLink(region.found ?? ''), imagePath = was && isPdf(was) && page ? pagePath(was, page) : was;
    return imagePath ? { ...region, imagePath } : region;
  }

  /**
   * A region whose link, though nobody changed it, now finds another image with the name of its own:
   * its own is gone, or Obsidian prefers the other. A link that the owner changed since is their word,
   * and a file with the same size is the image itself, moved or copied.
   */
  private onAnother({ id, notePath, source, geometry }: Region, link: string): BrokenRegion | undefined {
    const last = this.known.get(notePath), { path } = source;
    if (!last || fileIn(last.image) === fileIn(path) || last.link !== linkTarget(link)) return undefined;
    const isThere = !!this.fileAt(last.image), had = this.sizeOf(last.image), has = this.sizeOf(path);
    if (had === undefined || has === undefined || had === has) return undefined;
    return { id, notePath, fault: 'image', problem: `${isThere ? `The image of this region is “${sayPath(last.image)}”.` : `The image “${sayPath(last.image)}” is not in this vault.`} The link now finds another image with its name, “${sayPath(path)}”.`, found: link, imagePath: last.image, takenBy: path, geometry };
  }

  /** A region that is still remembered though its image is not there. Undefined when its link has found another image. */
  private awayRegion(region: Region): BrokenRegion | undefined {
    const file = this.app.vault.getAbstractFileByPath(region.notePath), now = isFile(file) ? this.read(file) : undefined;
    return now && 'problem' in now ? { ...now, imagePath: now.imagePath ?? region.source.path } : undefined;
  }

  /** Whether only a note's text can tell if it is a region note. Reads no file. */
  private mayBeUnread(file: TFile): boolean {
    const cache = this.app.metadataCache.getFileCache(file), sections = cache?.sections ?? [], [first] = sections, isKnown = this.known.has(file.path);
    if (!cache) return false;
    if (cache.frontmatter) {
      // Obsidian's cache holds no language of a code block. It decides only beside one other sign. An image alone is
      // common in other people's notes, so there the block must stand where the plugin puts it.
      const { id, image, shape } = signsOf(cache.frontmatter);
      return sections.some(({ type }) => type === 'code') && (isKnown || id || shape || (image && sections[1]?.type === 'code'));
    }
    // Properties that do not parse, or a first line “---” without a second.
    return isKnown || (first?.position.start.line === 0 && (first.type === 'yaml' || first.type === 'thematicBreak'));
  }

  /** Reads such a note's text, to tell a region note from any other. */
  private async inspect(file: TFile): Promise<Region | BrokenRegion | undefined> {
    let text: string;
    try { text = await this.app.vault.cachedRead(file); } catch { return undefined; }
    // The note can have changed while it was read.
    return this.read(file) ?? (this.mayBeUnread(file) ? this.readText(text, file.path) : undefined);
  }

  /** The region that a note's text describes, for a note that Obsidian's cache cannot tell about. */
  readText(text: string, notePath: string): Region | BrokenRegion | undefined {
    const head = headOf(text), last = this.known.get(notePath), broken = (problem: string): BrokenRegion => {
      const written = /^["']?region_id["']?[ \t]*:[ \t]*["']?([^\s"'#]+)/m.exec(head ?? text)?.[1], holds = last?.id ?? written;
      return { id: idFromPath(notePath), notePath, fault: 'properties', problem, ...(last ? { imagePath: last.image } : {}), ...(holds ? { holds } : {}) };
    };
    const gone = 'The properties of this note are gone. Obsidian can have an older version of it. To look for one, run the command “File recovery: Open local history”.';
    const hasBlock = new RegExp(`^(?:\`{3,}|~{3,})[ \\t]*${CROP_LANGUAGE}\\b`, 'm').test(text);
    // The signs in lines that no parser reads. The first of two lines with one name is enough.
    const lineOf = (key: string) => new RegExp(`^["']?${key}["']?[ \\t]*:[ \\t]*(.*?)\\r?$`, 'm').exec(head ?? text)?.[1] ?? '', lines = [lineOf(P.id), lineOf(P.image), lineOf(P.shape)];
    const signs = [!!lines[0], linksImage(lines[1]), isShapeLike(lines[2]), hasBlock].filter(Boolean).length;
    const isOurs = signs >= (last ? 1 : 2) && !lines.some((line) => /\{\{|<%/.test(line));
    if (head === undefined) {
      if (/^\uFEFF?---[ \t]*\r?\n/.test(text)) return isOurs ? broken('The line “---” that ends the properties is missing.') : undefined;
      // Without its properties such a note can also be one that writes about the block. It is a region note only when it was one.
      if (!last || (text.trim() && !isOurs)) return undefined;
      return broken(signs > (hasBlock ? 1 : 0) ? 'The line “---” before the properties is missing.' : gone);
    }
    let properties: unknown;
    try { properties = parseYaml(yamlOf(head)) as unknown; } catch (error) { return isOurs ? broken(`Obsidian cannot read its properties.${lineOfFault(error)}`) : undefined; }
    if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return last && hasBlock ? broken(gone) : undefined;
    return readRegion(properties as Record<string, unknown>, (link) => this.app.metadataCache.getFirstLinkpathDest(link, notePath)?.path, notePath, { hasBlock, isKnown: !!last });
  }

  private async readHidden(path: string): Promise<BrokenRegion | undefined> {
    let region: Region | BrokenRegion | undefined;
    try { region = this.readText(await this.app.vault.adapter.read(path), path); } catch { return undefined; }
    // The hidden file that some sync programs keep beside a note is a copy, not a lost region.
    if (!region || this.regions.get(region.id) || this.broken.has(region.id)) return undefined;
    const imagePath = 'problem' in region ? region.imagePath : region.source.path;
    return { id: idFromPath(path), notePath: path, fault: 'hidden', problem: 'The name of this note starts with a dot, so Obsidian does not show it.', ...(imagePath ? { imagePath } : {}), ...(region.geometry ? { geometry: region.geometry } : {}) };
  }

  private async move({ from, to }: NoteMove): Promise<NoteMove> {
    const { adapter } = this.app.vault;
    if (!await adapter.exists(from)) throw new Refused('its note is not there any more');
    if (await adapter.exists(to)) throw new Refused(`another note is now at “${to}”. Rename or move that note, then try again`, true);
    await adapter.rename(from, to);
    return { from, to };
  }

  /** The text of a note, with what is typed in an open editor and not saved yet. */
  async textNow(file: TFile): Promise<string> { await saveOpen(this.app, file); return this.app.vault.read(file); }

  /** The path of a missing file when it was last seen, from the link a note still has to it. */
  private whereWas(link: string, notePath: string): string | undefined {
    const isIt = (path: string) => path === link || path.endsWith(`/${link}`), known = this.known.get(notePath)?.image, last = known && fileIn(known);
    if (last && isIt(last)) return last;
    const seen = [...this.sizes.keys()].filter((path) => isIt(path) && !this.app.vault.getAbstractFileByPath(path));
    return seen.length === 1 ? seen[0] : undefined;
  }

  /**
   * Takes a note's region, giving it a new id first when another note already holds that one. Only a
   * whole region gets an id unasked: any other note can be another person's, so it is known by its path.
   */
  private async adopt(file: TFile, region: Region | BrokenRegion): Promise<void> {
    const holder = this.holderOf(region.id) ?? this.held.get(region.id);
    // A sync can move a note aside as its copy, and put the note back a moment later. The note keeps its region_id, not the one that was there first.
    if (holder && this.holderOf(region.id) && isWhole(region) && this.known.get(file.path)?.id === region.id && this.isOnlyCopy(holder, file.path, region.id)) { await this.take(region); this.learn(file, region); return; }
    if (holder && holder !== file.path && !isWhole(region)) region = { ...region, id: idFromPath(file.path) };
    else if (holder && holder !== file.path) {
      const { id: shared } = region, id = copyId(shared, shortHash(file.path));
      let unusual = false;
      await changeNote(this.app, file, (text) => {
        const found = propertyLine(text, P.id);
        if (typeof found === 'string') { unusual = true; return text; }
        return (found.value === shared ? swapLines(text, found.line, lineWith(found.line, id))?.text : undefined) ?? text;
      });
      if (unusual) await this.app.fileManager.processFrontMatter(file, (properties: Record<string, unknown>) => { properties[P.id] = id; });
      region = { ...region, id };
    }
    this.remember(region);
    this.learn(file, region);
  }

  /** The path of the note that has this region_id now. */
  private holderOf(id: string): string | undefined { return this.regions.get(id)?.notePath ?? this.broken.get(id)?.notePath; }
  /** Whether a note that has the region_id of the one at `path` is only a copy of it: by its name, and Obsidian did not rename the note to it. */
  private isOnlyCopy(holder: string, path: string, id: string): boolean { return isNamedAsCopy(holder, path) && this.moved.get(holder) !== id; }
  /** Remembers a region whose region_id a copy can have. Then the copy gets another. */
  private async take(region: Region | BrokenRegion): Promise<void> {
    const holder = this.holderOf(region.id), copy = holder && holder !== region.notePath ? this.regionAt(holder) : undefined;
    if (copy) this.forget(copy.notePath);
    this.remember(region);
    const file = copy && this.app.vault.getAbstractFileByPath(copy.notePath);
    if (copy && file && isFile(file)) await this.adopt(file, copy);
  }

  private remember(region: Region | BrokenRegion): void {
    if ('problem' in region) { this.broken.set(region.id, region); if (region.holds && !this.held.has(region.holds)) this.held.set(region.holds, region.notePath); }
    else {
      this.regions.set(region.id, region); this.known.set(region.notePath, { ...this.known.get(region.notePath), id: region.id, image: region.source.path, geometry: region.geometry });
      const size = this.sizeOf(region.source.path);
      if (size !== undefined) this.sizes.set(fileIn(region.source.path), size);
    }
    const image = 'problem' in region ? region.imagePath : region.source.path;
    if (image && this.fileAt(image)) this.here.add(fileIn(image));
    this.idByPath.set(region.notePath, region.id);
    this.snapshot = this.inOrder = undefined;
  }

  /** Keeps the link of a region that can be shown, to tell later if the owner changed it. True when it is another one. */
  private learn(file: TFile, region?: Region | BrokenRegion): boolean {
    const last = this.known.get(file.path), properties = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!region || 'problem' in region || !last || !properties) return false;
    const link = linkTarget(propertyText(properties[P.image])), isNew = link !== last.link;
    last.link = link;
    return isNew;
  }

  private forget(path: string): void {
    const id = this.idByPath.get(path);
    if (!id) return;
    this.idByPath.delete(path);
    if (this.regions.get(id)?.notePath === path) this.regions.delete(id);
    const broken = this.broken.get(id);
    if (broken?.notePath === path) { this.broken.delete(id); if (broken.holds && this.held.get(broken.holds) === path) this.held.delete(broken.holds); }
    this.snapshot = this.inOrder = undefined;
  }

  private meant(ref: RegionRef) { const other = this.regions.get(ref.id) ?? this.broken.get(ref.id); return whichNote(ref, this.regionAt(ref.notePath), other, !!other && this.moved.get(other.notePath) === ref.id); }
  /** The region that is meant now, readable or not. An id alone means the note that has it. Refuses when only a copy can be meant. */
  private find(ref: string | RegionRef): Region | BrokenRegion | undefined {
    if (typeof ref === 'string') return this.regions.get(ref) ?? this.broken.get(ref);
    const found = this.meant(ref);
    if (found === 'unsure') throw new Refused(`the note “${ref.notePath}” is not in the vault now, and “${this.holderOf(ref.id)}” can be a copy of it`, true);
    return found;
  }

  private require(ref: string | RegionRef): Region {
    const region = this.find(ref);
    if (!region || 'problem' in region) throw new Error('This region could not be found. Its note may have been deleted or renamed outside Obsidian.');
    return region;
  }

  private fileOf(region: Region): TFile {
    const file = this.app.vault.getAbstractFileByPath(region.notePath);
    if (!isFile(file)) throw new Error(`The region note “${region.notePath}” is missing.`);
    return file;
  }

  /** A wikilink, because Obsidian tracks and renames only wikilinks in properties. */
  private link(path: string, from: string): string { return `[[${this.linkText(path, from)}]]`; }
  /** The shortest path that leads to a file from a note, and the page when it is one. */
  linkText(path: string, from: string): string {
    const file = this.fileAt(path);
    return file ? inFile(path, this.app.metadataCache.fileToLinktext(file, from, true)) : path;
  }
  /** The file of a picture: the image, or the PDF of a page. */
  private fileAt(path: string): TFile | undefined { const file = this.app.vault.getAbstractFileByPath(fileIn(path)); return isFile(file) ? file : undefined; }
}
