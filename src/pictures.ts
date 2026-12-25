import { Platform, type App, type TFile } from 'obsidian';
import type { Answer, Geometry, Region } from './types';
import { STEPS } from './history';
import { isFile, Refused, type RegionStore } from './store';
import { formatShape } from './region-note';
import { fileIn, movedPath } from './page-paths';
import { DIGITS } from './pixels';
import { greyOfSmall, readPicture, type Picture, type Unread } from './picture-read';
import type { Shelf } from './picture-shelf';
import { judge } from './picture-match';

/** Milliseconds without news before a picture is looked at, and after the start. A sync brings pictures and notes one by one. */
const QUIET = 10_000, START = 20_000;
/** How long the memory of a region stays whose note is not there. */
const GONE = 30 * 86_400_000;
/** Shapes that are remembered for one region: more than any undo can go back. Pictures for one shape, and how many of them a changed picture is compared with. */
const SHAPES = 2 * STEPS, PICTURES = 20, COMPARED = 3;
/** Marks a picture that a shape was drawn on, and that was replaced before it was read. It is equal to no picture, so the region is asked for. */
const NEVER_READ = '?';
/** How long a file without its end is waited for, and how many are kept meanwhile. Then it is taken as it is: that is what the owner sees too. */
const PART = 60_000, PARTS = 20;

interface ImageRecord { path: string; size: number; mtime: number; hash: string; width: number; height: number }
/** Whether a shape is known to be right on the picture `now`, and if the owner was told that it is not. */
interface Said { now: string; isRight: boolean; isTold?: boolean; /** The owner had the list on the screen since. */ isSeen?: boolean }
/**
 * A shape a region had, and the pictures it was accepted on, the latest first: it was drawn on them, or the owner said that it is right.
 * This is the only thing that closes a question. It names pictures by what is in them, never by a path, and only the undo of an answer takes one out.
 */
interface Drawn { shape: string; on: string[]; said?: Said }
/** A shape is right on the file as it was then. `on` is the picture in it, when that is known. */
interface Claim { seen: string; on?: string }
interface RegionRecord { id: string; /** The image file it was last right on. It is there for words and for copies of a region, and decides nothing. */ path: string; /** The latest first. */ drawn: Drawn[]; gone?: number }
/** A claim, or an answer that the index does not hold yet. */
type ClaimRecord = { key: string; seen: string } | { id: string; given: Answers[string] | null };
interface CopyRecord { hash: string; width: number; height: number; small: ArrayBuffer }

/** A picture that is not the one its regions were drawn on. */
export interface PictureChange {
  path: string; was: { hash: string; width: number; height: number }; now: { hash: string; width: number; height: number };
  /** The other image file, still in the vault, that the regions were on. Then this file did not change: a link was led to it. */
  from?: string;
  /** The regions that are not known to be right on it, each with its shape as text. */
  regions: Array<{ region: Region; shape: string }>;
  /** The file changed again and was not looked at since. Nothing can be answered. */
  isOpen: boolean;
}
/** The owner said that a shape is right on a picture. Kept in the index too, so that another device does not ask again. */
export type Answers = Record<string, [shape: string, picture: string]>;

interface Host {
  /** Regions on changed pictures of which the owner has not heard. */
  tell(fresh: PictureChange[]): void;
  /** False when the owner would not see it now. It stays news, and `news` asks again. */
  canTell?(): boolean;
  /** What `changes` gives is not what it was. */
  changed(): void;
  /** `path` is that of the file, or of a page in it. */
  read?(app: App, file: TFile, path: string): Promise<Picture | Unread>;
  grey?: typeof greyOfSmall;
}

/**
 * Knows on which picture each region was drawn, and finds out what it means for the region when the file holds another.
 * It reads a file only when its size or date is not what it was, one at a time, with rests between.
 */
