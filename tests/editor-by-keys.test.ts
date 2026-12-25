// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Geometry, HistoryStep, Region, RegionEditorHandle, RegionEditorOptions } from '../src/types';
import { formatShape, parseShape } from '../src/region-note';
import { begin, dice, fromNote, LOOKS, Model, nextAct, play, toNote, type Act, type Known } from './key-model';

const menus: Array<{ titles: string[]; click(title: string): void }> = [];
vi.mock('obsidian', () => ({
  Platform: { isMacOS: false }, setIcon: () => undefined, setTooltip: () => undefined,
  Menu: class {
    private items: Array<{ title: string; action?: () => void }> = [];
    constructor() { menus.push({ titles: [], click: (title) => this.items.find((item) => item.title === title)?.action?.() }); }
    addItem(build: (item: object) => void) { const entry: { title: string; action?: () => void } = { title: '' }; this.items.push(entry); const item = { setTitle: (t: string) => { entry.title = t; return item; }, setIcon: () => item, setWarning: () => item, onClick: (a: () => void) => { entry.action = a; return item; } }; build(item); return this; }
    addSeparator() { return this; } showAtMouseEvent() { return this; }
  },
}));
const { mountRegionEditor } = await import('../src/region-editor');
const { followKey } = await import('../src/one-press');
// As the plugin does it for each window.
window.addEventListener('keydown', followKey, { capture: true });

/** Notes in memory, written as the store writes them, with a history as the tab has one. `slow` holds each write until `let` is called. */
class Notes {
  regions: Region[] = []; writes: string[] = []; slow = false; private gates: Array<() => void> = []; private next = 0;
  private done: Array<[Region[], Region[], string | undefined, string | undefined]> = []; private undone: typeof this.done = [];
  constructor(readonly size: { width: number; height: number }, known: Known[] = []) { for (const { title, shape } of known) this.regions.push(this.region(title, toNote(shape, size.width, size.height))); }
  region(title: string, shape: string, id = `r${++this.next}`): Region { return { id, title, notePath: `Regions/${title}.md`, source: { path: 'Pics/map.png' }, geometry: parseShape(shape) }; }
  private async wait() { if (this.slow) await new Promise<void>((open) => this.gates.push(open)); else await Promise.resolve(); }
  let() { this.gates.splice(0).forEach((open) => open()); }
  private free(title: string, own?: string) { const taken = (name: string) => this.regions.some((one) => one.title.toLowerCase() === name.toLowerCase() && one.title !== own); if (!taken(title)) return title; for (let n = 1; ; n++) if (!taken(`${title} ${n}`)) return `${title} ${n}`; }
  private last?: { movement: object; turn: unknown };
  private turn(next: Region[], back?: string, again?: string, movement?: object) {
    const last = this.done.at(-1);
    if (movement && last && this.last?.movement === movement && this.last.turn === last && last[2] === back) { last[1] = next; this.regions = next; if (JSON.stringify(last[0]) === JSON.stringify(next)) this.done.pop(); return; }
    this.done.push([this.regions, next, back, again]); this.undone.length = 0; this.regions = next; this.last = movement && { movement, turn: this.done.at(-1) };
  }
  /** What a sync brings while no editor is open. */
  change(of: string, shape?: string, title = of) { this.regions = this.regions.map((one) => (one.title === of ? { ...one, title, notePath: `Regions/${title}.md`, geometry: shape ? parseShape(shape) : one.geometry } : one)); }
  newTab() { this.done.length = 0; this.undone.length = 0; }
  options(more: Partial<RegionEditorOptions> = {}): RegionEditorOptions {
    const step = (from: typeof this.done, to: typeof this.done, side: 0 | 1) => async (): Promise<HistoryStep | undefined> => { await this.wait(); const turn = from.pop(); if (!turn) return undefined; to.push(turn); this.regions = turn[side]; return { region: this.regions.find((one) => one.id === turn[side === 0 ? 2 : 3]), message: 'Took a step.' }; };
    return {
      source: { path: 'Pics/map.png', ...this.size }, imageUrl: '', regions: this.regions, onOpenNote: vi.fn(),
      onCreate: async (geometry, title) => { await this.wait(); const region = this.region(this.free(title), formatShape(geometry)); this.writes.push(`new ${formatShape(geometry)}`); this.turn([...this.regions, region], undefined, region.id); return region; },
      onUpdate: async (region, geometry, title, movement) => { await this.wait(); if (!this.regions.some((one) => one.id === region.id)) throw new Error('gone'); const name = title === region.title ? title : this.free(title, region.title), made = this.region(name, formatShape(geometry), region.id); this.writes.push(`${name} ${formatShape(geometry)}`); this.turn(this.regions.map((one) => (one.id === region.id ? made : one)), region.id, region.id, movement); return made; },
      onDelete: async (region) => { await this.wait(); this.turn(this.regions.filter((one) => one.id !== region.id), region.id); return `Deleted “${region.title}”.`; },
      onDuplicate: async (region) => region, currentRegions: () => this.regions,
      history: { next: (way) => ((way === 'undo' ? this.done : this.undone).length ? 'step' : undefined), undo: step(this.done, this.undone, 0), redo: step(this.undone, this.done, 1) }, ...more,
    };
  }
}

