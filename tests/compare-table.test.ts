// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', () => ({ setIcon() {} }));
import { CompareTable, type Compared, type TableOptions, type TableState } from '../src/compare-table';
import type { Wish } from '../src/compare-parts';
import { obsidianElements } from './elements';

let host: HTMLElement, table: CompareTable, all: Compared[] | undefined, total: number | undefined, sizes: Record<string, { width: number; height: number }>, words: Record<string, string>, isShut: boolean, height: number;
let options: { [K in 'openNote' | 'repair' | 'menu' | 'add' | 'onState']: ReturnType<typeof vi.fn> }, want: ReturnType<typeof vi.fn>, keep: { says: () => string; press: ReturnType<typeof vi.fn> };
const region = (title: string, image = 'large.jpg', more: Partial<Compared> = {}): Compared => ({ key: `r-${title}`, notePath: `R/${title}.md`, title, image, geometry: { type: 'rect', x: 0.4, y: 0.4, width: 0.1, height: 0.1 }, ...more });
const tick = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); };
const show = async (state?: Partial<TableState>) => {
  options = { openNote: vi.fn(), repair: vi.fn(), menu: vi.fn(), add: vi.fn(), onState: vi.fn() }; want = vi.fn(); keep = { says: () => 'Keep in a note', press: vi.fn() };
  table = new CompareTable(host, { ...options, keep, regions: () => all && { all, total: total ?? all.length }, size: async (path: string) => { if (!sizes[path]) throw new Error('no'); return sizes[path]; }, words: async (path: string) => words[path] ?? '', pixels: () => ({ at: () => undefined, why: () => undefined, want, end: () => { isShut = true; } }), measure: () => ({ width: 1000, height, words: 100, gap: 10, least: { width: 200, height: 140 } }) } as unknown as TableOptions, state); await tick(50);
};
beforeEach(async () => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] }); vi.advanceTimersByTime(5000); obsidianElements(); host = document.createElement('div'); document.body.append(host); all = [region('A'), region('B', 'small.jpg')]; total = undefined; sizes = { 'large.jpg': { width: 4000, height: 4000 }, 'small.jpg': { width: 1000, height: 1000 } }; words = { 'R/A.md': 'What A shows.' }; isShut = false; height = 600; });
afterEach(() => { table.end(); host.remove(); vi.useRealTimers(); });

const q = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!, places = () => [...host.querySelectorAll<HTMLElement>('.ia-compare__place')], titles = () => places().map((place) => place.querySelector('.ia-compare__title')!.textContent), images = () => [...host.querySelectorAll<HTMLElement>('.ia-compare__image')];
const levels = () => [...host.querySelectorAll('.ia-compare__level')].map((level) => level.textContent), wishes = () => want.mock.lastCall![0] as Wish[], middle = (key: string) => { const { view } = wishes().find((wish) => wish.key === key)!; return Math.round((view.x + view.width / 2) * 1e4) / 1e4; };
const button = (says: string) => [...host.querySelectorAll('button')].find((one) => one.textContent === says || one.getAttribute('aria-label') === says)!, key = async (name: string, more = {}) => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })); await tick(50); };

describe('the comparison', () => {
  it('shows each region with its name and its words', async () => { await show(); expect(titles()).toEqual(['A', 'B']); expect([...host.querySelectorAll('.ia-compare__text')].map((el) => el.textContent)).toEqual(['What A shows.', 'Nothing written yet.']); expect(q('.ia-compare__grid').style.getPropertyValue('--ia-columns')).toBe('2'); });
  it('makes the regions equally large, or one pixel of each image, and says so', async () => { await show(); const [a, b] = levels().map((level) => parseFloat(level!)); expect(Math.round(b / a)).toBe(4); button('Same scale').click(); expect(new Set(levels()).size).toBe(1); expect(q('.ia-compare__status').textContent).toContain('only if the images have the same resolution'); expect(table.state.measure).toBe('scale'); });
  it('waits for the regions', async () => { all = undefined; await show(); expect(q('.ia-compare__status').textContent).toBe('Reading the regions…'); all = [region('A')]; table.news(); await tick(200); expect(titles()).toEqual(['A']); });
  it('says when there are more than it shows', async () => { total = 15; await show(); expect(q('.ia-compare__status').textContent).toContain('The first 2 of 15 regions.'); });
  it('says why a region is not there, and leads to its repair', async () => { all = [region('A'), region('B', 'x.jpg', { problem: 'The image “x.jpg” is not in this vault.' }), region('C', 'broken.jpg'), region('D', undefined, { isGone: true, problem: 'This region is not in the vault.' })]; await show(); const whys = [...host.querySelectorAll('.ia-compare__why')].map((el) => el.textContent); expect(whys).toEqual(['', 'The image “x.jpg” is not in this vault.Repair…', 'The image cannot be opened.', 'This region is not in the vault.']); button('Repair…').click(); expect(options.repair.mock.calls[0][0].title).toBe('B'); expect(wishes().map(({ key }) => key)).toEqual(['r-A']); });
  it('gives the pixels back while another tab covers it, and at its end', async () => { await show(); height = 0; table.resized(); expect(want).toHaveBeenLastCalledWith([]); height = 600; table.resized(); expect(wishes()).toHaveLength(2); table.end(); expect(isShut).toBe(true); });
});