export class Pictures {
  private images = new Map<string, ImageRecord>();
  private regions = new Map<string, RegionRecord>();
  private sizes = new Map<string, { width: number; height: number }>();
  /** The pictures of which a small copy is kept. */
  private copies = new Set<string>();
  private doing = new Map<string, Promise<'same' | 'changed' | 'part' | Unread>>();
  private timer: number | undefined;
  private working?: Promise<void>;
  private isStarted = false; private isStopped = false; private isTidy = false;
  private again = false; private hasNews = false;
  /** Files that were renamed before the memory was read. */
  private early: Array<[string, string]> = [];
  /** The size and date at which a file was not the same before and after it was read. */
  private changing = new Map<string, string>();
  /** Files that gave no picture, as they were then, so that they are not read at every turn. */
  private unread = new Map<string, { stamp: string; why: Unread }>();
  /** Pictures from files without an end, until more comes or it is late. Each file is read once. */
  private parts = new Map<string, { stamp: string; until: number; picture: Picture }>();
  /** Files that were read once more because their copy could not be kept. */
  private retried = new Set<string>();
  /** When each file was read in the last minutes. One that is written at every save is not read at every save. */
  private reads = new Map<string, number[]>();
  /** Answers given here that the index does not hold yet. Null takes one back. */
  private given = new Map<string, Answers[string] | null>();
  private heardOf: Answers = {};
  /** Shapes that were drawn here on a file that was not read yet, each with the file as it was on the screen. */
  private mine = new Map<string, Claim>();
  /** What each file held since Obsidian started: the picture for each size and date it had. */
  private held = new Map<string, Map<string, string>>();

  constructor(private readonly app: App, private readonly store: RegionStore, private readonly shelf: Shelf, private readonly host: Host) {}

  async start(answers: Answers): Promise<void> {
    this.heardOf = answers;
    for (const record of await this.shelf.all<ImageRecord>('images')) { this.images.set(record.path, record); this.hold(record); }
    for (const record of await this.shelf.all<RegionRecord>('regions')) this.regions.set(record.id, record);
    this.copies = new Set(await this.shelf.keys('copies'));
    for (const record of await this.shelf.all<ClaimRecord>('claims')) { if ('key' in record) { if (!this.mine.has(record.key)) this.mine.set(record.key, { seen: record.seen }); } else if (!this.given.has(record.id)) this.given.set(record.id, record.given); }
    this.settleGiven(answers);
    for (const { drawn } of this.regions.values()) for (const held of drawn) if (held.said) await this.sizeOf(this.measure(held));
    this.isStarted = true;
    for (const [oldPath, path] of this.early.splice(0)) this.renamed(oldPath, path);
    this.arm(START);
    if (this.given.size || this.changes().length) this.host.changed();
  }
  stop(): void { this.isStopped = true; window.clearTimeout(this.timer); this.shelf.close(); }
  /** Removes all that is remembered. */
  async forget(): Promise<void> { this.stop(); await this.working?.catch(() => undefined); await this.shelf.destroy(); }

  /** Something about the regions or their images changed. */
  changed(): void { if (this.isStarted) this.arm(QUIET); }
  private arm(wait: number): void { window.clearTimeout(this.timer); this.timer = this.isStopped ? undefined : window.setTimeout(() => { this.timer = undefined; void this.settle(); }, wait); }

  /** Looks at one picture now: the owner has it open, and can draw on it. */
  async look(path: string): Promise<void> {
    const image = this.current(path);
    if (this.isStarted && !this.isStopped && (this.needs(path) || this.lacksCopy(path, image))) await this.work(path).catch(() => undefined);
  }

  renamed(oldPath: string, path: string): void {
    if (!this.isStarted) { this.early.push([oldPath, path]); return; }
    for (const [from, image] of [...this.images]) if (fileIn(from) === oldPath) { const to = movedPath(from, oldPath, path); this.images.delete(from); this.images.set(to, { ...image, path: to }); this.keep(this.shelf.drop('images', from)); this.keep(this.shelf.put('images', to, { ...image, path: to })); }
    for (const [from, held] of [...this.held]) if (fileIn(from) === oldPath) { this.held.delete(from); this.held.set(movedPath(from, oldPath, path), held); }
    for (const record of this.regions.values()) if (fileIn(record.path) === oldPath) { record.path = movedPath(record.path, oldPath, path); this.save(record); }
  }

