import type { App } from 'obsidian';
import type { BrokenRegion } from './types';
import type { RegionStore } from './store';
import { idFromPath } from './region-note';

/** Milliseconds without news before the owner is told. A sync brings notes before their images, and a move outside Obsidian is first a deletion. */
const QUIET = 10_000;
/** Milliseconds, with Obsidian open, before an image that was not here since Obsidian started is called missing: a slow sync can still bring it. */
const LATE = 600_000;
/** The most that one step counts for. A device that slept for hours did not sync in them. */
const STEP = 60_000;
const STORED = 'image-annotation-broken';
/** Without what the property holds: the owner may be correcting it by hand at this moment. By id, so that it stays the same in a renamed note. */
const keyOf = ({ id, holds, fault }: BrokenRegion) => `${fault} ${holds ?? id}`;

/**
 * Tells the owner once about each region that breaks, and never twice about the same one, also
 * after a restart. What was told is kept on this device, outside the vault.
 */
export class BrokenWatch {
  private timer: number | undefined;
  private settledAt: number | undefined;

  /**
   * `tell` is given the regions the owner has not heard of. `count` is given how many broke
   * since the owner last looked at the list.
   */
  constructor(private readonly app: App, private readonly store: RegionStore, private readonly tell: (fresh: BrokenRegion[]) => void, private readonly count: (unseen: number) => void) {}

  /** Something about the regions or their images changed. */
  changed(): void { this.stop(); this.timer = window.setTimeout(() => void this.settle(), QUIET); }
  stop(): void { window.clearTimeout(this.timer); }

  /** The owner has the list on the screen, so nothing in it is news. */
  looked(): void { this.write(new Map(this.store.brokenRegions().map((region) => [keyOf(region), true]))); this.count(0); }

  /** A region without an id is known by its path, and that is another one now. */
  renamed(oldPath: string, path: string): void {
    const end = ` ${idFromPath(oldPath)}`, held = this.read();
    if ([...held.keys()].some((key) => key.endsWith(end))) this.write(new Map([...held].map(([key, state]) => [key.endsWith(end) ? `${key.slice(0, -end.length)} ${idFromPath(path)}` : key, state])));
  }

  private async settle(): Promise<void> {
    // No event tells of a hidden note, so this is the time to look for one that came or went.
    await this.store.findHidden().catch(() => false);
    const before = this.read(), now = new Map<string, boolean | number>(), fresh: BrokenRegion[] = [], at = Date.now();
    const step = Math.min(STEP, Math.max(0, at - (this.settledAt ?? at)));
    this.settledAt = at;
    let isWaiting = false;
    for (const region of this.store.brokenRegions()) {
      const key = keyOf(region), held = before.get(key), waited = typeof held === 'number' ? held + step : 0;
      if (typeof held === 'boolean') now.set(key, held);
      else if (region.fault === 'image' && !(region.imagePath && this.store.wasHere(region.imagePath)) && waited < LATE) { now.set(key, waited); isWaiting = true; }
      else { now.set(key, false); fresh.push(region); }
    }
    if (isWaiting) { this.stop(); this.timer = window.setTimeout(() => void this.settle(), STEP); }
    if (fresh.length || isWaiting || now.size !== before.size) this.write(now);
    this.count([...now.values()].filter((state) => state === false).length);
    if (fresh.length) this.tell(fresh);
  }

  /** What is known of each broken region: whether the owner has looked at the list since it was told, or for how long it waits to be told. */
  private read(): Map<string, boolean | number> {
    const stored: unknown = this.app.loadLocalStorage(STORED);
    return new Map(Array.isArray(stored) ? stored.filter((entry): entry is [string, boolean | number] => Array.isArray(entry) && typeof entry[0] === 'string' && ['boolean', 'number'].includes(typeof entry[1])) : []);
  }
  private write(states: Map<string, boolean | number>): void { this.app.saveLocalStorage(STORED, states.size ? [...states] : null); }
}
