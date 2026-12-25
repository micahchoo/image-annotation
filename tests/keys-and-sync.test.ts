// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Window as HappyWindow } from 'happy-dom';
import type { Draft, RegionEditorHandle } from '../src/types';
import { eyes, fakeApp } from './fake-app';

const menus: Array<{ click(title: string, event?: Event): void }> = [];
vi.mock('obsidian', async () => ({
  parseYaml: (await import('yaml')).parse, Platform: { isMacOS: false }, setIcon: () => undefined, setTooltip: () => undefined,
  Menu: class {
    private items: Array<{ title: string; action?: (event?: Event) => void }> = [];
    constructor() { menus.push({ click: (title, event) => this.items.find((item) => item.title === title)?.action?.(event) }); }
    addItem(build: (item: object) => void) { const entry: { title: string; action?: () => void } = { title: '' }; this.items.push(entry); const item = { setTitle: (t: string) => { entry.title = t; return item; }, setIcon: () => item, setWarning: () => item, onClick: (act: () => void) => { entry.action = act; return item; } }; build(item); return this; }
    addSeparator() { return this; } showAtMouseEvent() { return this; }
  },
}));
const { mountRegionEditor } = await import('../src/region-editor'), { followKey } = await import('../src/one-press');
const { RegionHistory } = await import('../src/history'), { RegionStore } = await import('../src/store');
window.addEventListener('keydown', followKey, { capture: true });

const PATH = 'Regions/Eyes.md', COPY = 'Regions/Eyes.sync-conflict-20261224-101112-ABCDEFG.md', IMAGE = 'Media/pic.jpg';
let host: HTMLElement, handle: RegionEditorHandle | undefined;
/** A save waits for this, as on a slow disk. */
let gate: Promise<void> | undefined;
const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T & Element>(selector)!;
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
const send = (type: string, key: string, more: KeyboardEventInit = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true, ...more }));
const down = (key: string, repeat = false) => send('keydown', key, { repeat }), up = async (key: string) => { send('keyup', key); await flush(); };
const status = () => q('.region-editor__status').textContent!, chosen = () => q('.region-editor__item.is-selected .region-editor__item-title')?.textContent;
const withoutId = (text?: string) => text?.replace(/region_id:.*/, '');
const shapeOf = (text?: string) => /shape: "?([^"\n]*)/.exec(text ?? '')?.[1];

/** The editor on the real store and its history, joined as the tab joins them. The image has 1,000 × 1,000 pixels, so one step is 0.001. */
async function open(more: Record<string, string> = {}, onDraft?: (draft: Draft | undefined) => void, notify?: (message: string) => void) {
  const fake = fakeApp({ [PATH]: eyes, ...more }), store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
  const history = new RegionHistory(store, () => 0), news = () => handle?.setRegions(store.regionsForImage(IMAGE));
  const comes = async (path: string, text: string) => { fake.files.set(path, text); await store.noteChanged(fake.file(path) as never); news(); await flush(); };
  const goes = (path: string) => { fake.files.delete(path); store.noteRemoved(path); news(); };
  handle = mountRegionEditor(host, {
    source: { path: IMAGE, width: 1000, height: 1000 }, imageUrl: '', regions: store.regionsForImage(IMAGE), selectedId: store.regionAt(PATH)!.id, onOpenNote: vi.fn(), onDraft, notify,
    onCreate: (geometry, title) => history.create({ path: IMAGE }, geometry, title), onUpdate: (region, geometry, title, movement) => gate ? gate.then(() => history.update(region, geometry, title, movement)) : history.update(region, geometry, title, movement),
    onDelete: async (region) => { await history.remove(region); return 'Deleted.'; }, currentRegions: () => store.regionsForImage(IMAGE), currentOf: (region) => store.current(region), history,
  });
  handle.focus();
  /** As a sync does it: the note becomes the copy, and another file takes its place. */
  const conflict = async (text = fake.files.get(PATH)!) => { goes(PATH); await comes(COPY, text); await comes(PATH, text); };
  return { ...fake, comes, goes, conflict };
}
beforeEach(() => { gate = undefined; Object.assign(globalThis, { createEl: (tag: string) => document.createElement(tag), createDiv: () => document.createElement('div') }); window.activeDocument = document; host = document.createElement('div'); document.body.append(host); menus.length = 0; });
afterEach(() => { handle?.destroy(); handle = undefined; host.remove(); });