  /**
   * A shape that the owner made in the editor. `seen` is the file as it was on the screen when the shape was begun: the shape
   * belongs to that picture, also when the file holds another one by now.
   */
  written({ id, geometry, source: { path } }: Region, seen = this.stampAt(path)): void {
    if (this.isStopped || !seen) return;
    const shape = shapeText(geometry), hash = this.held.get(path)?.get(seen);
    if (this.isStarted && (hash || seen !== this.stampAt(path))) this.drew(id, path, shape, hash ?? `${NEVER_READ}${seen}`); else this.mind(`${id} ${shape}`, { seen });
    void this.look(path);
  }
  /** Other devices hear of it when the region was on another picture before. */
  private drew(id: string, path: string, shape: string, on: string): void {
    const before = this.regions.get(id)?.drawn[0], isNews = !!before && !before.on.includes(on) && this.images.get(path)?.hash === on;
    this.add(id, path, shape, [on]);
    if (isNews) this.give(id, [shape, on]);
  }

  /** The pictures that changed under their regions, and what is known of it. Not those where every region is still right. */
  changes(): PictureChange[] {
    const byKey = new Map<string, PictureChange>();
    for (const region of this.store.allRegions()) {
      const found = this.changeOf(region);
      if (!found) continue;
      const { shape, on, from, image, isOpen } = found, key = `${image.path} ${on} ${from ?? ''}`, held = byKey.get(key), one = { region, shape };
      if (held) held.regions.push(one);
      else byKey.set(key, { path: image.path, was: { hash: on, ...(this.sizes.get(on) ?? { width: 0, height: 0 }) }, now: { hash: image.hash, width: image.width, height: image.height }, regions: [one], isOpen, ...(from ? { from } : {}) });
    }
    return [...byKey.values()].sort((a, b) => b.regions.length - a.regions.length);
  }
  /** How many pictures changed that the owner was told of, and did not look at yet. */
  unseen(): number { return new Set(this.told().filter(({ said }) => !said.isSeen).map(({ image }) => image.path)).size; }
  /** The owner has the list on the screen. */
  looked(): void { for (const { region, shape, said } of this.told()) if (!said.isSeen) this.say(region.id, shape, { ...said, isSeen: true }); }
  private told() { return this.store.allRegions().flatMap((region) => { const found = this.changeOf(region); return found?.said.isTold ? [{ region, ...found }] : []; }); }

  /** What to say of the region in a note when it is not known to be right on its picture. */
  wordOn(notePath: string): string | undefined {
    const region = this.store.regionAt(notePath), found = region && !('problem' in region) ? this.changeOf(region) : undefined;
    return found && (found.from ? 'This region was on another picture before.' : 'The picture changed under this region.');
  }
  private changeOf(region: Region): { shape: string; on: string; from?: string; said: Said; image: ImageRecord; isOpen: boolean } | undefined {
    const record = this.regions.get(region.id);
    if (!record?.drawn.some(({ said }) => said && !said.isRight)) return undefined;
    const image = this.images.get(region.source.path), shape = shapeText(region.geometry), held = image && this.heldBy(region, shape), said = held?.said;
    if (!said || held.on.includes(image!.hash) || said.now !== image!.hash || said.isRight || !this.fileAt(image!.path)) return undefined;
    const from = record.path !== image!.path && this.fileAt(record.path) ? record.path : undefined;
    return { shape, on: this.measure(held), from, said, image: image!, isOpen: !this.current(image!.path) };
  }
  private heldBy({ id }: Region, shape: string): Drawn | undefined { return this.regions.get(id)?.drawn.find((held) => held.shape === shape); }
  /** The picture to show as the one before: the latest of which there is a small copy. */
  private measure({ on }: Drawn): string { return on.find((hash) => this.copies.has(hash)) ?? on[0]; }

  /** The small copy of a picture. */
  async small(hash: string): Promise<ArrayBuffer | undefined> { return (await this.shelf.get<CopyRecord>('copies', hash))?.small; }

