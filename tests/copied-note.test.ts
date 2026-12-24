import { describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import { RegionHistory } from '../src/history';
import { RegionStore } from '../src/store';
import type { Geometry, Region } from '../src/types';
import { eyes, fakeApp } from './fake-app';

const PATH = 'Regions/Eyes.md', COPY = 'Regions/Eyes.sync-conflict-20261224-101112-ABCDEFG.md';
const rect = (x: number): Geometry => ({ type: 'rect', x, y: 0.2, width: 0.3, height: 0.4 });
const withoutId = (text?: string) => text?.replace(/region_id:.*/, '');

async function vault() {
  const fake = fakeApp({ [PATH]: eyes }), store = new RegionStore(fake.app as never, () => 'Regions');
  await store.load();
  const history = new RegionHistory(store, () => 0);
  /** A sync writes, moves or deletes, and Obsidian tells the plugin. */
  const comes = async (path: string, text: string) => { fake.files.set(path, text); await store.noteChanged(fake.file(path) as never); };
  const goes = (path: string) => { fake.files.delete(path); store.noteRemoved(path); };
  return { ...fake, store, history, comes, goes, inHand: store.regionAt(PATH) as Region };
}

describe('a conflict copy comes beside a region note', () => {
  it('gets a region_id of its own, and the note keeps its own, also when the note is put aside as the copy first', async () => {
    const { files, store, comes, goes, inHand } = await vault();
    goes(PATH); await comes(COPY, eyes); await comes(PATH, `${eyes}From there.`);
    expect(files.get(PATH)).toBe(`${eyes}From there.`); expect(store.getRegion('r-1')?.notePath).toBe(PATH);
    expect(files.get(COPY)).not.toContain('region_id: "r-1"\n'); expect(withoutId(files.get(COPY))).toBe(withoutId(eyes));
    expect(store.current(inHand)?.notePath).toBe(PATH); expect(store.allRegions()).toHaveLength(2);
  });

  it('is not changed by the undo, the redo, a new shape, a new name or a delete of the region in hand', async () => {
    const { files, history, comes, goes, inHand } = await vault();
    const moved = await history.update(inHand, rect(0.5), 'Eyes'), text = files.get(PATH)!;
    goes(PATH); await comes(COPY, text); await comes(PATH, text);
    const copy = files.get(COPY);
    await history.undo(); expect(files.get(PATH)).toBe(eyes);
    await history.redo(); expect(files.get(PATH)).toBe(text);
    await history.update(moved, rect(0.6), 'Eyes'); expect(files.get(PATH)).toContain('rect 0.6');
    const named = await history.update({ ...moved, geometry: rect(0.6) }, rect(0.6), 'Lips'); expect(named.notePath).toBe('Regions/Lips.md');
    await history.remove(moved); expect([...files.keys()]).toEqual([COPY]);
    expect(files.get(COPY)).toBe(copy);
  });

  it('is never taken for the note while the note is away: nothing is written, and the undo can be asked again', async () => {
    const { files, history, comes, goes, inHand } = await vault();
    const moved = await history.update(inHand, rect(0.5), 'Eyes'), text = files.get(PATH)!;
    goes(PATH); await comes(COPY, text);
    await expect(history.undo()).rejects.toThrow('Did not undo the move of “Eyes”: the note “Regions/Eyes.md” is not in the vault now, and “Regions/Eyes.sync-conflict-20261224-101112-ABCDEFG.md” can be a copy of it.');
    await expect(history.update(moved, rect(0.6), 'Eyes')).rejects.toThrow(/can be a copy of it/);
    await expect(history.update(moved, moved.geometry, 'Lips')).rejects.toThrow(/can be a copy of it/);
    await expect(history.remove(moved)).rejects.toThrow(/can be a copy of it/); await expect(history.duplicate(moved)).rejects.toThrow(/can be a copy of it/);
    expect(Object.fromEntries(files)).toEqual({ [COPY]: text });
    await comes(PATH, text); await history.undo(); expect(files.get(PATH)).toBe(eyes); expect(files.get(COPY)).toContain('rect 0.5');
  });

  it('does not stop the undo of a delete, when it came after the delete', async () => {
    const { files, store, history, comes, inHand } = await vault();
    await history.remove(inHand); await comes(COPY, eyes); expect(store.getRegion('r-1')?.notePath).toBe(COPY);
    expect((await history.undo())?.message).toBe('Undid the delete of “Eyes”. Its note is back.');
    expect(files.get(PATH)).toBe(eyes); expect(store.getRegion('r-1')?.notePath).toBe(PATH); expect(files.get(COPY)).not.toContain('region_id: "r-1"\n');
    await history.redo(); expect([...files.keys()]).toEqual([COPY]);
  });

  it('is told apart from a note that Obsidian renamed to a longer name', async () => {
    const { app, files, file, store, history, comes, inHand } = await vault(), OAK = 'Regions/Eyes of oak.md';
    await history.update(inHand, rect(0.5), 'Eyes');
    await app.fileManager.renameFile(file(PATH), OAK); await store.noteRenamed(file(OAK) as never, PATH);
    expect(store.current(inHand)?.notePath).toBe(OAK);
    await comes(PATH, eyes); const copy = files.get(PATH); expect(store.getRegion('r-1')?.notePath).toBe(OAK);
    await history.undo(); expect(files.get(OAK)).toBe(eyes); expect(files.get(PATH)).toBe(copy);
  });

  it('does not take the undo of a repair', async () => {
    const { files, file, store, history, comes, goes } = await vault();
    await history.repair(() => 'repair', [() => store.changeLines(file(PATH) as never, 'r-1', () => ({ before: 'shape: "rect 0.1 0.2 0.3 0.4"', after: 'shape: "rect 0 0 1 1"' }))]);
    await store.noteChanged(file(PATH) as never); const text = files.get(PATH)!;
    goes(PATH); files.set(PATH, text); (file(PATH) as { path: string }); await comes(COPY, text); files.delete(PATH);
    await expect(history.undo()).rejects.toThrow(/can be a copy of it/); expect(files.get(COPY)).toBe(text);
  });

  it('writes no shape in a note that holds another region by now', async () => {
    const { files, history, inHand } = await vault(), other = eyes.replace('r-1', 'r-2');
    files.set(PATH, other);
    await expect(history.update(inHand, rect(0.5), 'Eyes')).rejects.toThrow('another region is in its note now'); expect(files.get(PATH)).toBe(other);
  });
});