let host: HTMLElement, handle: RegionEditorHandle | undefined;
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T & Element>(selector)!;
const view = () => q('.region-editor__viewport'), status = () => q('.region-editor__status').textContent!, place = () => q('.region-editor__place').textContent!;
const down = (key: string, more: KeyboardEventInit = {}) => { const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key; return (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...more })); };
const up = (key: string) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
const tap = async (key: string, times = 1, more: KeyboardEventInit = {}) => { for (let i = 0; i < times; i++) { down(key, more); up(key); await flush(); } };
const hold = (key: string, repeats: number, more: KeyboardEventInit = {}) => { down(key, more); for (let i = 0; i < repeats; i++) down(key, { ...more, repeat: true }); };
const write = (text: string) => { const input = document.activeElement as HTMLInputElement; input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); };
const pointer = (target: EventTarget, type: string, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
function open(options: RegionEditorOptions) { handle = mountRegionEditor(host, options); q<SVGSVGElement>('svg').getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} }); handle.focus(); return handle; }
const shapes = (notes: Notes) => Object.fromEntries(notes.regions.map(({ title, geometry }) => [title, formatShape(geometry)]));

beforeEach(() => { Object.assign(globalThis, { createEl: (tag: string) => document.createElement(tag), createDiv: () => document.createElement('div') }); window.activeDocument = document; host = document.createElement('div'); document.body.append(host); menus.length = 0; });
afterEach(() => { handle?.destroy(); handle = undefined; host.remove(); });
const SIZE = { width: 1000, height: 500 };
const rect = (title: string, l = 100, t = 100, w = 200, h = 100): Known => ({ title, shape: { type: 'rect', l, t, w, h } });