const moved = (by: number) => { const [, x, ...rest] = shapeOf(eyes)!.split(' '); return ['rect', String(Number((Number(x) + by / 1000).toFixed(4))), ...rest].join(' '); };

describe('a conflict copy comes while the keys move a region', () => {
  it('gets nothing of a held key: the shape goes to the region in hand, as one step of undo', async () => {
    const { files, conflict } = await open(); down('ArrowRight'); for (let i = 0; i < 4; i++) down('ArrowRight', true);
    await conflict(); for (let i = 0; i < 5; i++) down('ArrowRight', true);
    await up('ArrowRight'); expect(shapeOf(files.get(PATH))).toBe(moved(10)); expect(withoutId(files.get(COPY))).toBe(withoutId(eyes)); expect(chosen()).toBe('Eyes');
    send('keydown', 'z', { ctrlKey: true }); await flush(); expect(files.get(PATH)).toBe(eyes); expect(withoutId(files.get(COPY))).toBe(withoutId(eyes));
  });
  it('gets nothing of the next press, though it has the same shape', async () => {
    const { files, conflict } = await open(); down('ArrowRight'); await up('ArrowRight'); await conflict();
    down('ArrowRight'); await up('ArrowRight'); expect(shapeOf(files.get(PATH))).toBe(moved(2)); expect(shapeOf(files.get(COPY))).toBe(moved(1));
  });
  it('is moved by the keys when it is the one selected', async () => {
    const { files, conflict } = await open(); await conflict(); handle!.select(Array.from(host.querySelectorAll<HTMLElement>('.region-editor__item')).find((one) => one.textContent!.includes('conflict'))!.dataset.regionId!);
    down('ArrowRight'); await up('ArrowRight'); expect(shapeOf(files.get(COPY))).toBe(moved(1)); expect(files.get(PATH)).toBe(eyes);
  });
  it('is not written when the note is away at the moment the key comes up, and the screen says so', async () => {
    const { files, comes, goes } = await open(); down('ArrowRight'); goes(PATH); await comes(COPY, eyes); expect(chosen()).toBe('Eyes');
    await up('ArrowRight'); expect([...files.keys()]).toEqual([COPY]); expect(shapeOf(files.get(COPY))).toBe(moved(0)); expect(status()).toMatch(/Could not save the shape/);
    await comes(PATH, eyes); expect(chosen()).toBe('Eyes'); down('ArrowRight'); await up('ArrowRight'); expect(shapeOf(files.get(PATH))).toBe(moved(1)); expect(shapeOf(files.get(COPY))).toBe(moved(0));
  });
  it('gets none of the numbers that were typed for the region', async () => {
    const { files, conflict } = await open(); down('n'); await up('n'); const field = document.activeElement as HTMLInputElement; await conflict();
    expect(document.activeElement).toBe(field); field.value = '10 20 300 400'; down('Enter'); await up('Enter');
    expect(shapeOf(files.get(PATH))).toBe('rect 0.01 0.02 0.3 0.4'); expect(withoutId(files.get(COPY))).toBe(withoutId(eyes));
  });
  it('gets no numbers while the note is away, and the field keeps what was typed', async () => {
    const { files, comes, goes } = await open(); down('n'); await up('n'); const field = document.activeElement as HTMLInputElement; field.value = '10 20 300 400'; goes(PATH); await comes(COPY, eyes);
    down('Enter'); await up('Enter'); expect(shapeOf(files.get(COPY))).toBe(moved(0)); expect(host.querySelector('.region-editor__namer-note.is-error')!.textContent).toContain('not here any more'); expect(field.value).toBe('10 20 300 400');
    await comes(PATH, eyes); field.focus(); down('Enter'); await up('Enter'); expect(shapeOf(files.get(PATH))).toBe('rect 0.01 0.02 0.3 0.4'); expect(shapeOf(files.get(COPY))).toBe(moved(0));
  });
  it('gets none of the numbers that a closed tab kept', async () => {
    const { files, conflict } = await open(); await conflict(); handle!.resume({ tool: 'select', region: { id: 'r-1', notePath: PATH, title: 'Eyes', shape: shapeOf(eyes)! }, numbers: '10 20 300 400' }, false);
    await flush(); down('Enter'); await up('Enter'); expect(shapeOf(files.get(PATH))).toBe('rect 0.01 0.02 0.3 0.4'); expect(withoutId(files.get(COPY))).toBe(withoutId(eyes));
  });
  it('gets none of the kept numbers while the note is away', async () => {
    const { files, comes, goes } = await open(); goes(PATH); await comes(COPY, eyes); expect(shapeOf(files.get(COPY))).toBe(moved(0)); handle!.resume({ tool: 'select', region: { id: 'r-1', notePath: PATH, title: 'Eyes', shape: shapeOf(eyes)! }, numbers: '10 20 300 400' }, false);
    await flush(); down('Enter'); await up('Enter'); expect([...files.keys()]).toEqual([COPY]); expect(shapeOf(files.get(COPY))).toBe(moved(0)); expect(status()).toContain('The numbers typed for it were 10 20 300 400.');
  });
});