  /** Whether a file is as it was when this picture was looked at. Reads nothing. */
  isAt(path: string, hash: string): boolean { return this.current(path)?.hash === hash; }
  /** Reads the file again. True when it still holds the picture that was looked at. */
  async isStill(path: string, hash: string): Promise<boolean> {
    const file = this.fileAt(path);
    if (!file || !this.isAt(path, hash)) return false;
    const picture = await this.read(file, path);
    return typeof picture !== 'string' && picture.hash === hash;
  }

  /** The owner says that a shape is right on a picture. Undo takes this one picture out again, and leaves all others. */
  answer(region: Pick<Region, 'id'>, path: string, shape: string, on: string): Answer { return this.claim(region, path, shape, { seen: '', on }); }
  /**
   * The owner led a region to another image, with its outline on that image in sight. Reads nothing: a picture that is not known
   * yet is named when the plugin looks at it, once for all its regions. Undefined when there is no such file.
   */
  accept(region: Pick<Region, 'id'>, path: string, shape: string): Answer | undefined {
    const seen = this.stampAt(path);
    return seen && !this.isStopped ? this.claim(region, path, shape, { seen, on: this.held.get(path)?.get(seen) }) : undefined;
  }
  private claim({ id }: Pick<Region, 'id'>, path: string, shape: string, claim: Claim): Answer {
    const refuse = () => { if (this.isStopped) throw new Refused('what the plugin remembered of the picture was removed since, by the setting “Notice changed pictures”'); };
    const key = `${id} ${shape}`;
    let before: Drawn | undefined, from: string | undefined;
    const redo = () => {
      refuse(); const record = this.regions.get(id); from = record?.path; before = record?.drawn.find((held) => held.shape === shape);
      if (claim.on === undefined) { this.mind(key, claim); this.changed(); } else { this.add(id, path, shape, [claim.on]); this.give(id, [shape, claim.on]); }
    };
    const undo = () => {
      refuse(); const record = this.regions.get(id), { on } = claim;
      if (this.mine.get(key) === claim) this.mind(key);
      if (on === undefined) return;
      if (record && !before?.on.includes(on)) this.set({ ...record, path: record.path === path ? from ?? path : record.path, drawn: record.drawn.flatMap((held) => {
        if (held.shape !== shape) return [held];
        const left = held.on.filter((hash) => hash !== on);
        return left.length ? [{ ...held, on: left, said: held.said ?? before?.said }] : [];
      }) });
      this.give(id, null); this.arm(QUIET);
    };
    redo();
    return { undo, redo };
  }

  /** What the index of another device says that its owner answered. */
  heard(answers: Answers): void {
    this.heardOf = answers;
    this.settleGiven(answers);
    if (this.listen()) this.host.changed();
  }
  /** What was said here waits until the index holds it: a write can fail, Obsidian can end, or another device can write over it. */
  private settleGiven(answers: Answers): void { for (const [id, given] of this.given) if (given ? answers[id]?.join() === given.join() : !answers[id]) this.give(id); }
  private give(id: string, given?: Answers[string] | null): void {
    if (given === undefined) { this.given.delete(id); this.keep(this.shelf.drop('claims', `given ${id}`)); } else { this.given.set(id, given); this.keep(this.shelf.put('claims', `given ${id}`, { id, given } satisfies ClaimRecord)); }
  }
  private mind(key: string, claim?: Claim): void {
    if (claim) { this.mine.set(key, claim); this.keep(this.shelf.put('claims', `mine ${key}`, { key, seen: claim.seen } satisfies ClaimRecord)); } else { this.mine.delete(key); this.keep(this.shelf.drop('claims', `mine ${key}`)); }
  }
  /** The answers for the index: those it holds, with what was said here since. */
  answersFor(held: Answers): Answers {
    const next = { ...held };
    for (const [id, answer] of this.given) if (answer) next[id] = answer; else delete next[id];
    for (const [id, [shape]] of Object.entries(next)) { const region = this.store.getRegion(id); if (region && shapeText(region.geometry) !== shape) delete next[id]; }
    this.heardOf = next;
    return next;
  }

  // The work -----------------------------------------------------------------