describe('a new region with keys alone', () => {
  it('draws a rectangle from corner to corner, names it, and leaves the focus on the image', async () => {
    const notes = new Notes(SIZE); open(notes.options());
    await tap('ArrowLeft', 3); await tap('ArrowUp'); expect(place()).toContain('497, 249 px');
    await tap(' '); await tap('ArrowRight', 5, { shiftKey: true }); await tap('ArrowDown', 2, { shiftKey: true }); expect(place()).toContain('497, 249 · 100 × 40 px');
    await tap(' '); expect(document.activeElement).toBe(q('.region-editor__namer input')); write('Eyes'); await tap('Enter');
    expect(shapes(notes)).toEqual({ Eyes: 'rect 0.497 0.498 0.1 0.08' }); expect(document.activeElement).toBe(view()); expect(notes.writes).toHaveLength(1);
  });
  it('draws a polygon point by point, and Enter finishes it', async () => {
    const notes = new Notes(SIZE); open(notes.options()); await tap('p');
    await tap('ArrowLeft'); await tap(' '); await tap('ArrowRight', 5, { shiftKey: true }); await tap(' '); await tap('ArrowDown', 5, { shiftKey: true }); await tap(' '); await tap('Enter'); write('Leaf'); await tap('Enter');
    expect(shapes(notes)).toEqual({ Leaf: 'polygon 0.499,0.5 0.599,0.5 0.599,0.7' });
  });
  it('draws from typed numbers, and says what is wrong with them', async () => {
    const notes = new Notes(SIZE); open(notes.options()); await tap('n'); write('10 20 300'); await tap('Enter'); expect(q('.region-editor__namer').textContent).toMatch(/four numbers.*There are 3/);
    write('900 0 200 10'); await tap('Enter'); expect(q('.region-editor__namer').textContent).toMatch(/outside the image, which is 1000 × 500 px/);
    write('10 20 300 40'); await tap('Enter'); write('Typed'); await tap('Enter'); expect(shapes(notes)).toEqual({ Typed: 'rect 0.01 0.04 0.3 0.08' });
  });
  it('offers the name that a region has now, when it was renamed while it is drawn anew', async () => { const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); q('.region-editor__item').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); menus.at(-1)!.click('Redraw shape'); await tap('F2'); write('Two'); await tap('Enter'); await tap('n'); write('1 1 50 50'); await tap('Enter'); expect(q<HTMLInputElement>('.region-editor__namer input').value).toBe('Two'); });
  it('shows the new name when news came while it was typed', async () => { const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); await tap('F2'); write('Two'); handle!.setRegions([...notes.regions]); await tap('Enter'); expect(q('.region-editor__item-title').textContent).toBe('Two'); });
  it('draws the same shape again, brought to its place by arrows or by a click', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' }));
    await tap('s'); await tap('ArrowRight', 2); await tap(' '); write('Two'); await tap('Enter');
    await tap('s'); pointer(q('svg'), 'pointerdown', 50, 50); pointer(q('svg'), 'pointerup', 50, 50); write('Three'); await tap('Enter');
    expect(shapes(notes)).toEqual({ One: 'rect 0.1 0.2 0.2 0.2', Two: 'rect 0.102 0.2 0.2 0.2', Three: 'rect 0.4 0.4 0.2 0.2' });
  });
  it('closes only the field, and not the drawing under it, with a held Escape', async () => {
    const notes = new Notes(SIZE); open(notes.options()); await tap(' ', 2); await tap('ArrowRight', 5); await tap('n'); expect(q('.region-editor__namer')).not.toBeNull();
    hold('Escape', 5); await flush(); expect(q('.region-editor__namer')).toBeNull(); expect(place()).toContain('5 ×'); up('Escape');
    // An Escape that closed a window above the editor is still down when the focus comes back.
    expect(down('Escape', { repeat: true })).toBe(false); expect(place()).toContain('5 ×'); up('Escape'); await tap('Escape'); expect(status()).toBe('Drawing discarded.');
  });
  it('asks before it changes a name, and a held Enter is no answer', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); await tap('F2'); write('a/b'); hold('Enter', 5); await flush(); expect(notes.regions[0]!.title).toBe('One'); expect(status()).toMatch(/Press Enter/); up('Enter'); await tap('Escape');
    await tap('n'); write('1 1 50 50'); hold('Enter', 3); up('Enter'); await flush(); expect(notes.writes).toHaveLength(1);
    await tap('r'); await tap('n'); write('1 1 50 50'); await tap('Enter'); write('c/d'); hold('Enter', 5); await flush(); expect(notes.writes).toHaveLength(1); up('Enter');
  });
  it('deletes one region with a held Delete', async () => { const notes = new Notes(SIZE, [rect('One'), rect('Two', 400)]); open(notes.options({ selectedId: 'r1' })); q('.region-editor__item-title').focus(); hold('Delete', 1); for (let i = 0; i < 4; i++) { await flush(); down('Delete', { repeat: true }); q('.region-editor__item-title')?.click(); } up('Delete'); await flush(); expect(notes.regions).toHaveLength(1); });
  it('does nothing in the note or window that a held key opened, until the key is up', async () => {
    const note = document.createElement('textarea'), typed: string[] = []; document.body.append(note); note.addEventListener('keydown', (event) => { typed.push(event.key); });
    open(new Notes(SIZE, [rect('One')]).options({ selectedId: 'r1', onOpenNote: () => note.focus() })); const button = q('.region-editor__open-note'); button.focus(); down('Enter'); button.click();
    expect(document.activeElement).toBe(note); handle!.destroy(); for (let i = 0; i < 3; i++) expect(down('Enter', { repeat: true })).toBe(false); expect(typed).toEqual([]);
    up('Enter'); expect(down('Enter')).toBe(true); down('Enter', { repeat: true }); expect(typed).toEqual(['Enter', 'Enter']); note.remove();
  });
  it('types nothing into the field that a held letter opened, until the key is up', async () => {
    open(new Notes(SIZE).options()); down('n'); await flush(); expect(document.activeElement).toBe(q('.is-numbers input')); expect(down('n', { repeat: true })).toBe(false);
    up('n'); expect(down('n')).toBe(true);
  });
  it('does nothing for a key that is held from before the editor had the focus', async () => {
    const other = document.createElement('input'); document.body.append(other); const notes = new Notes(SIZE, [rect('One'), rect('Two', 400)]); open(notes.options({ selectedId: 'r1' }));
    other.focus(); down('Delete'); handle!.focus(); for (let i = 0; i < 3; i++) down('Delete', { repeat: true }); await flush(); expect(notes.regions).toHaveLength(2);
    up('Delete'); await tap('Delete'); expect(notes.regions).toHaveLength(1); other.remove();
  });
  it('does not finish a shape, or write into the name, with the repeats of a held key', async () => {
    const notes = new Notes(SIZE); open(notes.options()); await tap('ArrowLeft'); hold('Enter', 5); await flush(); up('Enter'); expect(q('.region-editor__namer')).toBeNull();
    await tap('ArrowRight', 1, { shiftKey: true }); await tap('ArrowDown', 1, { shiftKey: true }); down('Enter'); expect(down('Enter', { repeat: true })).toBe(false); expect(q('.region-editor__namer').textContent).not.toMatch(/Type a name/);
  });
});