describe('the focus and the held part after a sync', () => {
  it('stay on the image and on the corner while a key is held', async () => {
    const { files, comes } = await open(); down('c'); await up('c'); const grip = q('.region-editor__handle.is-held'); expect(grip).toBeTruthy();
    down('ArrowRight'); await comes('Regions/Nose.md', eyes.replace('r-1', 'r-9')); expect(document.activeElement).toBe(q('.region-editor__viewport'));
    down('ArrowRight', true); await up('ArrowRight'); expect(document.activeElement).toBe(q('.region-editor__viewport')); expect(q('.region-editor__handle.is-held')).toBeTruthy(); expect(chosen()).toBe('Eyes');
    const [, x, , width] = shapeOf(files.get(PATH))!.split(' ').map(Number), [, x0, , width0] = shapeOf(eyes)!.split(' ').map(Number);
    expect(x).toBeCloseTo(x0 + 0.002, 6); expect(width).toBeCloseTo(width0 - 0.002, 6);
  });
  it('stay in the list, and the next arrow goes on from the same region', async () => {
    const { comes } = await open({ 'Regions/Lips.md': eyes.replace('r-1', 'r-2') }); const title = () => q('.is-selected .region-editor__item-title'); title().focus();
    await comes('Regions/Arm.md', eyes.replace('r-1', 'r-9')); expect(document.activeElement).toBe(title()); down('ArrowDown'); await up('ArrowDown'); expect(chosen()).toBe('Lips');
  });
});

describe('one press is one act also in the new items of the menu', () => {
  it.each(['Set position and size…', 'Draw same shape again'])('%s waits for a key that is held from before', async (item) => {
    await open(); const more = q('.is-selected .region-editor__more'); more.focus(); down('Enter'); more.click();
    const again = () => new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true }), before = status();
    menus.at(-1)!.click(item, again()); expect(host.querySelector('.region-editor__namer')).toBeNull(); expect(status()).toBe(before);
    await up('Enter'); menus.at(-1)!.click(item, new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' })); await flush();
    if (item.startsWith('Set')) expect(host.querySelector('.region-editor__namer.is-numbers')).toBeTruthy(); else expect(status()).not.toBe(before);
  });
});

const menuItem = (title: string) => { q('.region-editor__item.is-selected').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); menus.at(-1)!.click(title); };
const press = async (key: string, more: KeyboardEventInit = {}) => { send('keydown', key, more); await up(key); };
const write = (text: string) => { const field = document.activeElement as HTMLInputElement; field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); };
const field = () => host.querySelector<HTMLInputElement>('.region-editor__namer input, .region-editor__rename')?.value;
const question = () => host.querySelector('.region-editor__question')?.textContent, answer = async (at: 0 | 1) => { host.querySelectorAll<HTMLElement>('.region-editor__answer')[at].click(); await flush(); };
const NEWER = eyes.replace('rect 0.1 0.2 0.3 0.4', 'rect 0.5 0.5 0.2 0.2'), PENCILS = 'Regions/Pencils.md';
const begun = { id: 'r-1', notePath: PATH, title: 'Eyes', shape: 'rect 0.1 0.2 0.3 0.4' };
/** The name of the region changes, as Obsidian or a sync does it. */
const renamed = async (fake: Awaited<ReturnType<typeof open>>, text = eyes) => { fake.goes(PATH); await fake.comes(PENCILS, text); };

