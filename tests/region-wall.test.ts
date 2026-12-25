// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', () => ({ setIcon() {} }));
import type { Entry } from '../src/browse-list';
import { RegionWall, type WallOptions, type WallState } from '../src/region-wall';

interface Make { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
const make = (tag: string, { cls, text, value, attr = {} }: Make = {}) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; if (value !== undefined) (el as HTMLOptionElement).value = value; for (const [name, says] of Object.entries(attr)) el.setAttribute(name, says); return el; };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] }); vi.advanceTimersByTime(5000);
  Object.assign(globalThis, { createEl: make, createDiv: (options: Make) => make('div', options) });
  Object.assign(HTMLElement.prototype, {
    createEl(this: HTMLElement, tag: string, options: Make) { const el = make(tag, options); this.append(el); return el; }, createDiv(this: HTMLElement, options: Make) { return this.createEl('div', options); }, createSpan(this: HTMLElement, options: Make) { return this.createEl('span', options); },
    empty(this: HTMLElement) { this.replaceChildren(); }, addClass(this: HTMLElement, name: string) { this.classList.add(name); }, toggleClass(this: HTMLElement, name: string, on: boolean) { this.classList.toggle(name, on); }, setText(this: HTMLElement, text: string) { this.textContent = text; },
    hide(this: HTMLElement) { this.style.display = 'none'; }, show(this: HTMLElement) { this.style.display = ''; }, toggle(this: HTMLElement, on: boolean) { this.style.display = on ? '' : 'none'; },
  });
});

let host: HTMLElement, wall: RegionWall, entries: Entry[] | undefined, height: number, texts: Record<string, string>, options: { [K in 'open' | 'menu' | 'openGroup' | 'choose' | 'begin' | 'onState']: ReturnType<typeof vi.fn> }, want: ReturnType<typeof vi.fn>;
/** The higher the number, the newer. */
const entry = (n: number, more: Partial<Entry> = {}): Entry => ({ notePath: `R/${n}.md`, id: `r-${String(n).padStart(5, '0')}`, title: `Region ${n}`, image: `scan-${n % 5}.jpg`, tags: [], geometry: { type: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, ...more });
const many = (count: number) => Array.from({ length: count }, (_, n) => entry(n));
/** Four columns, lines of 100, a view of 400. */
function show(state?: Partial<WallState>) {
  options = { open: vi.fn(), menu: vi.fn(), openGroup: vi.fn(), choose: vi.fn(), begin: vi.fn(), onState: vi.fn() }; want = vi.fn();
  wall = new RegionWall(host, { ...options, entries: () => entries, noteAt: (path: string) => ({ mtime: 1, read: async () => texts[path] ?? '' }), crops: () => ({ at: () => undefined, want, end() {} }), isChanged: () => false, isPhone: false, measure: () => ({ columns: 4, row: 100, heading: 30, height }) } as unknown as WallOptions, state);
}
beforeEach(() => { host = document.createElement('div'); document.body.append(host); entries = many(2000); height = 400; texts = {}; });
afterEach(() => { wall.end(); host.remove(); vi.useRealTimers(); });

const q = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!, cards = () => [...host.querySelectorAll<HTMLElement>('.ia-wall__canvas .ia-wall__card')], names = () => cards().map((card) => card.querySelector('.ia-wall__title')!.textContent), status = () => q('.ia-wall__status').textContent, scroller = () => q('.ia-wall__scroller');
const tick = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); }, key = (name: string) => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); };
const type = (words: string) => { q<HTMLInputElement>('.ia-wall__search').value = words; q('.ia-wall__search').dispatchEvent(new Event('input')); }, scroll = async (top: number) => { scroller().scrollTop = top; scroller().dispatchEvent(new Event('scroll')); await tick(50); }, click = (card: HTMLElement, detail = 1) => card.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })), focused = () => (document.activeElement as HTMLElement).dataset.note;

