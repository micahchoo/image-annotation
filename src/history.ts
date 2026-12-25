import type { EditorHistory, Geometry, HistoryStep, ImageRef, KeptNote, NoteChange, Region } from './types';
import { Refused, type RegionStore } from './store';
import { sayPath } from './page-paths';
import { isTranslation } from './geometry';
import type { RegionRef } from './same-region';

/** Steps kept, and as many deletes beside them: small changes never push out a note that was deleted. */
export const STEPS = 100;

/** One change, with what is needed to take it back, and to check first that it still stands. */
type Step =
  | { kind: 'made' | 'deleted'; what: string; note: KeptNote }
  | { kind: 'changed'; what: string; ref: RegionRef; title: string; name?: Swap; shape?: Swap }
  | { kind: 'repaired'; what: (count: number) => string; changes: NoteChange[] };
interface Swap { before: string; after: string }

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
const refOf = ({ id, notePath }: Region): RegionRef => ({ id, notePath });
const titleOf = (step: Exclude<Step, { kind: 'repaired' }>) => (step.kind === 'changed' ? step.title : step.note.region.title);

/**
 * The changes one editor made to one image, or the repair list to any note, and the way back through them. Every change goes
 * through here, so none can miss the history. Undo looks at the note first: it takes a change
 * back only where the note still holds what the change wrote, and otherwise refuses and says why.
 * A change made anywhere else is never in the history, so it is never undone.
 */
export class RegionHistory implements EditorHistory {
  private done: Step[] = [];
  private undone: Step[] = [];
  /** The last step, while it can still grow: the movement it belongs to, and the shape at its beginning. */
  private moving?: { step: Step; movement: object; from: Geometry };
  /** The step under way. A second list that asks for the same meanwhile gets the same answer. */
  private going?: { way: 'undo' | 'redo'; step: Promise<HistoryStep | undefined> };

  /** `linksTo` counts the notes that link to a region note, to say what a delete leaves behind. */
  constructor(private readonly store: RegionStore, private readonly linksTo: (notePath: string) => number) {}

  async create(source: ImageRef, geometry: Geometry, title: string): Promise<Region> {
    return this.made('drawing of', await this.store.create(source, geometry, title));
  }

  async duplicate(region: Region): Promise<Region> {
    return this.made('copy', await this.store.duplicate(region));
  }

  /** Saves with the same `movement`, and nothing else between them, become one step. */
  async update(region: Region, geometry: Geometry, title: string, movement?: object): Promise<Region> {
    let updated = region, name: Swap | undefined, shape: Swap | undefined;
    try {
      if (title !== region.title) {
        updated = await this.store.rename(region, title);
        if (updated.title !== region.title) name = { before: region.title, after: updated.title };
      }
      if (JSON.stringify(geometry) !== JSON.stringify(region.geometry)) {
        const { region: reshaped, before, after } = await this.store.setShape(updated, geometry);
        updated = reshaped;
        if (before !== after) shape = { before, after };
      }
    } finally {
      // Also when the shape failed after the name was written: that name can be taken back.
      const { moving } = this, last = this.done.at(-1), grows = moving && movement === moving.movement && last === moving.step && last?.kind === 'changed' && last.ref.notePath === region.notePath && !name && !!shape && last.shape?.after === shape.before ? last : undefined;
      const from = grows ? moving!.from : region.geometry;
      if (grows) { shape = { before: grows.shape!.before, after: shape!.after }; this.done.pop(); }
      const what = !shape ? 'new name of' : name ? 'redraw of' : isTranslation(from, geometry) ? 'move of' : 'new shape of';
      // A movement that ends where it began is nothing to take back.
      if (name || (shape && shape.before !== shape.after)) {
        const step: Step = { kind: 'changed', what, ref: refOf(updated), title: updated.title, name, shape };
        this.record(step); this.moving = movement && { step, movement, from };
      }
    }
    return updated;
  }

  /** Deletes a region's note. Returns what to tell the owner. */
  async remove(region: Region): Promise<string> {
    const links = this.linksTo(region.notePath);
    this.record({ kind: 'deleted', what: 'delete of', note: await this.store.remove(region) });
    return `Deleted “${region.title}”. ${this.leftBehind(links)}Undo brings it back.`;
  }

  /**
   * Makes one repair of many notes: one step to take back. A note that refuses is left as it is,
   * and does not stop the others. Returns the notes changed, and the reasons for the rest.
   */
  async repair(what: (count: number) => string, work: Array<() => Promise<NoteChange>>): Promise<{ changes: NoteChange[]; refused: string[] }> {
    await this.going?.step.catch(() => undefined);
    const { done, failed } = await this.each(work, (change) => change());
    if (done.length) this.record({ kind: 'repaired', what, changes: done });
    return { changes: done, refused: failed.map(({ error }) => reasonOf(error)) };
  }
  private async each<T>(items: T[], act: (item: T) => Promise<NoteChange>) {
    const done: NoteChange[] = [], failed: Array<{ item: T; error: unknown }> = [];
    for (const item of items) try { done.push(await act(item)); } catch (error) { failed.push({ item, error }); }
    return { done, failed };
  }