  private fileAt(path: string): TFile | undefined { const file = this.app.vault.getAbstractFileByPath(fileIn(path)); return isFile(file) ? file : undefined; }
  private stampAt(path: string): string | undefined { const file = this.fileAt(path); return file && stampOf(file); }
  /** Remembers which picture a file held at that size and date. */
  private hold({ path, size, mtime, hash }: ImageRecord): void {
    const held = this.held.get(path) ?? new Map<string, string>(); held.set(`${size} ${mtime}`, hash);
    if (held.size > PICTURES) held.delete(held.keys().next().value!);
    this.held.set(path, held);
  }
  /** What is known of a file, when the file is as it was then. */
  private current(path: string): ImageRecord | undefined {
    const file = this.fileAt(path), image = this.images.get(path);
    return file && image && image.size === file.stat.size && image.mtime === file.stat.mtime ? image : undefined;
  }
  private needs(path: string, regions?: Region[]): boolean {
    const file = this.fileAt(path);
    if (!file || this.unread.get(path)?.stamp === stampOf(file)) return false;
    const image = this.current(path);
    return !image || (regions ?? this.store.regionsForImage(path)).some((region) => this.isOpen(region, image));
  }
  /** A picture whose small copy could not be kept is read once more. */
  private lacksCopy(path: string, image?: ImageRecord): boolean {
    if (!image || this.copies.has(image.hash) || this.retried.has(image.hash)) return false;
    this.retried.add(image.hash); return true;
  }
  /** The images with regions that cannot be watched, and why. */
  unwatched(): Array<{ path: string; why: Unread }> { return this.store.imagePaths().paths.flatMap((path) => { const held = this.unread.get(path); return held && held.stamp === this.stampAt(path) ? [{ path, why: held.why }] : []; }); }
  /** Whether it is not known yet if a region is right on a picture. */
  private isOpen(region: Region, { hash }: ImageRecord): boolean {
    const held = this.heldBy(region, shapeText(region.geometry));
    return !held || (!held.on.includes(hash) && held.said?.now !== hash);
  }

  private async settle(): Promise<void> {
    if (this.working) { this.again = true; return; }
    const turn = this.turn();
    this.working = turn;
    try { await turn; } finally { this.working = undefined; if (this.hasNews) this.news(); if (this.again) { this.again = false; this.arm(QUIET); } }
  }
  private async turn(): Promise<void> {
    if (this.listen()) this.host.changed();
    const onPath = new Map<string, Region[]>();
    for (const region of this.store.allRegions()) { const others = onPath.get(region.source.path); if (others) others.push(region); else onPath.set(region.source.path, [region]); }
    const paths = [...onPath].filter(([path, regions]) => this.needs(path, regions)).map(([path]) => path), isKnown = (path: string) => (this.images.has(path) ? 0 : 1);
    // A picture that changed is news. One that was never seen can wait.
    paths.sort((a, b) => isKnown(a) - isKnown(b));
    let wait = Infinity;
    for (const [index, path] of paths.entries()) {
      if (this.isStopped) return;
      while (Platform.isMobile && activeDocument.hidden) { await rest(5000); if (this.isStopped) return; }
      const rests = this.restOf(path);
      if (rests > 0) { wait = Math.min(wait, rests); continue; }
      const start = performance.now();
      const stamp = this.stampAt(path) ?? '';
      const read = await this.work(path).catch(() => { this.unread.set(path, { stamp, why: 'damaged' }); return 'damaged' as const; });
      if (read === 'part' || read === 'changing') wait = Math.min(wait, 60_000);
      if (isKnown(paths[index + 1] ?? '') === 1) this.tell();
      await rest(Math.max(100, (performance.now() - start) * (Platform.isMobile ? 9 : 3)));
    }
    this.tell();
    if (!this.isTidy && !this.isStopped) { this.isTidy = true; await this.tidy().catch(() => undefined); }
    if (wait < Infinity && this.timer === undefined) this.arm(Math.max(1000, wait));
  }
  /** Milliseconds until a file that is written often is looked at again. */
  private restOf(path: string): number {
    const now = Date.now(), reads = (this.reads.get(path) ?? []).filter((at) => now - at < 600_000);
    this.reads.set(path, reads);
    return reads.length < 2 ? 0 : reads.at(-1)! + Math.min(300_000, QUIET * 2 ** reads.length) - now;
  }

