// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Drafts, PATIENCE, type DraftPlace } from '../src/drafts';
import type { Shelf } from '../src/picture-shelf';
import type { Draft } from '../src/types';

let disk: Map<string, string>, isFull = false, isBroken = false, isSilent = false, wrote: string[] = [];
const never = () => new Promise<never>(() => undefined), turn = () => new Promise((done) => setTimeout(done));
// As a real database: it takes a copy at once and is done later, so changes arrive while a write is under way.
const write = async (key: string, record?: object) => {
  const taken = record && JSON.stringify(record); wrote.push(key);
  if (isSilent) return never();
  await turn(); if (isFull) throw new Error('full'); if (taken) disk.set(key, taken); else disk.delete(key);
};
const shelf = {
  all: async () => { const found = [...disk.values()].map((one) => JSON.parse(one) as unknown); if (isSilent) return never(); await turn(); if (isBroken) throw new Error('no'); return found; },
  put: (_name: string, key: string, record: object) => write(key, record), drop: (_name: string, key: string) => write(key),
} as unknown as Shelf;
const draft = (name: string): Draft => ({ tool: 'rect', name });
/** What an editor that is opened now gets. */
const taken = (place: DraftPlace) => { let found: Draft | undefined; place.take((one) => { found = one; return true; }); return found?.name; };
const opened = async (drafts: Drafts, path: string) => { const place = drafts.open(path); await drafts.ready(); return { place, found: taken(place) }; };
const names = () => [...disk.values()].map((one) => (JSON.parse(one) as { draft: Draft }).draft.name).sort();
beforeEach(() => { disk = new Map(); isFull = isBroken = isSilent = false; wrote = []; });
afterEach(() => { vi.useRealTimers(); });

describe('drafts on this device', () => {
  it('are there after Obsidian ended without a word', async () => { const drafts = new Drafts(shelf); drafts.open('a.png').keep(draft('One')); await drafts.settled(); expect((await opened(new Drafts(shelf), 'a.png')).found).toBe('One'); });
  it('leave nothing when they are finished', async () => { const drafts = new Drafts(shelf), place = drafts.open('a.png'); place.keep(draft('One')); place.keep(undefined); expect(await place.leave()).toBeUndefined(); await drafts.settled(); expect(disk.size).toBe(0); });
  it('belong to one tab each', async () => {
    const drafts = new Drafts(shelf), one = drafts.open('a.png'); one.keep(draft('One'));
    const two = await opened(drafts, 'a.png'); expect(two.found).toBeUndefined();
    two.place.keep(draft('Two')); two.place.keep(undefined); await drafts.settled(); expect(names()).toEqual(['One']);
  });
  it('go with an image that gets another name, also while they are being made', async () => {
    const drafts = new Drafts(shelf), place = drafts.open('a.png'); drafts.renamed('a.png', 'b.png'); place.keep(draft('One')); drafts.renamed('b.png', 'c.png'); await place.leave();
    expect((await opened(new Drafts(shelf), 'c.png')).found).toBe('One');
  });
  it('go with an image that was renamed before they were read', async () => {
    const before = new Drafts(shelf), place = before.open('a.png'); place.keep(draft('One')); await place.leave();
    const drafts = new Drafts(shelf); drafts.renamed('a.png', 'b.png'); drafts.renamed('b.png', 'c.png');
    expect((await opened(drafts, 'c.png')).found).toBe('One'); await drafts.settled(); expect([...disk.values()][0]).toContain('c.png');
  });
  it('survive a storage that holds something else', async () => { ['null', '3', '{"all":[1]}', '{"path":"a.png"}', '{"key":"k","path":"a.png"}'].forEach((one, at) => disk.set(String(at), one)); expect((await opened(new Drafts(shelf), 'a.png')).found).toBeUndefined(); });
  it('touch no other draft: each write is for one of them', async () => {
    const drafts = new Drafts(shelf), one = drafts.open('a.png'), two = drafts.open('b.png'); one.keep(draft('One')); two.keep(draft('Two')); await drafts.settled();
    const keys = [...disk.keys()]; wrote = []; one.keep(draft('One more')); one.keep(undefined); await drafts.settled(); expect(new Set(wrote)).toEqual(new Set([keys[0]])); expect(names()).toEqual(['Two']);
  });
  it('are at most a hundred: the oldest goes, but never one that an open editor has', async () => {
    const drafts = new Drafts(shelf), mine = drafts.open('mine.png'); mine.keep(draft('Mine'));
    for (let i = 0; i < 101; i++) { const place = drafts.open(`${i}.png`); place.keep(draft(String(i))); void place.leave(); await Promise.resolve(); await Promise.resolve(); }
    await drafts.settled(); expect(disk.size).toBe(100); expect(names()).toContain('Mine'); expect(names()).not.toContain('0'); expect(names()).toContain('100');
    mine.keep(undefined); await drafts.settled(); expect(disk.size).toBe(99); expect(names()).toContain('100');
  });
  it('say when the device could not keep them, and still have them until Obsidian ends', async () => {
    isFull = true; const drafts = new Drafts(shelf), place = drafts.open('a.png'); place.keep(draft('One')); expect(await place.leave()).toBe('session');
    const again = await opened(drafts, 'a.png'); expect(again.found).toBe('One'); isFull = false; again.place.keep(draft('One')); expect(await again.place.leave()).toBe('device');
  });
  it('keep what was there at that moment, and the last of many quick changes', async () => {
    const drafts = new Drafts(shelf), place = drafts.open('a.png'), points = [{ x: 0, y: 0 }];
    for (let i = 1; i < 50; i++) { place.keep({ tool: 'polygon', points }); points.push({ x: i, y: i }); }
    await drafts.settled(); expect((JSON.parse([...disk.values()][0]) as { draft: Draft }).draft.points).toHaveLength(49); expect(wrote.length).toBeLessThan(5);
  });
});

