// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Geometry, Region, RegionEditorHandle, RegionEditorOptions } from '../src/types';

const menus: Array<{ titles: string[]; click(title: string): void }> = [];
vi.mock('obsidian', () => ({
  setIcon: (el: HTMLElement, icon: string) => { el.dataset.icon = icon; },
  setTooltip: (el: HTMLElement, text: string) => { el.title = text; },
  Menu: class {
    private items: Array<{ title: string; action?: () => void }> = [];
    constructor() { const self = this; menus.push({ get titles() { return self.items.map((i) => i.title); }, click: (t) => self.items.find((i) => i.title === t)?.action?.() }); }
    addItem(build: (item: object) => void) {
      const entry: { title: string; action?: () => void } = { title: '' }; this.items.push(entry);
      const item = { setTitle: (t: string) => { entry.title = t; return item; }, setIcon: () => item, setWarning: () => item, onClick: (a: () => void) => { entry.action = a; return item; } };
      build(item); return this;
    }
    addSeparator() { return this; }
    showAtMouseEvent() { return this; }
  },
}));

const { mountRegionEditor } = await import('../src/region-editor');

const source = { path: 'portrait.jpg', width: 1000, height: 1000 };
const region = (id: string, title: string, geometry: Geometry = { type: 'rect', x: 0.2, y: 0.2, width: 0.2, height: 0.2 }): Region => ({ id, title, notePath: `Regions/${title}.md`, source, geometry });

