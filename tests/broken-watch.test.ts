import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import { BrokenWatch } from '../src/broken-watch';
import { RegionStore } from '../src/store';
import { eyes, fakeApp } from './fake-app';

const MINUTE = 60_000;
async function watched(notes: Record<string, string>, images?: string[], stored = new Map<string, unknown>(), index?: string) {
  const fake = fakeApp(notes, images), app = Object.assign(fake.app, { loadLocalStorage: (key: string) => stored.get(key), saveLocalStorage: (key: string, value: unknown) => void stored.set(key, value) });
  const store = new RegionStore(app as never, () => 'Regions'), told: string[][] = [], counts: number[] = []; await store.load(index);
  const watch = new BrokenWatch(app as never, store, (fresh) => told.push(fresh.map(({ notePath }) => notePath)), (count) => counts.push(count));
  watch.changed(); return { ...fake, store, watch, told, counts, stored };
}
describe('telling the owner', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', globalThis); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('says once that an image went', async () => {
    const { removeImage, watch, told, counts } = await watched({ 'Eyes.md': eyes }); await vi.advanceTimersByTimeAsync(MINUTE); expect(told).toEqual([]);
    removeImage('Media/pic.jpg'); watch.changed(); await vi.advanceTimersByTimeAsync(11_000); expect(told).toEqual([['Eyes.md']]); expect(counts.at(-1)).toBe(1);
    watch.changed(); await vi.advanceTimersByTimeAsync(20 * MINUTE); expect(told).toHaveLength(1);
  });

  it('waits for an image that was never here, because a sync can be slow, and tells after ten minutes', async () => {
    const slow = await watched({ 'Eyes.md': eyes }, ['x.jpg']); await vi.advanceTimersByTimeAsync(5 * MINUTE); expect(slow.told).toEqual([]); expect(slow.counts.at(-1)).toBe(0);
    slow.moveImage('x.jpg', 'pic.jpg'); await slow.store.noteChanged(slow.file('Eyes.md') as never); slow.watch.changed(); await vi.advanceTimersByTimeAsync(20 * MINUTE); expect(slow.told).toEqual([]);
    const gone = await watched({ 'Eyes.md': eyes }, []); await vi.advanceTimersByTimeAsync(3 * MINUTE); gone.watch.changed(); await vi.advanceTimersByTimeAsync(8 * MINUTE); expect(gone.told).toEqual([['Eyes.md']]);
  });

  it('waits also when the index of another device knows the image', async () => {
    const index = (await watched({ 'Eyes.md': eyes })).store.indexText(), { told } = await watched({ 'Eyes.md': eyes }, [], undefined, index);
    await vi.advanceTimersByTimeAsync(9 * MINUTE); expect(told).toEqual([]); await vi.advanceTimersByTimeAsync(2 * MINUTE); expect(told).toEqual([['Eyes.md']]);
  });

  it('adds up the minutes of short sessions, but not the time that the device slept', async () => {
    const first = await watched({ 'Eyes.md': eyes }, []); await vi.advanceTimersByTimeAsync(6 * MINUTE); first.watch.stop(); expect(first.told).toEqual([]);
    vi.setSystemTime(Date.now() + 600 * MINUTE);
    const second = await watched({ 'Eyes.md': eyes }, [], first.stored); await vi.advanceTimersByTimeAsync(MINUTE); vi.setSystemTime(Date.now() + 600 * MINUTE);
    await vi.advanceTimersByTimeAsync(MINUTE); expect(second.told).toEqual([]); await vi.advanceTimersByTimeAsync(5 * MINUTE); expect(second.told).toEqual([['Eyes.md']]);
    second.watch.stop(); const third = await watched({ 'Eyes.md': eyes }, [], first.stored); await vi.advanceTimersByTimeAsync(20 * MINUTE); expect(third.told).toEqual([]);
  });

  it('does not tell again when a broken note gets another name', async () => {
    for (const text of [eyes.replace('rect 0.1', 'rect x'), eyes.replace(/region_id.*\n/, '')]) {
      const { files, file, store, watch, told } = await watched({ 'Eyes.md': text }); await vi.advanceTimersByTimeAsync(MINUTE); expect(told).toHaveLength(1);
      files.delete('Eyes.md'); files.set('Old/Eye.md', text); watch.renamed('Eyes.md', 'Old/Eye.md'); await store.noteRenamed(file('Old/Eye.md') as never, 'Eyes.md'); watch.changed();
      await vi.advanceTimersByTimeAsync(20 * MINUTE); expect(told).toHaveLength(1);
    }
  });
});
