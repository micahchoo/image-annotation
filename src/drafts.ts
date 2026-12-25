import { movedPath } from './page-paths';
import type { Shelf } from './picture-shelf';
import type { Draft } from './types';

/** Unfinished shapes that nobody came back for. The oldest go first. */
const MOST = 100;
/** Milliseconds that an editor waits, before it opens, for what this device has kept. A database answers in a few. When it does not, the editor opens and gets the draft later. */
export const PATIENCE = 300;
/** Milliseconds in which a write must be on the device, when a tab closes or Obsidian ends. */
const WRITING = 2000;
/** One draft, with a record of its own: a write can then touch no other. */
interface Kept { key: string; path: string; at: number; draft: Draft }

/** The place where one open editor keeps what is begun in it. */
export interface DraftPlace {
  /**
   * Hands over what an editor of this image left unfinished, when no open editor has it. `use` returns false when it has no
   * room now; the draft can be taken later. True as the result: this editor has work of its own, so the older one waits.
   */
  take(use: (draft: Draft) => boolean): boolean;
  keep(draft: Draft | undefined): void;
  /** The editor is gone. While `saving` lasts, its draft is no other editor's: it ends with the save, or it is free again. Says where something unfinished stays: on the device, or only until Obsidian ends. */
  leave(saving?: Promise<unknown>): Promise<'device' | 'session' | undefined>;
}
interface Place { path: string; mine?: Kept; isWaiting: boolean; arrived: () => void }

const within = (work: Promise<unknown>, time: number) => new Promise<void>((done) => { const timer = window.setTimeout(done, time), end = () => { window.clearTimeout(timer); done(); }; work.then(end, end); });

/**
 * What the owner began and did not save, by image, in a database of this device. It is written at
 * each step and not when a tab closes: Obsidian can end without a word. `localStorage` is not used,
 * because after many writes the system puts them on the disk minutes later. It is not in the vault, so
 * a sync never brings an unfinished shape of another device.
 */
export class Drafts {
  private readonly kept = new Set<Kept>();
  /** Editors that are open, and those that closed while a save was under way. */
  private readonly places = new Set<Place>(); private readonly leaving = new Set<Place>();
  /** The records that are known here, also those that ended: a read that comes late must not bring one back. */
  private readonly known = new Set<string>();
  private reading?: Promise<void>; private isRead = false;
  /** Images that were renamed before the drafts were read. */
  private moves: Array<[from: string, to: string]> = [];
  /** The writes under way, one for each draft. One more follows when it changed meanwhile. */
  private readonly writing = new Map<Kept, Promise<void>>(); private readonly stale = new Set<Kept>(); private readonly lost = new Set<Kept>();
  /** `dropped` hears which drafts ended because there were too many. */
  constructor(private readonly shelf: Shelf, private readonly dropped: (drafts: ReadonlyArray<{ path: string; draft: Draft }>) => void = () => undefined) {}

  /** Read when it is first needed, so that a start of Obsidian does not wait for it. A read that failed is tried again by the next one who asks. */
  private read(): Promise<void> {
    return this.reading ??= this.shelf.all<Partial<Kept> | null>('drafts').then((all) => {
      for (const one of all) {
        if (typeof one?.key !== 'string' || typeof one.path !== 'string' || typeof one.draft?.tool !== 'string' || this.known.has(one.key)) continue;
        const kept: Kept = { key: one.key, path: one.path, at: Number(one.at) || 0, draft: one.draft };
        this.known.add(kept.key); this.kept.add(kept);
        for (const [from, to] of this.moves) { const path = movedPath(kept.path, from, to); if (path !== kept.path) { kept.path = path; this.write(kept); } }
      }
      this.isRead = true; this.moves = []; this.limit();
      for (const place of this.places) place.arrived();
    }, () => { this.reading = undefined; });
  }
  private write(one: Kept): void {
    this.stale.add(one);
    if (this.writing.has(one)) return;
    this.writing.set(one, (async () => {
      while (this.stale.delete(one)) {
        try { await (this.kept.has(one) ? this.shelf.put('drafts', one.key, one) : this.shelf.drop('drafts', one.key)); this.lost.delete(one); } catch { this.lost.add(one); }
      }
      this.writing.delete(one);
    })());
  }
  private end(one: Kept): void { this.kept.delete(one); this.write(one); }
  private isHeld(one: Kept) { for (const places of [this.places, this.leaving]) for (const { mine } of places) if (mine === one) return true; return false; }
  /** From the oldest. */
  private free() { return [...this.kept].filter((one) => !this.isHeld(one)).sort((a, b) => a.at - b.at); }
  private limit(): void {
    const gone = this.kept.size > MOST ? this.free().slice(0, this.kept.size - MOST) : [];
    for (const one of gone) this.end(one);
    if (gone.length) this.dropped(gone);
  }

  /** Resolves when the drafts were read, or when an editor has waited long enough for them. */
  ready(): Promise<void> { return within(this.read(), PATIENCE); }
  /** Resolves when all is on the device, or when the device does not answer. */
  settled(): Promise<void> {
    for (const one of this.lost) this.write(one);
    return within(Promise.all(this.writing.values()), WRITING);
  }

  /** `arrived` is called when there can be a draft to take that was not there before. */
  open(path: string, arrived: () => void = () => undefined): DraftPlace {
    void this.read();
    const place: Place = { path, isWaiting: true, arrived };
    this.places.add(place);
    return {
      take: (use) => {
        if (!place.isWaiting) return false;
        // The read before this one can have failed.
        void this.read();
        const found = this.free().find((one) => one.path === place.path);
        if (!found) { place.isWaiting = !this.isRead || [...this.leaving].some((other) => other.path === place.path); return false; }
        if (place.mine) { place.isWaiting = false; return true; }
        place.mine = found;
        if (use(structuredClone(found.draft))) place.isWaiting = false; else place.mine = undefined;
        return false;
      },
      keep: (draft) => {
        const { mine } = place;
        if (!draft) { place.mine = undefined; if (mine) this.end(mine); return; }
        if (mine) mine.draft = structuredClone(draft);
        else {
          place.mine = { key: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, path: place.path, at: Date.now(), draft: structuredClone(draft) };
          this.known.add(place.mine.key); this.kept.add(place.mine); this.limit();
        }
        this.write(place.mine!);
      },
      leave: async (saving) => {
        this.places.delete(place);
        if (saving) { this.leaving.add(place); await saving.catch(() => undefined); this.leaving.delete(place); }
        const { mine } = place;
        if (saving) for (const other of this.places) if (other.path === place.path) other.arrived();
        if (!mine) return undefined;
        if (this.lost.has(mine)) this.write(mine);
        await within(this.writing.get(mine) ?? Promise.resolve(), WRITING);
        return !this.kept.has(mine) ? undefined : this.lost.has(mine) || this.writing.has(mine) ? 'session' : 'device';
      },
    };
  }
  /** An image was renamed, or its regions were led to another one. */
  renamed(from: string, to: string): void {
    if (!this.isRead) this.moves.push([from, to]);
    for (const place of [...this.places, ...this.leaving]) place.path = movedPath(place.path, from, to);
    for (const one of this.kept) { const path = movedPath(one.path, from, to); if (path !== one.path) { one.path = path; this.write(one); } }
  }
}