describe('a saved region with keys alone', () => {
  it('moves by one pixel, or by the longer step that the screen names', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); await flush(); expect(place()).toContain('arrows 1 px, Shift 20 px');
    await tap('ArrowRight'); expect(shapes(notes).One).toBe('rect 0.101 0.2 0.2 0.2'); await tap('ArrowDown', 1, { shiftKey: true }); expect(shapes(notes).One).toBe('rect 0.101 0.24 0.2 0.2');
  });
  it('writes a held key once, when it comes up, and undo takes all of it back', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); const said: string[] = []; const watch = new MutationObserver(() => said.push(status())); watch.observe(q('.region-editor__status'), { childList: true, characterData: true, subtree: true });
    hold('ArrowRight', 20); await flush(); expect(notes.writes).toEqual([]); expect(place()).toContain('121, 100'); up('ArrowRight'); await flush();
    expect(notes.writes).toEqual(['One rect 0.121 0.2 0.2 0.2']); expect(said).toEqual(['Saved: left 121, top 100, width 200, height 100.']); watch.disconnect();
    await tap('z', 1, { ctrlKey: true }); expect(shapes(notes).One).toBe('rect 0.1 0.2 0.2 0.2');
  });
  it('holds one corner after another, and changes only the edges of that corner', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); await tap('c', 3); expect(status()).toContain('bottom right corner at 300, 200'); expect(host.querySelectorAll('.region-editor__handle.is-held')).toHaveLength(1);
    await tap('ArrowLeft'); await tap('ArrowDown'); expect(shapes(notes).One).toBe('rect 0.1 0.2 0.199 0.202'); await tap('c', 2); await tap('ArrowRight'); expect(shapes(notes).One).toBe('rect 0.101 0.2 0.199 0.202');
  });
  it('holds the corner that was dragged with the mouse, so that the arrows place it exactly', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); const grip = host.querySelectorAll('.region-editor__handle')[2];
    pointer(grip, 'pointerdown', 30, 40); pointer(q('.region-editor__stage'), 'pointermove', 40, 60); pointer(q('.region-editor__stage'), 'pointerup', 40, 60); await flush(); expect(shapes(notes).One).toBe('rect 0.1 0.2 0.3 0.4');
    view().focus(); await tap('ArrowRight'); expect(shapes(notes).One).toBe('rect 0.1 0.2 0.301 0.4');
  });
  it('changes only the number that was typed', async () => {
    const notes = new Notes({ width: 300, height: 300 }); notes.regions = [notes.region('One', 'rect 0.1111 0.2222 0.3333 0.4444')]; open(notes.options({ selectedId: 'r1' })); await tap('n');
    const input = document.activeElement as HTMLInputElement; expect(input.value).toBe('33 67 100 133'); write('33 67 120 133'); await tap('Enter'); expect(shapes(notes).One).toBe('rect 0.1111 0.2222 0.3989 0.4444'); expect(document.activeElement).toBe(view());
  });
  it('places an edge exactly on an image that is too large for four decimals', async () => {
    const notes = new Notes({ width: 20000, height: 10000 }, [rect('One', 1000, 1000, 5000, 5000)]); open(notes.options({ selectedId: 'r1' })); const lefts: number[] = [];
    for (let i = 0; i < 5; i++) { await tap('ArrowRight'); lefts.push(Math.round(Number(shapes(notes).One.split(' ')[1]) * 20000)); } expect(lefts).toEqual([1001, 1002, 1003, 1004, 1005]);
  });
  it('goes on from a step that is still being saved, and does what was pressed meanwhile in order', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); notes.slow = true;
    down('ArrowRight'); up('ArrowRight'); down('ArrowRight'); up('ArrowRight'); down('ArrowDown'); up('ArrowDown'); down('Delete'); up('Delete');
    for (let i = 0; i < 6; i++) { notes.let(); await flush(); } expect(notes.writes).toEqual(['One rect 0.101 0.2 0.2 0.2', 'One rect 0.102 0.202 0.2 0.2']); expect(notes.regions).toEqual([]);
  });
  it('ends the step of a held key when the mouse is pressed, so that a drag never starts from an old shape', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); hold('ArrowRight', 49); const shape = q('.region-editor__region');
    pointer(shape, 'pointerdown', 20, 30); pointer(q('.region-editor__stage'), 'pointermove', 20, 50); pointer(q('.region-editor__stage'), 'pointerup', 20, 50); up('ArrowRight'); await flush(); expect(notes.writes).toEqual(['One rect 0.15 0.2 0.2 0.2']);
    pointer(q('.region-editor__region'), 'pointerdown', 20, 30); pointer(q('.region-editor__stage'), 'pointermove', 20, 50); pointer(q('.region-editor__stage'), 'pointerup', 20, 50); await flush(); expect(shapes(notes).One).toBe('rect 0.15 0.4 0.2 0.2');
  });
  it('takes Escape and undo as “not this” while the key is down, and ignores the rest of that key', async () => {
    for (const no of [() => down('Escape'), () => down('z', { ctrlKey: true })]) { const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); hold('ArrowRight', 4); no(); down('ArrowRight', { repeat: true }); up('ArrowRight'); await flush(); expect(notes.writes).toEqual([]); expect(q('.region-editor__region').getAttribute('x')).toBe('0.1'); expect(status()).toBe('The change was not made.'); handle!.destroy(); }
  });
  it('saves a step when the editor loses the keyboard, when the tab closes, and when Obsidian ends', async () => {
    const other = document.createElement('input'); document.body.append(other);
    for (const end of [() => other.focus(), () => window.dispatchEvent(new Event('blur')), () => handle!.destroy(), () => void handle!.flush()]) { const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); hold('ArrowRight', 4); end(); await new Promise((done) => setTimeout(done, 20)); expect(notes.writes).toEqual(['One rect 0.105 0.2 0.2 0.2']); handle!.destroy(); }
    other.remove();
  });
  it('shows the saved shape and the reason when a step cannot be saved', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1', onUpdate: async () => { throw new Error('the disk is full'); } })); await tap('ArrowRight'); expect(status()).toBe('Could not save the shape: the disk is full'); expect(q('.region-editor__region').getAttribute('x')).toBe('0.1');
  });
});