describe('the hand', () => {
  it('moves all images by the same way on the screen with the arrow keys', async () => { await show(); images()[1].focus(); const before = [middle('r-A'), middle('r-B')]; await key('ArrowRight'); const [a, b] = [middle('r-A') - before[0], middle('r-B') - before[1]]; expect(a).toBeGreaterThan(0); expect(a).toBeCloseTo(b, 3); expect(wishes()[0].key).toBe('r-B'); });
  it('moves one image alone when they are not linked, and 0 brings that one back', async () => { await show(); button('Move and zoom all images together').click(); images()[0].focus(); await key('ArrowDown'); await key('+'); expect(Object.keys(table.state.turns)).toEqual(['r-A']); expect(table.state.together).toBe(false); await key('0'); expect(table.state.turns).toEqual({}); });
  it('leaves keys of Obsidian alone', async () => { await show(); images()[0].focus(); await key('ArrowRight', { ctrlKey: true }); expect(table.state.turns).toEqual({}); });
});

describe('news from the vault', () => {
  it('a new name, new words and a region that comes leave the view as it is', async () => { await show(); images()[0].focus(); await key('+'); const { turns } = table.state; all = [region('A', 'large.jpg', { title: 'New', notePath: 'R/New.md' }), region('B', 'small.jpg'), region('C')]; words = { 'R/New.md': 'More.' }; table.news(); await tick(200); expect(titles()).toEqual(['New', 'B', 'C']); expect(q('.ia-compare__text').textContent).toBe('More.'); expect(table.state.turns['r-A']).toEqual(turns['r-A']); expect(document.activeElement).toBe(images()[0]); });
  it('moves nothing under a mouse: what comes goes last, and the places are laid out when the mouse is gone', async () => {
    await show(); const grid = q('.ia-compare__grid'), mouse = (type: string) => grid.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse' })), columns = () => grid.style.getPropertyValue('--ia-columns'); mouse('pointerenter');
    all = [region('C'), ...all!]; table.news(); await tick(200); expect(titles()).toEqual(['A', 'B', 'C']); expect(columns()).toBe('2'); mouse('pointerleave'); await tick(50); expect(titles()).toEqual(['C', 'A', 'B']); expect(columns()).toBe('3');
    mouse('pointerenter'); all = [...all, region('D')]; table.expect(); table.news(); await tick(200); expect(columns()).not.toBe('3'); expect(titles()).toHaveLength(4);
  });
  it('takes no click for a region that came under the pointer by itself', async () => { await show(); all = [region('C'), ...all!]; table.news(); await tick(200); const press = () => places()[0].querySelector('.ia-compare__title')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); press(); expect(options.openNote).not.toHaveBeenCalled(); await tick(600); press(); expect(options.openNote.mock.calls[0][0].title).toBe('C'); });
  it('leads on when the last region is taken away', async () => { await show(); all = []; table.refresh(); await tick(50); expect(q('.ia-compare__nothing').style.display).toBe(''); expect(want).toHaveBeenLastCalledWith([]); });
});

it('comes back as it was looked at, and leaves out what it does not know', async () => { await show({ measure: 'scale', together: false, turns: { 'r-A': { x: 5, y: 6, zoom: 2 }, 'r-B': { x: NaN, y: 0, zoom: 1 } } }); expect(table.state).toEqual({ measure: 'scale', together: false, turns: { 'r-A': { x: 5, y: 6, zoom: 2 } } }); table.end(); await show({ measure: 'toString', turns: null } as unknown as TableState); expect(table.state).toEqual({ measure: 'size', together: true, turns: {} }); });