  private read(file: TFile, path: string): Promise<Picture | Unread> { return (this.host.read ?? readPicture)(this.app, file, path); }

  /** Reads one picture, and finds out what it means for its regions. Two that ask at once get one answer. */
  private work(path: string): Promise<'same' | 'changed' | 'part' | Unread> {
    const doing = this.doing.get(path);
    if (doing) return doing;
    const work = this.reading(path).finally(() => this.doing.delete(path));
    this.doing.set(path, work);
    return work;
  }
  private async reading(path: string): Promise<'same' | 'changed' | 'part' | Unread> {
    const file = this.fileAt(path);
    if (!file) return 'same';
    const stamp = stampOf(file), part = this.parts.get(path), late = part?.stamp === stamp ? part : undefined;
    if (late && Date.now() < late.until) return 'part';
    const picture = late?.picture ?? await this.read(file, path);
    if (this.isStopped) return 'same';
    if (!late && this.images.has(path)) this.reads.set(path, [...this.reads.get(path) ?? [], Date.now()]);
    if (typeof picture === 'string') {
      this.parts.delete(path);
      // A file that changes comes back with another size or date. One that does not is not read for ever.
      const isLast = picture !== 'changing' || this.changing.get(path) === stamp; this.changing.set(path, stamp);
      if (isLast) { this.unread.set(path, { stamp, why: picture }); this.host.changed(); }
      return picture;
    }
    if (stampOf(file) !== stamp || this.fileAt(path) !== file) return 'changing';
    this.parts.delete(path);
    if (picture.isPart && !late && this.parts.size < PARTS) { this.parts.set(path, { stamp, until: Date.now() + PART, picture }); return 'part'; }
    this.changing.delete(path); if (this.unread.delete(path)) this.host.changed();
    const { hash, width, height } = picture, image: ImageRecord = { path, size: file.stat.size, mtime: file.stat.mtime, hash, width, height };
    const before = this.images.get(path)?.hash;
    // The copy first: a region that is on a picture without a copy can never be compared. A device that keeps nothing
    // more can still compare this picture with the one before, and tries to keep the copy again when it is opened.
    await this.copy(picture).catch(() => undefined); this.images.set(path, image); this.hold(image); this.keep(this.shelf.put('images', path, image));
    let isNew = false;
    const twins = this.twinsOn(path), open: Array<{ region: Region; shape: string; held: Drawn; left: string[] }> = [];
    for (const region of this.store.regionsForImage(path)) {
      const shape = shapeText(region.geometry), held = this.drawnOn(region, shape, image, twins);
      if (held.on.includes(hash)) { if (held.said) { this.say(region.id, shape, undefined); isNew = true; } this.stand(region.id, path); }
      else if (this.isOpen(region, image)) open.push({ region, shape, held, left: held.on.filter((on) => this.copies.has(on)).slice(0, COMPARED) });
    }
    const isAsked = open.length > 0;
    // Right on any picture that the shape was accepted on is right. Without a copy to compare with, only the owner can say.
    for (let waiting = open; waiting.length;) {
      const next: typeof open = [], byOld = new Map<string | undefined, typeof open>();
      for (const one of waiting) { const on = one.left.shift(), others = byOld.get(on); if (others) others.push(one); else byOld.set(on, [one]); }
      for (const [on, group] of byOld) {
        const old = on === undefined ? undefined : await this.shelf.get<CopyRecord>('copies', on).catch(() => undefined);
        let right: boolean[] = [];
        if (old) {
          this.sizes.set(old.hash, { width: old.width, height: old.height });
          const small = await (this.host.grey ?? greyOfSmall)(old.small);
          right = await judge({ width: old.width, height: old.height, small }, { width, height, copy: picture.copy }, group.map(({ region }) => region.geometry), breath());
        }
        if (this.isStopped) return 'same';
        for (const [index, one] of group.entries()) {
          const { region, shape, held: { said } } = one, isRight = right[index] === true;
          if (!isRight && one.left.length) { next.push(one); continue; }
          this.say(region.id, shape, { now: hash, isRight, ...(said?.isTold && !said.isRight ? { isTold: true, isSeen: said.isSeen } : {}) });
          if (isRight) this.stand(region.id, path);
        }
      }
      waiting = next;
    }
    if (before && before !== hash && !this.isUsed(before)) await this.uncopy(before);
    // Written once more with the same bytes: nothing is news, but a list that said "wait" can have its answers again.
    const isReady = before === hash && this.store.regionsForImage(path).some((region) => this.changeOf(region));
    if (this.listen() || isNew || isAsked || isReady) this.host.changed();
    return isAsked ? 'changed' : 'same';
  }