describe('keys that are not the editor’s', () => {
  it('leaves the arrows to the page when nothing is selected', async () => { open(new Notes(SIZE, [rect('One')]).options()); expect(down('ArrowDown')).toBe(true); });
  it('leaves a new key to the command that has it, and keeps the old ones', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1', isTaken: (event) => event.shiftKey && event.key === 'ArrowUp' })); expect(down('ArrowUp', { shiftKey: true })).toBe(true); expect(down('ArrowUp')).toBe(false); up('ArrowUp'); await flush();
  });
  it('leaves keys with a modifier alone, and all keys while an input method composes', async () => {
    const notes = new Notes(SIZE, [rect('One')]); open(notes.options({ selectedId: 'r1' })); for (const more of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) for (const key of ['ArrowUp', ' ', 'n', 's', 'c']) expect(down(key, more)).toBe(true);
    await tap('F2'); write('नदी'); expect(down('Enter', { isComposing: true })).toBe(true); expect(notes.writes).toEqual([]);
    expect(down('Escape', { isComposing: true })).toBe(true); expect((document.activeElement as HTMLInputElement).value).toBe('नदी');
  });
  it('knows its letters by their place on a layout without Latin letters', async () => { const notes = new Notes(SIZE); open(notes.options()); down('з', { code: 'KeyP' }); expect(q('[data-tool="polygon"]').getAttribute('aria-pressed')).toBe('true'); });
});

