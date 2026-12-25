import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import type { Cutter } from '../src/region-cutter';
import { RegionCrops, type Wanted } from '../src/region-crops';

vi.stubGlobal('window', globalThis);
const at = (path: string, x = 0.1): Wanted => ({ path, geometry: { type: 'rect', x, y: 0.1, width: 0.2, height: 0.2 } });
const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
let ended: Array<() => void> = [];
/** A cutter that writes down what it does, and images that are as large as their names say. */
function world({ most = Infinity, others = {} as Record<string, Wanted[]>, bad = [] as string[], bytes = 1000 } = {}) {
  const did: string[] = [], stamps: Record<string, string | undefined> = {}; let hold: Promise<void> | undefined;
  const size = (path: string) => Number(/\d+/.exec(path)?.[0] ?? 1) * 1e6;
  const cutter: Cutter = {
    async open(_image, name) { did.push(`open ${name}`); await hold; if (bad.includes(name)) throw new Error('no'); return size(name); },
    async cut(geometry) { did.push(`cut ${(geometry as { x: number }).x}`); return { size: bytes } as Blob; }, rest: () => { did.push('rest'); }, end: () => { did.push('end'); },
  };
  const ready = vi.fn(), crops = new RegionCrops({ stamp: (path) => (path in stamps ? stamps[path] : '1'), bytes: size, read: async () => new Blob(), points: async (path) => size(path), most }, cutter, (path) => others[path] ?? [], ready);
  ended.push(() => crops.end());
  return { did, stamps, crops, ready, wait: () => { let go = () => {}; hold = new Promise((done) => { go = () => { hold = undefined; done(); }; }); return () => go(); } };
}
afterEach(() => { ended.forEach((end) => end()); ended = []; vi.useRealTimers(); });

describe('small crops of regions', () => {
  it('open each image once for all of its regions that are seen', async () => {
    const { did, crops } = world(); crops.want([at('a'), at('b', 0.2), at('a', 0.3)]); await settle();
    expect(did).toEqual(['open a', 'cut 0.1', 'cut 0.3', 'open b', 'cut 0.2']); expect(crops.at(at('a'))).toHaveProperty('size', 1000);
  });
  it('are made once, and again when the file or the shape is another one', async () => {
    const { did, crops, stamps } = world(); crops.want([at('a')]); await settle(); crops.want([at('a')]); await settle(); expect(did).toHaveLength(2);
    stamps.a = '2'; expect(crops.at(at('a'))).toBeUndefined(); crops.want([at('a')]); await settle(); expect(did.slice(2)).toEqual(['open a', 'cut 0.1']);
  });
  it('are not made for what left the screen before its turn', async () => {
    const { did, crops, wait } = world(), go = wait(); crops.want([at('a'), at('b'), at('c')]); await settle(); crops.want([at('d')]); go(); await settle();
    expect(did.filter((what) => what.startsWith('open'))).toEqual(['open a', 'open d']);
  });
  it('say that an image cannot be opened, once, and try again when the file is written again', async () => {
    const bad = ['a'], { did, crops, stamps, ready } = world({ bad }); crops.want([at('a'), at('a', 0.5), at('b')]); await settle(); expect(crops.at(at('a', 0.5))).toBe('damaged'); expect(did.filter((what) => what === 'open a')).toHaveLength(1); expect(ready).toHaveBeenCalled(); expect(crops.at(at('b'))).toHaveProperty('size');
    bad.pop(); stamps.a = '2'; crops.want([at('a')]); await settle(); expect(crops.at(at('a'))).toHaveProperty('size');
  });
  it('leave an image alone that is too large for the device, without opening it', async () => { const { did, crops } = world({ most: 50e6 }); crops.want([at('map 280')]); await settle(); expect(did).toEqual([]); expect(crops.at(at('map 280'))).toBe('large'); });
  it('take the other regions of an image that is slow to open, but not while something on the screen waits', async () => {
    const others = { 'map 280': [at('map 280', 0.1), at('map 280', 0.6), at('map 280', 0.7)], 'photo 12': [at('photo 12', 0.9)] };
    const { did, crops } = world({ others }); crops.want([at('photo 12'), at('map 280')]); await settle(); expect(did).toEqual(['open photo 12', 'cut 0.1', 'open map 280', 'cut 0.1', 'cut 0.6', 'cut 0.7']);
    const busy = world({ others }); busy.crops.want([at('map 280'), at('map 300'), at('photo 2')]); await settle(); expect(busy.did).toEqual(['open photo 2', 'cut 0.1', 'open map 280', 'cut 0.1', 'open map 300', 'cut 0.1']);
  });
  it('wait for an image that is not in the vault, and let go of the open one after a rest', async () => {
    vi.useFakeTimers(); const { did, crops, stamps } = world(); stamps.a = undefined; crops.want([at('a'), at('b')]); await settle(); expect(did).toEqual(['open b', 'cut 0.1']); expect(crops.at(at('a'))).toBeUndefined(); vi.advanceTimersByTime(4000); expect(did.at(-1)).toBe('rest');
  });
  it('go when there are too many, the one that was seen longest ago first, and never what is on the screen', async () => {
    const { crops } = world({ bytes: 10e6 }), all = [1, 2, 3, 4, 5].map((n) => at('a', n / 10)), held = () => all.map((one) => !!crops.at(one)); for (const one of all.slice(0, 3)) { crops.want([one]); await settle(); }
    crops.at(all[0]); crops.want([all[3]]); await settle(); expect(held()).toEqual([true, false, true, true, false]); crops.want(all); await settle(); expect(held()).toEqual([true, true, true, true, true]);
  });
});