describe('a region that changed since something was begun on it', () => {
  const MINE = 'rect 0.01 0.02 0.3 0.4';
  const ways: Array<[string, (fake: Awaited<ReturnType<typeof open>>) => Promise<void>]> = [
    ['a redraw, in the open editor', async ({ comes }) => { menuItem('Redraw shape'); await press('n'); write('10 20 300 400'); await press('Enter'); await comes(PATH, NEWER); }],
    ['a redraw that came back', async ({ comes }) => { await comes(PATH, NEWER); handle!.resume({ tool: 'rect', region: begun, shape: { type: 'rect', x: 0.01, y: 0.02, width: 0.3, height: 0.4 }, name: 'Eyes' }, false); await flush(); }],
    ['numbers, in the open editor', async ({ comes }) => { await press('n'); write('10 20 300 400'); await comes(PATH, NEWER); }],
    ['numbers that came back', async ({ comes }) => { await comes(PATH, NEWER); handle!.resume({ tool: 'select', region: begun, numbers: '10 20 300 400' }, false); await flush(); }],
  ];
  it.each(ways)('%s: Enter writes nothing, and the person chooses', async (_what, act) => {
    const fake = await open(); await act(fake); expect(question()).toContain('has another shape since you began'); expect(status()).toContain('since you began');
    await press('Enter'); await press('Enter'); expect(shapeOf(fake.files.get(PATH))).toBe('rect 0.5 0.5 0.2 0.2'); expect(question()).toContain('500');
    await answer(1); expect(shapeOf(fake.files.get(PATH))).toBe(MINE); expect(question()).toBeUndefined();
  });
  it.each(ways)('%s: the newer one can stay', async (_what, act) => {
    const fake = await open(); await act(fake); await answer(0); expect(shapeOf(fake.files.get(PATH))).toBe('rect 0.5 0.5 0.2 0.2'); expect(host.querySelector('.region-editor__namer, .region-editor__draft')).toBeNull(); expect(document.activeElement).toBe(q('.region-editor__viewport'));
  });
  it('asks again when it changes once more, and after the answer not', async () => {
    const fake = await open(); await ways[0][1](fake); await fake.comes(PATH, eyes.replace('0.1 0.2 0.3 0.4', '0.6 0.6 0.1 0.1')); expect(question()).toContain('600'); await answer(1); expect(shapeOf(fake.files.get(PATH))).toBe(MINE);
  });
  it('asks nothing when the change is the same as what was typed, or when only its words changed', async () => {
    const fake = await open(); await press('n'); write('500 500 200 200'); await fake.comes(PATH, `${eyes}More words.\n`); expect(question()).toBeUndefined(); await fake.comes(PATH, NEWER); expect(question()).toBeUndefined();
  });
  it('shows the newer numbers when nobody typed any', async () => { const fake = await open(); await press('n'); await fake.comes(PATH, NEWER); expect(field()).toBe('500 500 200 200'); expect(question()).toBeUndefined(); });

  it('offers the new name of a region that is drawn again, before and after its shape is finished, and in a draft', async () => {
    let fake = await open(); menuItem('Redraw shape'); await renamed(fake); await press('n'); write('10 20 300 400'); await press('Enter'); expect(field()).toBe('Pencils'); await press('Enter'); expect([...fake.files.keys()]).toEqual([PENCILS]); handle!.destroy();
    fake = await open(); menuItem('Redraw shape'); await press('n'); write('10 20 300 400'); await press('Enter'); expect(field()).toBe('Eyes'); await renamed(fake); expect(field()).toBe('Pencils'); expect(question()).toBeUndefined(); handle!.destroy();
    fake = await open(); await renamed(fake); handle!.resume({ tool: 'rect', region: begun, shape: { type: 'rect', x: 0.01, y: 0.02, width: 0.3, height: 0.4 }, name: 'Eyes' }, false); expect(field()).toBe('Pencils'); await flush(); await press('Enter'); expect(shapeOf(fake.files.get(PENCILS))).toBe(MINE); expect(fake.files.size).toBe(1);
  });
  it('asks when a name was typed for it and it got another one', async () => {
    const fake = await open(); menuItem('Redraw shape'); await press('n'); write('10 20 300 400'); await press('Enter'); write('Mine'); await renamed(fake); expect(question()).toContain('“Pencils”'); await press('Enter'); expect([...fake.files.keys()]).toEqual([PENCILS]); await answer(1); expect([...fake.files.keys()]).toEqual(['Regions/Mine.md']);
  });
  it('asks in the list too, also when the name came back', async () => {
    let fake = await open(); await press('F2'); write('Mine'); await renamed(fake); expect(question()).toContain('“Pencils”'); await press('Enter'); expect([...fake.files.keys()]).toEqual([PENCILS]); await answer(0); expect([...fake.files.keys()]).toEqual([PENCILS]); expect(host.querySelector('.region-editor__rename')).toBeNull(); handle!.destroy();
    fake = await open(); await renamed(fake); handle!.resume({ tool: 'select', rename: { ...begun, name: 'Mine' } }, false); await flush(); expect(question()).toContain('“Pencils”'); await press('Enter'); expect([...fake.files.keys()]).toEqual([PENCILS]); await answer(1); expect([...fake.files.keys()]).toEqual(['Regions/Mine.md']);
  });
  it('brings the question in the list into view, and a redraw that follows leaves the list there', async () => {
    const fake = await open(), bar = q('.region-editor__sidebar'), seen: Element[] = []; const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { seen.push(this); bar.scrollTop = 90; });
    await press('F2'); write('Mine'); seen.length = 0; bar.scrollTop = 40; bar.dispatchEvent(new Event('scroll')); await renamed(fake); expect(seen.at(-1)).toBe(host.querySelector('.region-editor__question')); handle!.setRegions([]); expect(bar.scrollTop).toBe(90); scroll.mockRestore();
  });
  it('writes no typed name over a newer one when the field is left', async () => { const fake = await open(); await press('F2'); write('Mine'); await renamed(fake); document.activeElement!.dispatchEvent(new FocusEvent('blur')); await flush(); expect([...fake.files.keys()]).toEqual([PENCILS]); expect(q('.region-editor__unsaved').textContent).toContain('Mine'); });
  it('takes the new name in an open field that nobody typed in', async () => { const fake = await open(); await press('F2'); await renamed(fake); expect(field()).toBe('Pencils'); await press('Enter'); expect([...fake.files.keys()]).toEqual([PENCILS]); });
});