let host: HTMLElement;
let handle: RegionEditorHandle | undefined;
let options: RegionEditorOptions;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(regions: Region[] = [], extra: Partial<RegionEditorOptions> = {}) {
  let next = 0;
  options = {
    source, imageUrl: '', regions,
    onCreate: vi.fn(async (geometry: Geometry, title: string) => region(`new-${++next}`, title, geometry)),
    onOpenNote: vi.fn(),
    onUpdate: vi.fn(async (r: Region, geometry: Geometry, title: string) => ({ ...r, geometry, title })),
    onDelete: vi.fn(async () => true),
    onDuplicate: vi.fn(async (r: Region) => region('copy', `${r.title} 1`, r.geometry)),
    onInsertElsewhere: vi.fn(),
    renderDetails: vi.fn((r: Region, el: HTMLElement) => { el.textContent = `details of ${r.title}`; }),
    ...extra,
  };
  handle = mountRegionEditor(host, options);
  const svg = host.querySelector('svg')!;
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} });
  return svg;
}
const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T & Element>(selector)!;
const tool = (name: string) => q<HTMLButtonElement>(`[data-tool="${name}"]`);
const pointer = (target: EventTarget, type: string, x: number, y: number) => target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
const key = (target: EventTarget, k: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const namer = () => host.querySelector<HTMLInputElement>('.region-editor__namer input');
const items = () => Array.from(host.querySelectorAll<HTMLElement>('.region-editor__item'));

beforeEach(() => {
  (globalThis as unknown as { createEl: (tag: string) => HTMLElement }).createEl = (tag) => document.createElement(tag);
  host = document.createElement('div'); document.body.append(host); menus.length = 0;
});
afterEach(() => { handle?.destroy(); host.remove(); });

describe('the first thing a new owner sees', () => {
  it('starts with the rectangle tool when the image has no regions, and says what to do', () => {
    mount();
    expect(tool('rect').getAttribute('aria-pressed')).toBe('true');
    expect(tool('select').getAttribute('aria-pressed')).toBe('false');
    expect(q('.region-editor__status').textContent).toMatch(/drag/i);
    expect(q('.region-editor__empty').textContent).toMatch(/no regions/i);
  });

  it('starts with the select tool when the image already has regions', () => {
    mount([region('a', 'Eyes')]);
    expect(tool('select').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows one pressed tool at a time and switches with V, R and P', () => {
    mount([region('a', 'Eyes')]);
    key(q('.region-editor'), 'r'); expect(tool('rect').getAttribute('aria-pressed')).toBe('true');
    key(q('.region-editor'), 'p'); expect(tool('polygon').getAttribute('aria-pressed')).toBe('true');
    expect(tool('rect').getAttribute('aria-pressed')).toBe('false');
    key(q('.region-editor'), 'v'); expect(tool('select').getAttribute('aria-pressed')).toBe('true');
  });

  it('does not treat typing in a text field as a shortcut', () => {
    const svg = mount();
    pointer(svg, 'pointerdown', 10, 10); pointer(svg, 'pointermove', 40, 40); pointer(svg, 'pointerup', 40, 40);
    key(namer()!, 'p');
    expect(tool('rect').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('draw, then name at the shape', () => {
  it('asks for a name beside the drawn rectangle and saves it on Enter', async () => {
    const svg = mount();
    pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    const input = namer()!;
    expect(input).toBeTruthy();
    expect(document.activeElement).toBe(input);
    input.value = 'Eyes'; key(input, 'Enter'); await flush();
    expect(options.onCreate).toHaveBeenCalledWith({ type: 'rect', x: 0.1, y: 0.2, width: 0.2, height: 0.3 }, 'Eyes');
    expect(namer()).toBeNull();
    expect(items().map((i) => i.dataset.regionId)).toEqual(['new-1']);
    expect(items()[0].classList.contains('is-selected')).toBe(true);
  });

  it('refuses an empty name and says so beside the shape', async () => {
    const svg = mount();
    pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    key(namer()!, 'Enter'); await flush();
    expect(options.onCreate).not.toHaveBeenCalled();
    expect(q('.region-editor__namer').textContent).toMatch(/name/i);
  });

  it('discards the drawing on Escape', async () => {
    const svg = mount();
    pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    key(namer()!, 'Escape'); await flush();
    expect(namer()).toBeNull();
    expect(host.querySelector('.region-editor__draft')).toBeNull();
    expect(options.onCreate).not.toHaveBeenCalled();
  });

  it('lets the modal ask whether Escape has something to discard before it closes', () => {
    const svg = mount();
    expect(handle!.cancel()).toBe(false);
    pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    expect(handle!.cancel()).toBe(true);
    expect(namer()).toBeNull();
    expect(handle!.cancel()).toBe(false);
  });

  it('ignores a click that is too small to be a region', () => {
    const svg = mount();
    pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointerup', 10, 20);
    expect(namer()).toBeNull();
  });
});

describe('finishing a polygon', () => {
  const three = (svg: SVGSVGElement) => { key(q('.region-editor'), 'p'); pointer(svg, 'pointerdown', 10, 10); pointer(svg, 'pointerdown', 50, 10); pointer(svg, 'pointerdown', 30, 40); };

  it('finishes on Enter', () => { const svg = mount(); three(svg); key(q('.region-editor'), 'Enter'); expect(namer()).toBeTruthy(); });
  it('finishes on a click at the first point', () => { const svg = mount(); three(svg); pointer(svg, 'pointerdown', 11, 11); expect(namer()).toBeTruthy(); });
  it('finishes on a double-click', () => { const svg = mount(); three(svg); pointer(svg, 'pointerdown', 30, 40); expect(namer()).toBeTruthy(); });

  it('saves the points that were placed, not the finishing click', async () => {
    const svg = mount(); three(svg); pointer(svg, 'pointerdown', 30, 40);
    namer()!.value = 'Lips'; key(namer()!, 'Enter'); await flush();
    expect(options.onCreate).toHaveBeenCalledWith({ type: 'polygon', points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.4 }] }, 'Lips');
  });
});

describe('the region list', () => {
  it('shows the selected region’s details inside its row', () => {
    mount([region('a', 'Eyes'), region('b', 'Lips')]);
    items()[1].querySelector<HTMLElement>('.region-editor__item-title')!.click();
    expect(options.renderDetails).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }), expect.any(HTMLElement));
    expect(items()[1].textContent).toContain('details of Lips');
    expect(items()[0].textContent).not.toContain('details of');
  });

  it('renames in place with F2 and keeps the shape', async () => {
    const eyes = region('a', 'Eyes'); mount([eyes], { selectedId: 'a' });
    key(items()[0].querySelector('.region-editor__item-title')!, 'F2');
    const input = items()[0].querySelector<HTMLInputElement>('input')!;
    input.value = 'Left eye'; key(input, 'Enter'); await flush();
    expect(options.onUpdate).toHaveBeenCalledWith(eyes, eyes.geometry, 'Left eye');
    expect(items()[0].textContent).toContain('Left eye');
  });

  it('offers the region’s actions on right-click, with delete last', () => {
    mount([region('a', 'Eyes')], { onOpenArticle: vi.fn() });
    items()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(menus.at(-1)!.titles).toEqual(['Rename', 'Duplicate', 'Open region note', 'Insert in note…', 'Redraw shape', 'Open source note', 'Delete region']);
  });

  it('offers the same menu on the shape in the image', () => {
    mount([region('a', 'Eyes')]);
    q('.region-editor__region').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(menus.at(-1)!.titles).toContain('Delete region');
  });

  it('redraws the selected row’s details when the plugin says its notes changed', () => {
    let notes = 0;
    mount([region('a', 'Eyes')], { selectedId: 'a', renderDetails: (r, el) => { el.textContent = `${notes} notes`; } });
    notes = 1; handle!.refresh();
    expect(items()[0].textContent).toContain('1 notes');
  });

  it('opens the region note from the button in the row', () => {
    mount([region('a', 'Eyes')], { selectedId: 'a' });
    q<HTMLButtonElement>('.region-editor__open-note').click();
    expect(options.onOpenNote).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });
});

describe('putting a region into writing', () => {
  it('offers to insert into the note the owner was writing in, by its name', () => {
    mount([region('a', 'Eyes')], { selectedId: 'a', insertTarget: () => 'Essay', onInsert: vi.fn() });
    const insert = q<HTMLButtonElement>('.region-editor__insert');
    expect(insert.textContent).toBe('Insert in Essay');
    insert.click();
    expect(options.onInsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it('always offers to insert into a note chosen from a list', () => {
    mount([region('a', 'Eyes')], { selectedId: 'a', insertTarget: () => undefined, onInsert: vi.fn(), onInsertElsewhere: vi.fn() });
    const other = q<HTMLButtonElement>('.region-editor__insert-elsewhere');
    expect(other.textContent).toBe('Insert in…');
    other.click();
    expect(options.onInsertElsewhere).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it('has no insert button when no note is open', () => {
    mount([region('a', 'Eyes')], { selectedId: 'a', insertTarget: () => undefined, onInsert: vi.fn() });
    expect(host.querySelector('.region-editor__insert')).toBeNull();
  });

  it('lets a region be dragged from the list as its embed', () => {
    mount([region('a', 'Eyes')], { dragText: (r) => `![[${r.title}]]` });
    const title = items()[0].querySelector<HTMLElement>('.region-editor__item-title')!;
    expect(title.draggable).toBe(true);
    const event = new DragEvent('dragstart', { bubbles: true });
    const data = new DataTransfer(); Object.defineProperty(event, 'dataTransfer', { value: data });
    title.dispatchEvent(event);
    expect(data.getData('text/plain')).toBe('![[Eyes]]');
  });
});

describe('duplicating', () => {
  it('hands the region to the plugin and selects the copy', async () => {
    mount([region('a', 'Eyes')], { onDuplicate: vi.fn(async (r: Region) => region('b', `${r.title} 1`, r.geometry)) });
    items()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    menus.at(-1)!.click('Duplicate'); await flush();
    expect(items().map((i) => i.textContent?.slice(0, 6))).toEqual(['Eyes', 'Eyes 1']);
    expect(items()[1].classList.contains('is-selected')).toBe(true);
  });
});

describe('changes made outside the editor', () => {
  it('takes a new list of regions and keeps the selection', () => {
    mount([region('a', 'Eyes'), region('b', 'Lips')], { selectedId: 'b' });
    handle!.setRegions([region('b', 'Upper lip'), region('c', 'Nose')]);
    expect(items().map((i) => i.querySelector('.region-editor__item-title')!.textContent)).toEqual(['Upper lip', 'Nose']);
    expect(items()[0].classList.contains('is-selected')).toBe(true);
    expect(host.querySelectorAll('.region-editor__region')).toHaveLength(2);
  });

  it('leaves the list alone when the regions have not changed, so an echo of its own save costs nothing', () => {
    mount([region('a', 'Eyes')]);
    const before = items()[0];
    handle!.setRegions([region('a', 'Eyes')]);
    expect(items()[0]).toBe(before);
  });

  it('waits until a drag ends before it redraws', async () => {
    const eyes = region('a', 'Eyes'); const svg = mount([eyes], { selectedId: 'a' });
    pointer(q('.region-editor__region'), 'pointerdown', 25, 25); pointer(svg, 'pointermove', 35, 30);
    handle!.setRegions([region('a', 'Renamed')]);
    expect(items()[0].textContent).toContain('Eyes');
    pointer(svg, 'pointerup', 35, 30); await flush();
    expect(items()[0].textContent).toContain('Renamed');
  });
});

describe('deleting', () => {
  it('asks the plugin with the Delete key and removes the region when it agrees', async () => {
    mount([region('a', 'Eyes')], { selectedId: 'a' });
    key(q('.region-editor'), 'Delete'); await flush();
    expect(options.onDelete).toHaveBeenCalled();
    expect(items()).toHaveLength(0);
    expect(host.querySelector('.region-editor__region')).toBeNull();
  });

  it('keeps the region when the owner cancels', async () => {
    mount([region('a', 'Eyes')], { selectedId: 'a', onDelete: vi.fn(async () => false) });
    key(q('.region-editor'), 'Delete'); await flush();
    expect(items()).toHaveLength(1);
  });
});

describe('editing a saved shape', () => {
  it('shows a handle at each corner of the selected rectangle and saves a drag on release', async () => {
    const eyes = region('a', 'Eyes'); mount([eyes], { selectedId: 'a' });
    const handles = host.querySelectorAll<HTMLElement>('.region-editor__handle');
    expect(handles).toHaveLength(4);
    pointer(handles[2], 'pointerdown', 40, 40); pointer(handles[2], 'pointermove', 60, 70); pointer(handles[2], 'pointerup', 60, 70); await flush();
    expect(options.onUpdate).toHaveBeenCalledWith(eyes, { type: 'rect', x: 0.2, y: 0.2, width: 0.4, height: 0.5 }, 'Eyes');
  });

  it('moves the selected shape by dragging it', async () => {
    const eyes = region('a', 'Eyes'); const svg = mount([eyes], { selectedId: 'a' });
    const shape = q('.region-editor__region');
    pointer(shape, 'pointerdown', 25, 25); pointer(svg, 'pointermove', 35, 30); pointer(svg, 'pointerup', 35, 30); await flush();
    expect(options.onUpdate).toHaveBeenCalledWith(eyes, { type: 'rect', x: 0.3, y: 0.25, width: 0.2, height: 0.2 }, 'Eyes');
  });

  it('does not save a click on a shape as a move', async () => {
    const svg = mount([region('a', 'Eyes')], { selectedId: 'a' });
    const shape = q('.region-editor__region');
    pointer(shape, 'pointerdown', 25, 25); pointer(svg, 'pointerup', 25, 25); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled();
  });
});

describe('zoom', () => {
  it('shows the zoom level between the zoom buttons', () => {
    mount();
    expect(q('.region-editor__zoom-level').textContent).toBe('100%');
    q<HTMLButtonElement>('[data-action="zoom-in"]').click();
    expect(q('.region-editor__zoom-level').textContent).toBe('150%');
  });
});