describe('the focus and the list', () => {
  it('is one stop of Tab, and the arrows go through it', async () => {
    open(new Notes(SIZE, [rect('One'), rect('Two'), rect('Three')]).options()); const stops = () => Array.from(host.querySelectorAll<HTMLElement>('.region-editor__item-title')).filter((one) => one.tabIndex === 0).map((one) => one.textContent);
    expect(stops()).toEqual(['One']); q('.region-editor__item-title').focus(); await tap('ArrowDown'); await tap('ArrowDown'); expect(document.activeElement!.textContent).toBe('Three'); expect(stops()).toEqual(['Three']); await tap('Home'); expect(document.activeElement!.textContent).toBe('One'); await tap('Enter'); expect(document.activeElement).toBe(view());
  });
  it('stays on the region after a rename and after the list is drawn again, and goes to the next one after a delete', async () => {
    const notes = new Notes(SIZE, [rect('One'), rect('Two')]); open(notes.options()); q('.region-editor__item-title').focus(); await tap('Enter'); q('.region-editor__item-title').click(); await tap('F2'); write('Uno'); await tap('Enter'); expect(document.activeElement!.textContent).toBe('Uno');
    handle!.setRegions([...notes.regions, notes.region('New', 'rect 0 0 0.5 0.5')]); expect(document.activeElement!.textContent).toBe('Uno'); notes.regions = [...notes.regions]; await tap('Delete'); expect(document.activeElement!.textContent).toBe('Two'); hold('Delete', 5); await flush(); expect(notes.regions.map((one) => one.title)).toEqual(['Two']);
  });
  it('comes back to the field when saving fails', async () => { const notes = new Notes(SIZE); open(notes.options({ onCreate: async () => { throw new Error('no'); } })); await tap('n'); write('1 1 100 100'); await tap('Enter'); write('Name'); await tap('Enter'); expect(document.activeElement).toBe(q('.region-editor__namer input')); expect((document.activeElement as HTMLInputElement).value).toBe('Name'); });
  it('takes no focus when the owner is in another tab', async () => { const other = document.createElement('input'); document.body.append(other); other.focus(); handle = mountRegionEditor(host, new Notes(SIZE).options({ isInFront: () => false })); handle.resume({ tool: 'rect', shape: { type: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, name: 'Half' }, false); await flush(); expect(document.activeElement).toBe(other); expect(q<HTMLInputElement>('.region-editor__namer input').value).toBe('Half'); other.remove(); });
});

describe('what is begun comes back', () => {
  const again = async (notes: Notes, act: () => Promise<void>, isChanged = false) => { let kept: Draft | undefined; const onDraft = (draft?: Draft) => { kept = draft && JSON.parse(JSON.stringify(draft)) as Draft; }; open(notes.options({ onDraft })); await act(); handle!.destroy(); open(notes.options({ onDraft })); if (kept) handle!.resume(kept, isChanged); return () => kept; };
  it('keeps a shape that the mouse drew, with the name that was typed so far', async () => {
    const notes = new Notes(SIZE), kept = await again(notes, async () => { pointer(q('svg'), 'pointerdown', 10, 20); pointer(q('svg'), 'pointermove', 30, 50); pointer(q('svg'), 'pointerup', 30, 50); write('Half a na'); });
    expect(status()).toContain('Your unfinished shape is back.'); expect(q<HTMLInputElement>('.region-editor__namer input').value).toBe('Half a na'); await flush(); await tap('Enter'); expect(shapes(notes)).toEqual({ 'Half a na': 'rect 0.1 0.2 0.2 0.3' }); expect(kept()).toBeUndefined();
  });
  it('keeps numbers and a new name that were half typed when the tab closed', async () => {
    for (const [key, words] of [['n', '1 2 3'], ['F2', 'Half a na']]) {
      const notes = new Notes(SIZE, [rect('One')]); let kept: Draft | undefined; open(notes.options({ selectedId: 'r1', onDraft: (draft) => { kept = draft && structuredClone(draft); } }));
      await tap(key); write(words); const last = kept; handle!.destroy(); await flush(); expect(last).toBeDefined(); open(notes.options()); handle!.resume(last!, false); expect((document.activeElement as HTMLInputElement).value).toBe(words); expect(notes.regions[0]!.title === 'One' || key === 'F2').toBe(true); handle!.destroy(); host.replaceChildren();
    }
  });
  it('is not kept when the tab closed while the shape was being saved', async () => {
    const notes = new Notes(SIZE, [rect('Eyes')]); let kept: Draft | undefined; open(notes.options({ onDraft: (draft) => { kept = draft; } })); await tap('r'); await tap('n'); write('1 1 100 100'); await tap('Enter'); write('Eyes'); notes.slow = true; down('Enter');
    handle!.destroy(); expect(kept?.name).toBe('Eyes'); notes.let(); await flush(); expect(Object.keys(shapes(notes))).toEqual(['Eyes', 'Eyes 1']); expect(kept).toBeUndefined();
  });
  it('says when the picture is another one by now', async () => { await again(new Notes(SIZE), async () => { await tap('n'); write('1 1 100 100'); await tap('Enter'); }, true); expect(status()).toContain('Look at your shape before you save it.'); });
  it('does not offer a shape again that was saved just before the end', async () => { const notes = new Notes(SIZE, [rect('One')]); open(notes.options()); expect(handle!.resume({ tool: 'rect', shape: parseShape('rect 0.1 0.2 0.2 0.2'), name: 'One' }, false)).toBe(true); expect(q('.region-editor__namer')).toBeNull(); });
  it('names the region that is gone, and does not drop the words typed for it', async () => { open(new Notes(SIZE).options()); handle!.resume({ tool: 'select', rename: { id: 'x', notePath: 'Regions/Gone.md', title: 'Old', shape: 'rect 0 0 1 1', name: 'New words' } }, false); expect(status()).toContain('New words'); });
});

/** What the editor shows, for the comparison with the model. */
const seen = () => { const field = document.activeElement as HTMLInputElement | null, isField = field?.localName === 'input'; return { tool: q('.region-editor__tool.is-active').dataset.tool, sel: host.querySelector('.region-editor__item.is-selected .region-editor__item-title, .region-editor__item.is-selected .region-editor__rename') ? (host.querySelector('.region-editor__item.is-selected .region-editor__item-title')?.textContent ?? '(renaming)') : undefined, field: isField ? field!.value : undefined, held: Array.from(host.querySelectorAll('.region-editor__handle')).findIndex((one) => one.classList.contains('is-held')), focus: view().contains(document.activeElement) || isField || document.activeElement?.className === 'region-editor__item-title' ? true : (document.activeElement?.className ?? 'nothing') }; };
const drawn = (W: number, H: number) => { const node = host.querySelector('.region-editor__draft'); if (!node) return undefined; if (node.localName !== 'rect') return fromNote(`polygon ${node.getAttribute('points')}`, W, H); return fromNote(`rect ${['x', 'y', 'width', 'height'].map((name) => node.getAttribute(name)).join(' ')}`, W, H); };

describe('random keys, against a model of its own', () => {
  const SIZES = [[1, 1], [3, 2], [40, 1000], [950, 1000], [1400, 1300], [4999, 600], [5000, 5000], [20000, 12345]] as const;
  const run = async (seed: number, steps: number) => {
    const roll = dice(seed), [W, H] = SIZES[seed % SIZES.length], known = begin(W, H, roll), notes = new Notes({ width: W, height: H }, known), model = new Model(W, H, structuredClone(known)), log: string[] = [`${W} × ${H}`, JSON.stringify(known)];
    let kept: Draft | undefined; const onDraft = (draft?: Draft) => { kept = draft && JSON.parse(JSON.stringify(draft)) as Draft; };
    open(notes.options({ onDraft }));
    const act = async (what: Act) => {
      if (what.do === 'arrow') { hold(what.key, what.repeats, { shiftKey: what.shift }); up(what.key); }
      else if (what.do === 'type') write(what.text);
      else if (what.do === 'reopen') { handle!.destroy(); await flush(); notes.newTab(); if (what.change) notes.change(what.change.of, what.change.shape && toNote(what.change.shape, W, H), what.change.title); open(notes.options({ onDraft })); if (kept) handle!.resume(kept, false); }
      else if (what.do === 'blur') window.dispatchEvent(new Event('blur')); else if (what.do === 'refresh') { handle!.setRegions(notes.regions); handle!.refresh(); }
      else if (what.do === 'pick') handle!.select(notes.regions.find((one) => one.title === what.of)!.id);
      else if (what.do === 'theirs' || what.do === 'mine') host.querySelectorAll<HTMLElement>('.region-editor__answer')[what.do === 'mine' ? 1 : 0]?.click();
      else if (what.do === 'redraw') { if (model.sel && !model.field) { host.querySelector('.region-editor__item.is-selected')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); menus.at(-1)!.click('Redraw shape'); } }
      else { const [key, more] = ({ space: [' '], enter: ['Enter'], escape: ['Escape'], delete: ['Delete'], undo: ['z', { ctrlKey: true }], redo: ['z', { ctrlKey: true, shiftKey: true }], C: ['C', { shiftKey: true }] } as Record<string, [string, KeyboardEventInit?]>)[what.do] ?? [what.do]; if (!model.field || ['enter', 'escape'].includes(what.do)) { down(key, more); up(key); } }
      await flush();
    };
    for (let i = 0; i < steps; i++) {
      const what = nextAct(model, roll); log.push(JSON.stringify(what)); if (process.env.SAY) process.stderr.write(`${JSON.stringify(what)} ${JSON.stringify(model.regions)} sel ${model.sel} held ${model.held} ${document.querySelector(".region-editor__status")?.textContent}\n`); await act(what); play(model, what);
      const now = { ...seen(), asks: LOOKS.has(what.do) && !!host.querySelector('.region-editor__question') }, want = { tool: model.mode, sel: model.renaming ? '(renaming)' : model.sel, field: (model.renaming ?? model.naming ?? model.numbers)?.text, asks: LOOKS.has(what.do) && model.asks(false), held: model.mode === 'select' && model.sel ? model.held ?? -1 : -1, focus: true };
      const at = `seed ${seed}, step ${i}: ${log.slice(-6).join(' ')} (${log[0]})`;
      // A rename of a region that is not the selected one cannot happen, so its row is the selected one.
      expect(now, at).toEqual(want);
      expect(Object.fromEntries(notes.regions.map((one) => [one.title, fromNote(formatShape(one.geometry), W, H)])), at).toEqual(Object.fromEntries(model.regions.map((one) => [one.title, one.shape])));
      if (model.draft) expect(drawn(W, H), at).toEqual(model.draft); else if (!model.points.length) expect(drawn(W, H), at).toBeUndefined();
    }
  };
  const seeds = Number(process.env.SEEDS ?? 40), from = Number(process.env.SEED ?? 1);
  it(`holds for ${seeds} runs of 60 keys`, async () => { for (let seed = from; seed < from + seeds; seed++) { if (process.env.SAY) process.stderr.write(`seed ${seed}\n`); await run(seed, 60); handle?.destroy(); host.replaceChildren(); } }, 600_000);
});