describe('a name that came back', () => {
  const back = async () => { const fake = await open({ 'Regions/Lips.md': eyes.replace('r-1', 'r-2') }); handle!.resume({ tool: 'select', rename: { ...begun, name: 'Ha' } }, false); await flush(); expect(field()).toBe('Ha'); return fake; };
  it.each([['another part gets the focus', () => q('.region-editor__field, .region-editor__viewport').focus()], ['the field loses it to nothing', () => (document.activeElement as HTMLElement).blur()]])('is not saved when %s, and waits in its row', async (_what, act) => {
    const { files } = await back(); act(); await flush(); expect([...files.keys()].sort()).toEqual([PATH, 'Regions/Lips.md']); expect(q('.region-editor__unsaved').textContent).toContain('Ha'); expect(status()).toContain('is not saved');
    handle!.select('r-1'); await press('F2'); expect(field()).toBe('Ha'); await press('Enter'); expect(files.has('Regions/Ha.md')).toBe(true); expect(host.querySelector('.region-editor__unsaved')).toBeNull();
  });
  it('is not saved by an undo, and Esc drops it', async () => { const { files } = await back(); (document.activeElement as HTMLElement).blur(); await flush(); await press('z', { ctrlKey: true }); expect(files.has('Regions/Ha.md')).toBe(false); handle!.select('r-1'); await press('F2'); await press('Escape'); expect(host.querySelector('.region-editor__unsaved')).toBeNull(); await press('F2'); expect(field()).toBe('Eyes'); });
  it('waits beside another one, and both come back', async () => {
    const LIPS = 'Regions/Lips.md', kept: Draft[] = [], fake = await open({ [LIPS]: eyes.replace('r-1', 'r-2') }, (draft) => { if (draft) kept.push(draft); });
    const leave = async (id: string, path: string, to: string, text: string, name: string) => { handle!.select(id); await press('F2'); write(name); fake.goes(path); await fake.comes(to, text); document.activeElement!.dispatchEvent(new FocusEvent('blur')); await flush(); };
    await leave('r-1', PATH, PENCILS, eyes, 'Mine'); await leave('r-2', LIPS, 'Regions/Mouth.md', eyes.replace('r-1', 'r-2'), 'Other');
    const marks = () => [...host.querySelectorAll('.region-editor__unsaved')].map((one) => one.textContent).sort(); expect(marks()).toEqual(['“Mine” not saved', '“Other” not saved']); expect(kept.at(-1)).toMatchObject({ rename: { name: 'Other' }, names: [{ name: 'Mine' }] });
    const last = structuredClone(kept.at(-1)!); handle!.destroy(); await open({ [PENCILS]: eyes, 'Regions/Mouth.md': eyes.replace('r-1', 'r-2'), [PATH]: eyes.replace('r-1', 'r-7') }, (draft) => { if (draft) kept.push(draft); }); handle!.resume(last, false); await flush();
    expect(field()).toBe('Other'); expect(marks()).toEqual(['“Mine” not saved']); await answer(1); expect(host.textContent).toContain('Other'); expect(marks()).toEqual(['“Mine” not saved']); expect(kept.at(-1)).toMatchObject({ rename: { name: 'Mine' } });
    handle!.select('r-1'); await press('F2'); expect(field()).toBe('Mine'); await answer(1); expect(host.textContent).toContain('Mine'); expect(marks()).toEqual([]);
  });
  it('stays in its field when only the window loses the keyboard', async () => { await back(); document.activeElement!.dispatchEvent(new FocusEvent('blur')); await flush(); expect(field()).toBe('Ha'); });
});