describe('a tab that closes while its shape is saved', () => {
  const closing = async () => {
    const drafts = new Drafts(shelf), other = drafts.open('other.png'); other.keep(draft('Other')); await other.leave();
    const place = drafts.open('a.png'); place.keep(draft('One')); let end!: (failed?: boolean) => void;
    const save = new Promise<void>((done, fail) => { end = (failed) => (failed ? fail(new Error('no')) : done()); }), left = place.leave(save);
    let calls = 0; const next = drafts.open('a.png', () => { calls++; }); await drafts.ready();
    return { drafts, place, end, left, next, calls: () => calls };
  };
  it('ends its own draft, which no new editor had meanwhile', async () => {
    const { drafts, place, end, left, next } = await closing(); expect(taken(next)).toBeUndefined();
    place.keep(undefined); end(); expect(await left).toBeUndefined(); expect(taken(next)).toBeUndefined();
    next.keep(draft('New')); next.keep(undefined); await drafts.settled(); expect(names()).toEqual(['Other']);
  });
  it('gives it to the new editor when the save failed', async () => {
    const { end, left, next, calls } = await closing(); expect(taken(next)).toBeUndefined(); end(true); expect(await left).toBe('device'); expect(calls()).toBeGreaterThan(0); expect(taken(next)).toBe('One');
  });
});

describe('a device whose database does not work', () => {
  const stored = async (name: string) => { const drafts = new Drafts(shelf), place = drafts.open('a.png'); place.keep(draft(name)); await place.leave(); };
  it('loses nothing after a read that failed, and reads again', async () => {
    await stored('Old'); isBroken = true; const drafts = new Drafts(shelf); expect((await opened(drafts, 'a.png')).found).toBeUndefined();
    isBroken = false; const other = drafts.open('b.png'); other.keep(draft('New')); await other.leave(); expect(names()).toEqual(['New', 'Old']); expect((await opened(drafts, 'a.png')).found).toBe('Old');
  });
  it('does not hold up an editor, and gives the draft when it answers', async () => {
    await stored('Old'); vi.useFakeTimers(); let answer!: () => void; const slow = { ...shelf, all: async () => { await new Promise<void>((done) => { answer = done; }); return [...disk.values()].map((one) => JSON.parse(one) as unknown); } } as Shelf;
    const drafts = new Drafts(slow); let calls = 0; const place = drafts.open('a.png', () => { calls++; }); let isReady = false; void drafts.ready().then(() => { isReady = true; });
    await vi.advanceTimersByTimeAsync(PATIENCE - 1); expect(isReady).toBe(false); await vi.advanceTimersByTimeAsync(1); expect(isReady).toBe(true); expect(taken(place)).toBeUndefined();
    answer(); await vi.advanceTimersByTimeAsync(0); expect(calls).toBe(1); expect(taken(place)).toBe('Old');
  });
  it('keeps an older draft beside new work, and says that it waits', async () => {
    await stored('Old'); 
    const drafts = new Drafts(shelf), place = drafts.open('a.png'); place.keep(draft('New')); await drafts.ready();
    expect(place.take(() => true)).toBe(true); expect(place.take(() => true)).toBe(false); await drafts.settled(); expect(names()).toEqual(['New', 'Old']);
  });
  it('ends a tab and Obsidian also when it never answers', async () => {
    isSilent = true; vi.useFakeTimers(); const drafts = new Drafts(shelf), place = drafts.open('a.png'); place.keep(draft('One'));
    const left = place.leave(), all = drafts.settled(); await vi.advanceTimersByTimeAsync(2000); expect(await left).toBe('session'); await all;
  });
  it('gives a draft back when the editor has no room for it now', async () => {
    await stored('Old'); const drafts = new Drafts(shelf), place = drafts.open('a.png'); await drafts.ready(); expect(place.take(() => false)).toBe(false); expect(taken(place)).toBe('Old');
  });
});

describe('more drafts than this device keeps', () => {
  it('end from the oldest, and it is said which', async () => {
    const said: Array<[string, string | undefined]> = [], drafts = new Drafts(shelf, (gone) => { for (const { path, draft: { name } } of gone) said.push([path, name]); });
    const first = drafts.open('a.png'); first.keep(draft('First')); await first.leave();
    for (let i = 1; i < 100; i++) { const place = drafts.open('b.png'); place.keep(draft(`B${i}`)); void place.leave(); } expect(said).toEqual([]);
    drafts.open('c.png').keep(draft('Last')); expect(said).toEqual([['a.png', 'First']]); await drafts.settled(); expect(names()).toHaveLength(100); expect(names()).not.toContain('First');
  });
});