  /** The shapes of the regions that were on an image, each with the pictures it was accepted on. */
  private twinsOn(path: string): () => Map<string, string[]> {
    let twins: Map<string, string[]> | undefined;
    return () => {
      if (!twins) { twins = new Map(); for (const record of this.regions.values()) if (record.path === path) for (const { shape, on } of record.drawn) twins.set(shape, [...new Set([...twins.get(shape) ?? [], ...on])]); }
      return twins;
    };
  }
  /** The pictures a shape was accepted on. A shape that was never seen is taken to be on this one. */
  private drawnOn(region: Region, shape: string, image: ImageRecord, twins: () => Map<string, string[]>): Drawn {
    const { path, hash } = image, key = `${region.id} ${shape}`, claim = this.mine.get(key);
    if (claim) { this.mind(key); claim.on = this.held.get(path)?.get(claim.seen) ?? `${NEVER_READ}${claim.seen}`; this.drew(region.id, path, shape, claim.on); }
    // A copy of a region that is on an old picture is on that one too.
    return this.heldBy(region, shape) ?? this.add(region.id, path, shape, twins().get(shape) ?? [hash]);
  }
  /** A shape is right on these pictures too. What was found out about any other picture stays. */
  private add(id: string, path: string, shape: string, on: string[]): Drawn {
    const record = this.regions.get(id), held = record?.drawn.find((other) => other.shape === shape), said = held?.said && !on.includes(held.said.now) ? held.said : undefined;
    const drawn: Drawn = { shape, on: [...new Set([...on, ...held?.on ?? []])].slice(0, PICTURES), ...(said ? { said } : {}) };
    this.set({ id, path, drawn: [drawn, ...(record?.drawn ?? []).filter((other) => other !== held)].slice(0, SHAPES) });
    return drawn;
  }
  private say(id: string, shape: string, said: Said | undefined): void { const record = this.regions.get(id)!; this.set({ ...record, drawn: record.drawn.map((held): Drawn => (held.shape === shape ? { ...held, said } : held)) }); }
  /** The region is right on the image file at this path. */
  private stand(id: string, path: string): void { const record = this.regions.get(id); if (record && record.path !== path) this.set({ ...record, path }); }
  private set(record: RegionRecord): void { this.regions.set(record.id, record); this.save(record); }
  private save(record: RegionRecord): void { this.keep(this.shelf.put('regions', record.id, record)); }
  /** A device that keeps nothing more is no reason to stop the work. */
  private keep(saving: Promise<void>): void { void saving.catch(() => undefined); }
  private async copy({ hash, width, height, small }: Picture): Promise<void> {
    this.sizes.set(hash, { width, height });
    if (this.copies.has(hash)) return;
    await this.shelf.put('copies', hash, { hash, width, height, small } satisfies CopyRecord);
    this.copies.add(hash);
  }
  private isUsed(hash: string): boolean { return [...this.regions.values()].some(({ drawn }) => drawn.some(({ on }) => on.includes(hash))) || [...this.images.values()].some((image) => image.hash === hash); }
  private async uncopy(hash: string): Promise<void> { this.sizes.delete(hash); this.copies.delete(hash); await this.shelf.drop('copies', hash); }
  private async sizeOf(hash: string): Promise<void> { const copy = this.sizes.has(hash) ? undefined : await this.shelf.get<CopyRecord>('copies', hash); if (copy) this.sizes.set(hash, { width: copy.width, height: copy.height }); }