describe('a tool that a person chose', () => {
  it.each(['a sync of another region', 'a rename'])('stays after %s', async (what) => {
    const fake = await open(); menuItem('Redraw shape'); if (what === 'a rename') await renamed(fake); else await fake.comes('Regions/Lips.md', eyes.replace('r-1', 'r-2')); expect(q('.region-editor__tool.is-active').dataset.tool).toBe('rect');
  });
});

describe('single presses and the undo', () => {
  const undo = () => press('z', { ctrlKey: true });
  afterEach(() => { vi.restoreAllMocks(); });
  it('are one step when they come quickly, and a new one after a second', async () => {
    let now = 5000; vi.spyOn(performance, 'now').mockImplementation(() => now); const { files } = await open();
    for (let i = 0; i < 40; i++) { now += 990; await press('ArrowRight'); } expect(shapeOf(files.get(PATH))).toBe(moved(40)); now += 1100; await press('ArrowRight');
    await undo(); expect(shapeOf(files.get(PATH))).toBe(moved(40)); await undo(); expect(files.get(PATH)).toBe(eyes); await press('z', { ctrlKey: true, shiftKey: true }); expect(shapeOf(files.get(PATH))).toBe(moved(40));
  });
  it('are two when something else was between them', async () => { const { files } = await open(); await press('ArrowRight'); await press('c'); await press('C', { shiftKey: true }); await press('ArrowRight'); await undo(); expect(shapeOf(files.get(PATH))).toBe(moved(1)); });
  it('are two when the numbers were between them', async () => { const { files } = await open(); await press('ArrowRight'); await press('n'); write('10 20 300 400'); await press('Enter'); await press('ArrowRight'); await undo(); expect(shapeOf(files.get(PATH))).toBe('rect 0.01 0.02 0.3 0.4'); await undo(); expect(shapeOf(files.get(PATH))).toBe(moved(1)); });
  it('leave nothing to take back when they end where they began', async () => { const { files } = await open(); await press('ArrowRight'); await press('ArrowLeft'); await undo(); expect(status()).toBe('Nothing to undo.'); expect(files.get(PATH)).toBe(eyes); });
  it('never push out a region that was deleted, however many they are', async () => {
    let now = 5000; vi.spyOn(performance, 'now').mockImplementation(() => now); const lips = eyes.replace('r-1', 'r-2'), { files } = await open({ 'Regions/Lips.md': lips });
    handle!.select('r-2'); await press('Delete'); expect(files.has('Regions/Lips.md')).toBe(false); handle!.select('r-1');
    for (let i = 0; i < 105; i++) { now += 2000; await press(i % 2 ? 'ArrowLeft' : 'ArrowRight'); } for (let i = 0; i < 101; i++) await undo(); expect(files.get('Regions/Lips.md')).toBe(lips);
  });
});