describe('the wall of regions', () => {
  it('holds only the lines in view, whatever the number of regions', async () => {
    show(); expect(names()[0]).toBe('Region 1999'); expect(cards().length).toBeLessThan(40); expect(status()).toBe('2000 regions');
    await scroll(20000); expect(cards().length).toBeLessThan(40); expect(names()).toContain('Region 1199'); expect(want.mock.lastCall![0].length).toBe(cards().length);
  });
  it('keeps what the owner looks at in its place when regions come above it', async () => {
    show(); await scroll(1000); entries = [...entries!, ...Array.from({ length: 8 }, (_, n) => entry(3000 + n))]; wall.refresh(); await tick(200); expect(scroller().scrollTop).toBe(1200);
  });
  it('goes on from the next region when the one at the top is deleted', async () => {
    show(); await scroll(1000); entries = entries!.filter(({ title }) => title !== 'Region 1959'); wall.refresh(); await tick(200); expect(names()).toContain('Region 1958'); expect(scroller().scrollTop).toBe(1000);
  });
  it('does not take a click for a region that came under the pointer by itself', async () => {
    show(); entries = [...entries!, entry(3000)]; wall.refresh(); await tick(200); click(cards()[1]); expect(options.open).not.toHaveBeenCalled(); await tick(600); click(cards()[1]); expect(options.open).toHaveBeenCalledOnce();
  });
  it('waits for its size, and keeps its place while another tab covers it', async () => {
    show(); await scroll(1000); height = 0; scroller().scrollTop = 0; scroller().dispatchEvent(new Event('scroll')); wall.resized(); expect(wall.state.at).toBe('R/1959.md');
  });
  it('waits for the regions', async () => { entries = undefined; show({ at: 'R/1000.md' }); expect(status()).toBe('Reading the regions…'); entries = many(2000); wall.refresh(); await tick(200); expect(names()).toContain('Region 1000'); });
  it('comes back to its words, its order and its place', async () => { show({ words: 'region', order: 'image', limits: [{ kind: 'image', value: 'scan-1.jpg' }], at: 'R/1001.md' }); await tick(50); expect(names()).toContain('Region 1001'); expect(status()).toBe('400 of 2000 regions'); expect(wall.state).toMatchObject({ words: 'region', order: 'image', limits: [{ kind: 'image', value: 'scan-1.jpg' }] }); });
  it('leaves out a remembered state that it does not know', () => { show({ words: 5, order: 'toString', limits: [{ kind: 'x', value: 'y' }, null], at: 7 } as unknown as WallState); expect(wall.state).toEqual({ words: '', order: 'new', limits: [] }); });
});

describe('the search field', () => {
  it('opens the first region that has the words with Enter, also when they were typed just now', async () => { show(); type('Region 77'); q('.ia-wall__search').focus(); key('Enter'); await tick(); expect(options.open.mock.calls[0][0].title).toBe('Region 77'); });
  it('finds what only the text of a note holds', async () => { texts['R/5.md'] = 'a lantern on a hook'; show(); type('lantern'); await tick(300); expect(names()).toEqual(['Region 5']); expect(q('.ia-wall__canvas .ia-wall__sub').textContent).toContain('lantern'); });
  it('says when nothing is found, and leads back to all', async () => { show(); type('zzz'); await tick(300); expect(status()).toBe('0 of 2000 regions'); q('.ia-wall__nothing button').click(); expect(status()).toBe('2000 regions'); });
  it('is emptied by Escape', async () => { show(); type('77'); await tick(300); q('.ia-wall__search').focus(); key('Escape'); expect(status()).toBe('2000 regions'); });
});

describe('the keys', () => {
  it('go from the field to the regions, and bring each into view', () => {
    show(); q('.ia-wall__search').focus(); key('ArrowDown'); expect(focused()).toBe('R/1999.md'); key('ArrowRight'); key('ArrowDown'); expect(focused()).toBe('R/1994.md'); key('End'); expect(focused()).toBe('R/0.md'); expect(scroller().scrollTop).toBe(49600); key('Home'); expect(focused()).toBe('R/1999.md'); expect(scroller().scrollTop).toBe(0);
  });
  it('find one stop for Tab', () => { show(); expect(cards().filter(({ tabIndex }) => tabIndex === 0).map(({ dataset }) => dataset.note)).toEqual(['R/1999.md']); });
  it('go on when the region that has the focus is deleted', async () => { show(); q('.ia-wall__search').focus(); key('ArrowDown'); entries = entries!.slice(0, -1); wall.refresh(); await tick(200); expect(document.activeElement).toBe(scroller()); key('ArrowRight'); expect(focused()).toBeDefined(); });
});

describe('regions that cannot be shown', () => {
  beforeEach(() => { entries = [entry(1), entry(2, { fault: 'image', problem: 'The image “a.jpg” is not in the vault.', geometry: undefined })]; });
  it('stand among the others with the reason, and a press leads on', () => { show(); expect(status()).toBe('2 regions. 1 cannot be shown'); expect(cards()[0].textContent).toContain('The image is missing'); expect(cards()[0].getAttribute('aria-label')).toContain('not in the vault'); click(cards()[0]); expect(options.open.mock.calls[0][0].fault).toBe('image'); });
});

it('leads to an image when there are no regions', () => { entries = []; show(); expect(q('.ia-wall__nothing').textContent).toContain('There are no regions yet'); q('.ia-wall__nothing button').click(); expect(options.begin).toHaveBeenCalledOnce(); });
it('offers as limits only what leaves some out, and takes one away with a press', () => {
  entries = [entry(1, { image: 'a.jpg', tags: ['#x'] }), entry(2, { image: 'b.jpg' })]; show(); q('.ia-wall__filter').click(); const [offers, chosen] = options.choose.mock.calls[0]; expect(offers.map((offer: { limit: { value: string } }) => offer.limit.value).sort()).toEqual(['#x', 'a.jpg', 'b.jpg']);
  chosen({ kind: 'tag', value: '#x' }); expect(names()).toEqual(['Region 1']); q('.ia-wall__chip').click(); expect(names()).toHaveLength(2);
});