  /** Takes the answers of other devices that are about pictures that are here now. True when one was. */
  private listen(): boolean {
    let isNew = false;
    for (const [id, [shape, on]] of Object.entries(this.heardOf)) {
      const region = this.store.getRegion(id), held = region && this.heldBy(region, shape);
      if (!held || held.on.includes(on) || this.given.get(id) === null || this.images.get(region.source.path)?.hash !== on || shapeText(region.geometry) !== shape) continue;
      this.add(id, region.source.path, shape, [on]); isNew = true;
    }
    return isNew;
  }

  /** The owner can be told now. A turn that is not at its end tells by itself. */
  news(): void { this.hasNews = !!this.working; if (this.isStarted && !this.isStopped && !this.working) this.tell(); }
  private tell(): void {
    if (this.host.canTell?.() === false) return;
    const fresh = this.changes().map((change) => ({ ...change, regions: change.regions.filter(({ region, shape }) => !this.heldBy(region, shape)!.said!.isTold) })).filter(({ regions }) => regions.length);
    for (const { regions } of fresh) for (const { region, shape } of regions) this.say(region.id, shape, { ...this.heldBy(region, shape)!.said!, isTold: true, isSeen: false });
    if (fresh.length) this.host.tell(fresh);
  }

  /** Removes what belongs to nothing any more. A note that is not there can come back, so its memory stays for a month. */
  private async tidy(): Promise<void> {
    for (const record of [...this.regions.values()]) {
      if (this.store.getRegion(record.id)) { if (record.gone) { delete record.gone; this.save(record); } }
      else if (!record.gone) { record.gone = Date.now(); this.save(record); }
      else if (Date.now() - record.gone > GONE) { this.regions.delete(record.id); await this.shelf.drop('regions', record.id); }
    }
    for (const key of [...this.mine.keys()]) if (!this.store.getRegion(key.split(' ')[0])) this.mind(key);
    const paths = new Set(this.store.imagePaths().paths);
    for (const path of [...this.images.keys()]) if (!paths.has(path)) { this.images.delete(path); await this.shelf.drop('images', path); }
    const used = new Set([...[...this.regions.values()].flatMap(({ drawn }) => drawn.flatMap(({ on }) => on)), ...[...this.images.values()].map(({ hash }) => hash)]);
    for (const hash of [...this.copies]) if (!used.has(hash)) await this.uncopy(hash);
  }
}

/** The answers in the text of an index. What is strange in it says nothing. */
export function answersIn(index: string | undefined): Answers {
  // Most indexes hold none, and a large one takes long to read.
  if (!index?.includes('"answers"')) return {};
  try {
    const held = (JSON.parse(index) as { lastKnown?: { answers?: unknown } }).lastKnown?.answers;
    return Object.fromEntries(Object.entries(held ?? {}).filter((entry): entry is [string, Answers[string]] => Array.isArray(entry[1]) && entry[1].length === 2 && entry[1].every((part) => typeof part === 'string')));
  } catch { return {}; }
}

/** A file as it is now, in a word: it changes when the file is written. */
export const stampOf = ({ stat }: TFile) => `${stat.size} ${stat.mtime}`;
const texts = new WeakMap<Geometry, string>();
/** A shape as its note holds it. Made once for each: a large vault asks for thousands at every change. */
/** To four decimals, also for a shape that has more: what is remembered here, and the answers of other devices, are written so. */
function shapeText(geometry: Geometry): string { let text = texts.get(geometry); if (text === undefined) texts.set(geometry, text = formatShape(geometry, DIGITS)); return text; }
/** Lets other work go first, but only when this one ran for some time: each wait costs some milliseconds of its own. */
function breath(): () => Promise<void> {
  let since = performance.now();
  return async () => { if (performance.now() - since > 12) { await rest(0); since = performance.now(); } };
}
const rest = (wait: number) => new Promise<void>((resolve) => { window.setTimeout(resolve, wait); });