it('holds the whole region when the numbers leave fewer points than the one that was held', async () => {
  const { files } = await open({ [PATH]: eyes.replace('rect 0.1 0.2 0.3 0.4', 'polygon 0.1,0.1 0.5,0.1 0.5,0.5 0.1,0.5') }); await press('C', { shiftKey: true }); expect(status()).toContain('point 4'); await press('n'); write('100,100 500,100 500,500'); await press('Enter');
  expect(host.querySelectorAll('.region-editor__handle')).toHaveLength(3); expect(host.querySelector('.is-held')).toBeNull(); await press('ArrowRight'); expect(shapeOf(files.get(PATH))).toBe('polygon 0.101,0.1 0.501,0.1 0.501,0.5');
});
it('tells the tab when a save is under way that it closed over', async () => {
  let done!: () => void; handle = mountRegionEditor(host, { source: { path: IMAGE, width: 1000, height: 1000 }, imageUrl: '', regions: [], onOpenNote: vi.fn(), onCreate: () => new Promise((_, no) => { done = () => no(new Error('no')); }) });
  handle.focus(); await press('n'); write('10 20 300 400'); await press('Enter'); write('One'); send('keydown', 'Enter'); let isOver = false; const save = handle.destroy(); void save!.then(() => { isOver = true; }); await flush(); expect(isOver).toBe(false); done(); await flush(); expect(isOver).toBe(true);
});
it('moves no row while a press leaves the field of a name, and takes the news when the pointer is up', async () => {
  const fake = await open({ 'Regions/Lips.md': eyes.replace('r-1', 'r-2') }); await press('F2'); write('Mine'); await renamed(fake); const lips = Array.from(host.querySelectorAll('.region-editor__item-title')).find((one) => one.textContent === 'Lips')!;
  lips.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); (document.activeElement as HTMLElement).blur(); await flush(); expect(lips.isConnected).toBe(true); expect(host.querySelector('.region-editor__question.is-over')).toBeTruthy();
  lips.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })); (lips as HTMLElement).click(); await new Promise((done) => setTimeout(done, 80)); expect(chosen()).toBe('Lips'); expect(host.querySelector('.region-editor__question')).toBeNull(); expect(host.textContent).toContain('Pencils'); expect([...fake.files.keys()].sort()).toEqual(['Regions/Lips.md', PENCILS]);
});
it('keeps the answer when its button had the focus', async () => { const fake = await open(); await press('F2'); write('Mine'); await renamed(fake); host.querySelectorAll<HTMLElement>('.region-editor__answer')[1].focus(); await answer(1); expect([...fake.files.keys()]).toEqual(['Regions/Mine.md']); });

describe('keys that wait for a slow save', () => {
  /** The first step is being saved while `act` presses the others. */
  const whileSaving = async (act: () => Promise<void> | void) => { let done!: () => void; gate = new Promise((go) => { done = go; }); down('ArrowRight'); await up('ArrowRight'); await act(); gate = undefined; done(); await flush(); await flush(); };
  const grown = (by: number, width: number) => { const [, x, y, w, h] = shapeOf(eyes)!.split(' ').map(Number); return `rect ${Number((x + by).toFixed(4))} ${y} ${Number((w + width).toFixed(4))} ${h}`; };
  it('an arrow that was released before its turn is saved, and so are the next ones', async () => {
    const { files } = await open(); await whileSaving(async () => { await press('c'); await press('ArrowRight'); });
    expect(shapeOf(files.get(PATH))).toBe(grown(0.002, -0.001)); expect(status()).toMatch(/^Saved/);
    await press('ArrowRight'); expect(shapeOf(files.get(PATH))).toBe(grown(0.003, -0.002));
  });
  it('they come in the order that they were pressed, with one save for arrows that follow each other', async () => {
    const { files } = await open(); await whileSaving(async () => { for (const key of ['c', 'ArrowRight', 'ArrowRight', 'c', 'ArrowRight', 'c', 'c', 'c', 'ArrowRight']) await press(key); }); for (let i = 0; i < 6; i++) await flush();
    // The first corner twice, the second corner once, and then all of it once.
    expect(shapeOf(files.get(PATH))).toBe(grown(0.004, -0.001));
    for (const [by, width] of [[0.003, -0.001], [0.003, -0.002], [0.001, 0], [0, 0]]) { await press('z', { ctrlKey: true }); expect(shapeOf(files.get(PATH))).toBe(grown(by, width)); }
  });
  it('an arrow that is still held at its turn goes on, and is saved once, when it comes up', async () => {
    const { files } = await open(); await whileSaving(async () => { await press('c'); down('ArrowRight'); });
    expect(shapeOf(files.get(PATH))).toBe(moved(1)); down('ArrowRight', true); down('ArrowRight', true); await flush(); expect(shapeOf(files.get(PATH))).toBe(moved(1));
    await up('ArrowRight'); expect(shapeOf(files.get(PATH))).toBe(grown(0.004, -0.003)); await press('z', { ctrlKey: true }); expect(shapeOf(files.get(PATH))).toBe(moved(1));
  });
  it('another key while such an arrow is held keeps its turn', async () => {
    const { files } = await open(); await whileSaving(async () => { await press('c'); down('ArrowRight'); await press('C', { shiftKey: true }); await press('ArrowDown'); }); await up('ArrowRight'); await flush();
    const [, x, y, w, h] = shapeOf(files.get(PATH))!.split(' ').map(Number); expect([x, y, w, h].map((n) => Number(n.toFixed(4)))).toEqual([0.102, 0.201, 0.299, 0.4]);
  });
  it('an arrow whose window lost the keyboard counts as released', async () => {
    const { files } = await open(); await whileSaving(async () => { await press('c'); down('ArrowRight'); window.dispatchEvent(new Event('blur')); }); expect(shapeOf(files.get(PATH))).toBe(grown(0.002, -0.001));
  });
  it('steps that wait when the tab closes are not lost without a word', async () => {
    const said: string[] = []; let done!: () => void; await open({}, undefined, (message) => said.push(message)); gate = new Promise((go) => { done = go; }); down('ArrowRight'); await up('ArrowRight'); await press('c'); await press('ArrowRight'); handle!.destroy(); done(); await flush();
    expect(said).toEqual([expect.stringContaining('before the last steps')]);
  });
  it('the arrows that bring a copy to its place are kept and said', async () => {
    await open(); await whileSaving(async () => { await press('s'); await press('ArrowRight'); });
    expect(host.querySelector('.region-editor__draft')!.getAttribute('x')).toBe('0.102'); expect(status()).toContain('Press Space to put it here.'); await press('ArrowRight'); await press(' '); write('Two'); await press('Enter'); expect(host.textContent).toContain('Two');
  });
});