  /** What the next undo or redo is about, such as “move of “Eyes””. Undefined when there is none. */
  next(way: 'undo' | 'redo'): string | undefined {
    const step = (way === 'undo' ? this.done : this.undone).at(-1);
    return step && this.describe(step);
  }

  undo(): Promise<HistoryStep | undefined> { return this.go('undo', this.done, this.undone); }
  redo(): Promise<HistoryStep | undefined> { return this.go('redo', this.undone, this.done); }

  private async go(way: 'undo' | 'redo', from: Step[], to: Step[]): Promise<HistoryStep | undefined> {
    if (this.going?.way === way) return this.going.step;
    if (this.going) await this.going.step.catch(() => undefined);
    const going = this.going = { way, step: this.take(way, from, to) };
    try { return await going.step; } finally { if (this.going === going) this.going = undefined; }
  }
  private async take(way: 'undo' | 'redo', from: Step[], to: Step[]): Promise<HistoryStep | undefined> {
    const step = from.at(-1);
    if (!step) return undefined;
    const what = this.describe(step);
    try {
      const { step: turned, left, region, says } = await this.turn(step, way === 'undo');
      from.splice(from.indexOf(step), 1, ...(left ? [left] : [])); to.push(turned);
      return { region, message: `${way === 'undo' ? 'Undid' : 'Redid'} the ${turned.kind === 'repaired' ? this.describe(turned) : what}.${says ? ` ${says}` : ''}` };
    } catch (error) {
      // A step that can never be taken back would stand in front of all the older ones.
      const lost = error instanceof Refused && !error.retry;
      if (lost) from.splice(from.indexOf(step), 1);
      throw new Error(`Did not ${way} the ${what}: ${reasonOf(error)}.${lost ? ' Nothing was changed.' : ''}`);
    }
  }

  /**
   * Takes a step back, or makes it again. Returns the step as it must be to turn it the other way,
   * and in `left` the part that was refused and can be asked again.
   */
  private async turn(step: Step, back: boolean): Promise<{ step: Step; left?: Step; region?: Region; says?: string }> {
    if (step.kind === 'repaired') {
      const notes = back ? [...step.changes].reverse() : step.changes;
      const { done, failed } = await this.each(notes, (change) => this.store.turnBack(change, back)), inOrder = (changes: NoteChange[]) => (back ? changes.reverse() : changes);
      const again = failed.filter(({ error }) => !(error instanceof Refused) || error.retry), first = again[0] ?? failed[0];
      if (!done.length) throw first.error;
      return {
        step: { ...step, changes: inOrder(done) }, left: again.length ? { ...step, changes: inOrder(again.map(({ item }) => item)) } : undefined,
        says: failed.length ? `${failed.length === 1 ? '1 note was' : `${failed.length} notes were`} not changed: ${reasonOf(first.error)}.` : undefined,
      };
    }
    if (step.kind !== 'changed') {
      if ((step.kind === 'made') !== back) {
        const { note, region, followed } = await this.store.restore(step.note);
        const links = followed ? ` ${followed === 1 ? '1 link' : `${followed} links`} in it now ${followed === 1 ? 'leads' : 'lead'} to where a file was moved.` : '';
        const says = region ? `Its note is back.${links}` : `Its note is back, but its image “${sayPath(step.note.region.source.path)}” is not in the vault, so the region cannot be shown.${links}`;
        return { step: { ...step, note }, region, says };
      }
      const { region } = step.note, links = this.linksTo(this.store.standing(region).notePath);
      return { step: { ...step, note: await this.store.remove(region, step.note) }, says: `${this.leftBehind(links)}${back ? 'Redo' : 'Undo'} brings it back.` };
    }
    const { ref, name, shape } = step, turned = (swap: Swap) => (back ? [swap.before, swap.after] as const : [swap.after, swap.before] as const);
    let region = this.store.standing(ref);
    // The name can be refused by another note, so look before the shape is written.
    if (name) this.store.checkName(region, ...turned(name));
    if (shape) region = (await this.store.setShape(region, ...turned(shape))).region;
    if (name) {
      try { region = await this.store.renameBack(region, ...turned(name)); }
      catch (error) {
        if (shape) { const [wrote, had] = turned(shape); await this.store.setShape(region, had, wrote); }
        throw error;
      }
    }
    return { step: { ...step, ref: refOf(region), title: region.title }, region, says: name ? `The region is “${region.title}” again.` : undefined };
  }

  private async made(what: string, region: Region): Promise<Region> {
    this.record({ kind: 'made', what, note: await this.store.keep(region) });
    return region;
  }
  private record(step: Step) {
    this.done.push(step); this.undone = [];
    const isDelete = (one: Step) => one.kind === 'deleted', alike = this.done.filter((one) => isDelete(one) === isDelete(step));
    if (alike.length > STEPS) this.done.splice(this.done.indexOf(alike[0]), 1);
  }
  private describe(step: Step) {
    if (step.kind === 'repaired') return step.what(step.changes.length);
    return `${step.what} “${this.store.current(step.kind === 'changed' ? step.ref : step.note.region)?.title ?? titleOf(step)}”`;
  }
  private leftBehind(links: number) {
    return links ? `${links === 1 ? '1 note links' : `${links} notes link`} to it. ` : '';
  }
}
