import type { EditorHistory, Geometry, HistoryStep, ImageRef, KeptNote, Region } from './types';
import { Refused, type RegionStore } from './store';
import { isTranslation } from './geometry';

/** Steps kept. A step is small, but a deleted note is held whole. */
const LIMIT = 100;

/** One change, with what is needed to take it back, and to check first that it still stands. */
type Step =
  | { kind: 'made' | 'deleted'; what: string; note: KeptNote }
  | { kind: 'changed'; what: string; id: string; title: string; name?: Swap; shape?: Swap };
interface Swap { before: string; after: string }

const titleOf = (step: Step) => (step.kind === 'changed' ? step.title : step.note.region.title);

/**
 * The changes one editor made to one image, and the way back through them. Every change goes
 * through here, so none can miss the history. Undo looks at the note first: it takes a change
 * back only where the note still holds what the change wrote, and otherwise refuses and says why.
 * A change made anywhere else is never in the history, so it is never undone.
 */
export class RegionHistory implements EditorHistory {
  private done: Step[] = [];
  private undone: Step[] = [];

  /** `linksTo` counts the notes that link to a region note, to say what a delete leaves behind. */
  constructor(private readonly store: RegionStore, private readonly linksTo: (notePath: string) => number) {}

  async create(source: ImageRef, geometry: Geometry, title: string): Promise<Region> {
    return this.made('drawing of', await this.store.create(source, geometry, title));
  }

  async duplicate(region: Region): Promise<Region> {
    return this.made('copy', await this.store.duplicate(region.id));
  }

  async update(region: Region, geometry: Geometry, title: string): Promise<Region> {
    let updated = region, name: Swap | undefined, shape: Swap | undefined;
    try {
      if (title !== region.title) {
        updated = await this.store.rename(region.id, title);
        if (updated.title !== region.title) name = { before: region.title, after: updated.title };
      }
      if (JSON.stringify(geometry) !== JSON.stringify(region.geometry)) {
        const { region: reshaped, before, after } = await this.store.setShape(region.id, geometry);
        updated = reshaped;
        if (before !== after) shape = { before, after };
      }
    } finally {
      // Also when the shape failed after the name was written: that name can be taken back.
      const what = !shape ? 'new name of' : name ? 'redraw of' : isTranslation(region.geometry, geometry) ? 'move of' : 'new shape of';
      if (name || shape) this.record({ kind: 'changed', what, id: region.id, title: updated.title, name, shape });
    }
    return updated;
  }

  /** Deletes a region's note. Returns what to tell the owner. */
  async remove(region: Region): Promise<string> {
    const links = this.linksTo(region.notePath);
    this.record({ kind: 'deleted', what: 'delete of', note: await this.store.remove(region.id) });
    return `Deleted “${region.title}”. ${this.leftBehind(links)}Undo brings it back.`;
  }

  /** What the next undo or redo is about, such as “move of “Eyes””. Undefined when there is none. */
  next(way: 'undo' | 'redo'): string | undefined {
    const step = (way === 'undo' ? this.done : this.undone).at(-1);
    return step && this.describe(step);
  }

  undo(): Promise<HistoryStep | undefined> { return this.go('undo', this.done, this.undone); }
  redo(): Promise<HistoryStep | undefined> { return this.go('redo', this.undone, this.done); }

  private async go(way: 'undo' | 'redo', from: Step[], to: Step[]): Promise<HistoryStep | undefined> {
    const step = from.at(-1);
    if (!step) return undefined;
    const what = this.describe(step);
    try {
      const { step: turned, region, says } = await this.turn(step, way === 'undo');
      from.pop(); to.push(turned);
      return { region, message: `${way === 'undo' ? 'Undid' : 'Redid'} the ${what}.${says ? ` ${says}` : ''}` };
    } catch (error) {
      // A step that can never be taken back would stand in front of all the older ones.
      const lost = error instanceof Refused && !error.retry;
      if (lost) from.pop();
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Did not ${way} the ${what}: ${reason.replace(/\.$/, '')}.${lost ? ' Nothing was changed.' : ''}`);
    }
  }

  /** Takes a step back, or makes it again. Returns the step as it must be to turn it the other way. */
  private async turn(step: Step, back: boolean): Promise<{ step: Step; region?: Region; says?: string }> {
    if (step.kind !== 'changed') {
      if ((step.kind === 'made') !== back) {
        const { note, region, followed } = await this.store.restore(step.note);
        const links = followed ? ` ${followed === 1 ? '1 link' : `${followed} links`} in it now ${followed === 1 ? 'leads' : 'lead'} to where a file was moved.` : '';
        const says = region ? `Its note is back.${links}` : `Its note is back, but its image “${step.note.region.source.path}” is not in the vault, so the region cannot be shown.${links}`;
        return { step: { ...step, note }, region, says };
      }
      const { region } = step.note, links = this.linksTo(this.store.standing(region.id).notePath);
      return { step: { ...step, note: await this.store.remove(region.id, step.note) }, says: `${this.leftBehind(links)}${back ? 'Redo' : 'Undo'} brings it back.` };
    }
    const { id, name, shape } = step, turned = (swap: Swap) => (back ? [swap.before, swap.after] as const : [swap.after, swap.before] as const);
    let region = this.store.standing(id);
    // The name can be refused by another note, so look before the shape is written.
    if (name) this.store.checkName(id, ...turned(name));
    if (shape) region = (await this.store.setShape(id, ...turned(shape))).region;
    if (name) {
      try { region = await this.store.renameBack(id, ...turned(name)); }
      catch (error) {
        if (shape) { const [wrote, had] = turned(shape); await this.store.setShape(id, had, wrote); }
        throw error;
      }
    }
    return { step: { ...step, title: region.title }, region, says: name ? `The region is “${region.title}” again.` : undefined };
  }

  private async made(what: string, region: Region): Promise<Region> {
    this.record({ kind: 'made', what, note: await this.store.keep(region.id) });
    return region;
  }
  private record(step: Step) {
    this.done.push(step); this.undone = [];
    if (this.done.length > LIMIT) this.done.shift();
  }
  private describe(step: Step) {
    const id = step.kind === 'changed' ? step.id : step.note.region.id;
    return `${step.what} “${this.store.getRegion(id)?.title ?? titleOf(step)}”`;
  }
  private leftBehind(links: number) {
    return links ? `${links === 1 ? '1 note links' : `${links} notes link`} to it. ` : '';
  }
}