describe('an editor that is moved to another window', () => {
  let away: Window; const moves: Array<() => void> = [];
  /** As Obsidian does it: the nodes are another document's at once, and the word of it comes a moment later. */
  const put = (to: Document) => { for (const node of [host, ...host.querySelectorAll('*')]) Object.defineProperty(node, 'ownerDocument', { value: to, configurable: true }); to.body.append(host); };
  const move = (to: Document, isTold = true) => { put(to); if (isTold) for (const say of moves) say(); };
  const point = (type: string, on: EventTarget, more: MouseEventInit = {}) => { const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...more }); Object.defineProperty(event, 'pointerId', { value: 1 }); on.dispatchEvent(event); };
  beforeEach(() => {
    moves.length = 0; away = new HappyWindow() as unknown as Window;
    (HTMLElement.prototype as unknown as { onWindowMigrated: (say: () => void) => () => void }).onWindowMigrated = (say) => { moves.push(say); return () => { moves.splice(moves.indexOf(say), 1); }; };
  });
  afterEach(() => { put(document); delete (HTMLElement.prototype as unknown as { onWindowMigrated?: unknown }).onWindowMigrated; });
  const row = () => q('.region-editor__item-title');
  /** A name is typed and discarded while a sync brings another shape for the same region. */
  const syncDuringName = async (fake: Awaited<ReturnType<typeof open>>, text: string) => { row().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await fake.comes(PATH, text); handle!.pressKey(new KeyboardEvent('keydown', { key: 'Escape' })); await new Promise((done) => setTimeout(done, 80)); };
  it.each([['there', true, 1], ['there, before Obsidian has said so', false, 1], ['there and back', true, 2]])('takes news after a press %s', async (_what, isTold, times) => {
    const fake = await open(); move(away.document, isTold); if (times === 2) move(document, isTold);
    point('pointerdown', row()); point('pointerup', row()); await syncDuringName(fake, NEWER); expect(q('.region-editor__region').getAttribute('x')).toBe('0.5');
  });
  it('takes news when the pointer was down during the move', async () => {
    const fake = await open(); point('pointerdown', row()); move(away.document); await syncDuringName(fake, NEWER); expect(q('.region-editor__region').getAttribute('x')).toBe('0.5');
  });
  it('ends a drag during the move: the region stays where it was, and the next pointer moves nothing', async () => {
    const { files } = await open(); q('.region-editor__overlay').getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect; point('pointerdown', q('.region-editor__region'), { clientX: 10, clientY: 10 }); move(away.document); point('pointermove', q('.region-editor__stage'), { clientX: 60, clientY: 60 }); point('pointerup', q('.region-editor__stage')); await flush(); expect(files.get(PATH)).toBe(eyes);
  });
  it('saves the steps of a key that was held during the move', async () => {
    const { files } = await open(); down('ArrowRight'); down('ArrowRight', true); move(away.document); await flush(); expect(shapeOf(files.get(PATH))).toBe(moved(2));
  });
  it('saves a key that is pressed there, when it comes up there', async () => {
    const { files } = await open(); move(away.document); const at = q('.region-editor__viewport'), key = (type: string) => at.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }));
    key('keydown'); expect(files.get(PATH)).toBe(eyes); key('keyup'); await flush(); expect(shapeOf(files.get(PATH))).toBe(moved(1));
  });
});
