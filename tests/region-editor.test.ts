// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Geometry, Region, RegionEditorHandle, RegionEditorOptions } from '../src/types';

const menus: Array<{ titles: string[]; click(title: string): void }> = [];
vi.mock('obsidian', () => ({
  Platform: { isMacOS: false },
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
    onDelete: vi.fn(async (r: Region) => `Deleted “${r.title}”.`),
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
  Object.assign(globalThis, { createEl: (tag: string) => document.createElement(tag), createDiv: () => document.createElement('div') });
  window.activeDocument = document;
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

  it('does not say “No regions yet” above a region that cannot be shown', () => {
    mount([], { renderNotice: (el) => { el.append('1 region of this image cannot be shown.'); el.append(document.createElement('button')); } });
    expect(q('.region-editor__notice').hidden).toBe(false); expect(q('.region-editor__empty').hidden).toBe(true);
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

it('goes on with a drag when a split takes the pointer from the image, and ends it when the pointer is up', () => {
  const svg = mount(), again = vi.fn(); svg.setPointerCapture = again; pointer(svg, 'pointerdown', 10, 10); pointer(svg, 'pointermove', 40, 40); again.mockClear();
  pointer(svg, 'lostpointercapture', 40, 40); expect(again).toHaveBeenCalledOnce(); pointer(svg, 'pointerup', 50, 50); expect(namer()).toBeTruthy(); pointer(svg, 'lostpointercapture', 50, 50); expect(again).toHaveBeenCalledOnce();
  key(q('.region-editor'), 'Escape'); pointer(svg, 'pointerdown', 10, 10); pointer(svg, 'pointermove', 40, 40); again.mockImplementation(() => { throw new Error('NotFoundError'); });
  pointer(svg, 'lostpointercapture', 40, 40); expect(q('.region-editor__draft')).toBeNull();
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
    expect(menus.at(-1)!.titles).toEqual(['Rename', 'Duplicate', 'Zoom to region', 'Open region note', 'Insert in note…', 'Set position and size…', 'Redraw shape', 'Draw same shape again', 'Open source note', 'Delete region']);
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
    mount([region('a', 'Eyes')], { selectedId: 'a', onDelete: vi.fn(async () => undefined) });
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

  it('says when a shape is begun, before the file can be written again, and warns while one is in progress', async () => {
    const onBegin = vi.fn(), notify = vi.fn(), svg = mount([region('a', 'Eyes')], { selectedId: 'a', onBegin, notify }), status = () => q('.region-editor__status').textContent;
    handle!.setImage('again.jpg', 'portrait.jpg', { width: 500, height: 500 }); expect(status()).toBe('The image file was written again.'); expect(onBegin).not.toHaveBeenCalled();
    key(q('.region-editor'), 'r'); pointer(svg, 'pointerdown', 50, 50); expect(onBegin).toHaveBeenCalledTimes(1); pointer(svg, 'pointermove', 70, 70); pointer(svg, 'pointerup', 70, 70);
    handle!.setImage('third.jpg', 'portrait.jpg', { width: 500, height: 500 }); expect(status()).toBe('The image file was written again. Look at your shape before you save it.'); expect(onBegin).toHaveBeenCalledTimes(1);
    key(namer()!, 'Escape'); key(q('.region-editor'), 'p'); for (const [x, y] of [[10, 10], [30, 10], [30, 30]]) pointer(svg, 'pointerdown', x, y); expect(onBegin).toHaveBeenCalledTimes(2);
    key(q('.region-editor'), 'v'); pointer(q('.region-editor__region'), 'pointerdown', 25, 25); expect(onBegin).toHaveBeenCalledTimes(3);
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

describe('a finger on the image', () => {
  const finger = (target: EventTarget, type: string, x: number, y: number, id = 1, pointerType = 'touch') =>
    target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, pointerId: id, pointerType }));
  const stroke = (target: EventTarget, ...points: Array<[number, number]>) => {
    finger(target, 'pointerdown', ...points[0]);
    for (const point of points.slice(1)) finger(target, 'pointermove', ...point);
    finger(target, 'pointerup', ...points.at(-1)!);
  };
  const tap = (target: EventTarget, x: number, y: number) => stroke(target, [x, y]);
  const draft = () => host.querySelector('.region-editor__draft');
  const zoomLevel = () => q('.region-editor__zoom-level').textContent;
  const button = (text: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === text || b.getAttribute('aria-label') === text)!;
  /** An image 400 px square on screen, so 4 px is one hundredth. */
  const mountTouch = (regions: Region[] = [], extra: Partial<RegionEditorOptions> = {}) => {
    const svg = mount(regions, extra);
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400, x: 0, y: 0, toJSON() {} });
    return svg;
  };

  it('saves a moved region also when the lift is told to another part of the page', async () => {
    const svg = mountTouch([region('r-1', 'Eyes')]); tap(svg, 100, 100); await flush(); const shape = host.querySelector('.region-editor__region')!;
    finger(shape, 'pointerdown', 100, 100); finger(shape, 'pointermove', 140, 100); finger(shape, 'pointermove', 180, 100); finger(document.body, 'pointerup', 180, 100); await flush();
    expect(options.onUpdate).toHaveBeenCalledOnce();
  });

  it('marks the image, and only the image, as a place where Obsidian must not start a sidebar swipe', () => {
    mountTouch();
    expect(q('.region-editor__stage').dataset.ignoreSwipe).toBe('true');
    expect(q('.region-editor__viewport').dataset.ignoreSwipe).toBeUndefined();
    expect(q('.region-editor').dataset.ignoreSwipe).toBeUndefined();
  });

  it('draws a rectangle, and names it with buttons, because a phone has no Esc key', async () => {
    const svg = mountTouch();
    stroke(svg, [200, 200], [120, 80]);
    expect(namer()).toBeTruthy();
    namer()!.value = 'Eyes'; button('Save').click(); await flush();
    expect(options.onCreate).toHaveBeenCalledWith({ type: 'rect', x: 0.3, y: 0.2, width: 0.2, height: 0.3 }, 'Eyes');
    stroke(svg, [10, 10], [10, 10]);
    tool('rect').click(); stroke(svg, [200, 200], [120, 80]); button('Discard').click();
    expect(namer()).toBeNull(); expect(draft()).toBeNull();
    expect(options.onCreate).toHaveBeenCalledTimes(1);
  });

  it('does not take the tremble of a tap for a rectangle', () => {
    const svg = mountTouch();
    stroke(svg, [200, 200], [204, 203]);
    expect(namer()).toBeNull(); expect(draft()).toBeNull();
  });

  it('zooms with a second finger and leaves no shape from the first', () => {
    const svg = mountTouch();
    finger(svg, 'pointerdown', 150, 200, 1); finger(svg, 'pointermove', 180, 220, 1);
    expect(draft()).toBeTruthy();
    finger(svg, 'pointerdown', 280, 220, 2);
    expect(draft()).toBeNull();
    finger(svg, 'pointermove', 380, 220, 2);
    expect(zoomLevel()).toBe('200%');
    finger(svg, 'pointerup', 380, 220, 2);
    finger(svg, 'pointermove', 100, 100, 1); finger(svg, 'pointerup', 100, 100, 1);
    expect(draft()).toBeNull(); expect(namer()).toBeNull(); expect(zoomLevel()).toBe('200%');
  });

  it('keeps zoom between 100% and 400%', () => {
    const svg = mountTouch();
    finger(svg, 'pointerdown', 190, 200, 1); finger(svg, 'pointerdown', 210, 200, 2);
    finger(svg, 'pointermove', 400, 200, 2); expect(zoomLevel()).toBe('400%');
    finger(svg, 'pointermove', 195, 200, 2); expect(zoomLevel()).toBe('100%');
  });

  it('puts a changed shape back when a second finger lands during the change', async () => {
    const eyes = region('a', 'Eyes'); const svg = mountTouch([eyes], { selectedId: 'a' });
    finger(q('.region-editor__region'), 'pointerdown', 120, 120, 1); finger(svg, 'pointermove', 200, 200, 1);
    expect(q('.region-editor__region').getAttribute('x')).toBe('0.4');
    finger(svg, 'pointerdown', 300, 200, 2); finger(svg, 'pointerup', 300, 200, 2); finger(svg, 'pointerup', 200, 200, 1); await flush();
    expect(q('.region-editor__region').getAttribute('x')).toBe('0.2');
    expect(options.onUpdate).not.toHaveBeenCalled();
  });

  it('puts it back too when the second finger lands on a button', async () => {
    const svg = mountTouch([region('a', 'Eyes')], { selectedId: 'a' });
    finger(q('.region-editor__region'), 'pointerdown', 120, 120, 1); finger(svg, 'pointermove', 200, 200, 1);
    finger(tool('select'), 'pointerdown', 20, 5, 2); finger(tool('select'), 'pointerup', 20, 5, 2); finger(svg, 'pointerup', 200, 200, 1); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled(); expect(q('.region-editor__region').getAttribute('x')).toBe('0.2');
  });

  it('places a polygon by taps and finishes on the first point within a finger’s reach', async () => {
    const svg = mountTouch(); tool('polygon').click();
    tap(svg, 40, 40); tap(svg, 200, 40); tap(svg, 120, 160); tap(svg, 56, 52);
    namer()!.value = 'Lips'; key(namer()!, 'Enter'); await flush();
    expect(options.onCreate).toHaveBeenCalledWith({ type: 'polygon', points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.4 }] }, 'Lips');
  });

  it('offers Finish and Discard while a polygon is drawn', () => {
    const svg = mountTouch(); tool('polygon').click();
    tap(svg, 40, 40); tap(svg, 200, 40);
    expect(button('Finish').disabled).toBe(true);
    tap(svg, 120, 160); expect(button('Finish').disabled).toBe(false);
    button('Finish').click(); expect(namer()).toBeTruthy();
    button('Discard').click(); expect(draft()).toBeNull(); expect(button('Finish')).toBeUndefined();
  });

  it('takes back the polygon point of a finger that turned out to be the first of two', () => {
    const svg = mountTouch(); tool('polygon').click();
    tap(svg, 40, 40); tap(svg, 200, 40);
    finger(svg, 'pointerdown', 120, 160, 1); finger(svg, 'pointerdown', 200, 160, 2); finger(svg, 'pointerup', 200, 160, 2); finger(svg, 'pointerup', 120, 160, 1);
    expect(draft()!.getAttribute('points')).toBe('0.1,0.1 0.5,0.1');
  });

  it('takes a handle from 20 px away and moves it by the finger’s travel, not to the finger', async () => {
    const eyes = region('a', 'Eyes'); const svg = mountTouch([eyes], { selectedId: 'a' });
    stroke(svg, [176, 172], [216, 212]); await flush();
    expect(options.onUpdate).toHaveBeenCalledWith(eyes, { type: 'rect', x: 0.2, y: 0.2, width: 0.3, height: 0.3 }, 'Eyes');
  });

  it('can still move a region smaller than a fingertip', async () => {
    const dot = region('a', 'Dot', { type: 'rect', x: 0.5, y: 0.5, width: 0.05, height: 0.05 });
    const svg = mountTouch([dot], { selectedId: 'a' });
    finger(q('.region-editor__region'), 'pointerdown', 210, 210); finger(svg, 'pointermove', 250, 210); finger(svg, 'pointerup', 250, 210); await flush();
    expect(options.onUpdate).toHaveBeenCalledWith(dot, { type: 'rect', x: 0.6, y: 0.5, width: 0.05, height: 0.05 }, 'Dot');
  });

  it('selects a region with a tap, and does not move one that was not selected', async () => {
    mountTouch([region('a', 'Eyes')]);
    stroke(q('.region-editor__region'), [120, 120], [180, 180]); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled();
    expect(items()[0].classList.contains('is-selected')).toBe(false);
    tap(q('.region-editor__region'), 120, 120);
    expect(items()[0].classList.contains('is-selected')).toBe(true);
  });

  it('keeps the drawing and its half-typed name when the image is touched', () => {
    const svg = mountTouch(); stroke(svg, [200, 200], [120, 80]);
    namer()!.value = 'Ey'; tap(svg, 300, 300);
    expect(namer()!.value).toBe('Ey'); expect(draft()).toBeTruthy();
  });

  it('follows a pen and ignores the hand that rests beside it', () => {
    const svg = mountTouch();
    finger(svg, 'pointerdown', 350, 350, 1);
    finger(svg, 'pointerdown', 40, 40, 9, 'pen'); finger(svg, 'pointermove', 80, 80, 9, 'pen');
    finger(svg, 'pointerdown', 380, 300, 2); finger(svg, 'pointermove', 300, 300, 1);
    finger(svg, 'pointermove', 120, 120, 9, 'pen'); finger(svg, 'pointerup', 120, 120, 9, 'pen');
    expect(zoomLevel()).toBe('100%'); expect(namer()).toBeTruthy();
    expect(draft()!.getAttribute('width')).toBe('0.2');
  });

  it('keeps the points of a polygon on the screen when the regions change outside the editor', () => {
    const svg = mountTouch([region('a', 'Eyes')]); tool('polygon').click();
    tap(svg, 40, 40); tap(svg, 200, 40);
    handle!.setRegions([region('a', 'Renamed')]);
    expect(host.querySelectorAll('.region-editor__vertex')).toHaveLength(2);
  });

  it('tells the browser a stroke is used, or it takes the next tap to stop a fling', () => {
    const svg = mountTouch();
    for (const type of ['touchmove', 'touchend']) {
      const event = new Event(type, { bubbles: true, cancelable: true }); svg.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    // Obsidian opens the long-press menu on iOS only from a touchstart nobody took.
    const start = new Event('touchstart', { bubbles: true, cancelable: true }); svg.dispatchEvent(start);
    expect(start.defaultPrevented).toBe(false);
  });

  it('drops the change when a long press opens the region’s menu', async () => {
    const svg = mountTouch([region('a', 'Eyes')], { selectedId: 'a' });
    const shape = q('.region-editor__region');
    finger(shape, 'pointerdown', 120, 120);
    shape.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
    expect(menus.at(-1)!.titles).toContain('Delete region');
    finger(svg, 'pointermove', 250, 250); finger(svg, 'pointerup', 250, 250); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled();
  });

  it('leaves the mouse its small reach', async () => {
    const eyes = region('a', 'Eyes'); const svg = mountTouch([eyes], { selectedId: 'a' });
    pointer(svg, 'pointerdown', 176, 172); pointer(svg, 'pointermove', 216, 212); pointer(svg, 'pointerup', 216, 212); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled();
    expect(items()[0].classList.contains('is-selected')).toBe(false);
  });

  describe('regions that overlap', () => {
    const big = region('big', 'Big', { type: 'rect', x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
    const small = region('small', 'Small', { type: 'rect', x: 0.4, y: 0.4, width: 0.2, height: 0.2 });
    const chosen = () => q('.region-editor__item.is-selected .region-editor__item-title')?.textContent;

    it('selects the small region inside the selected large one, and then moves the small one', async () => {
      const svg = mountTouch([big, small], { selectedId: 'big' });
      tap(svg, 200, 200); expect(chosen()).toBe('Small');
      stroke(svg, [200, 200], [220, 220]); await flush();
      expect(options.onUpdate).toHaveBeenCalledTimes(1);
      expect(options.onUpdate).toHaveBeenCalledWith(small, expect.objectContaining({ x: 0.45, y: 0.45 }), 'Small');
    });

    it('does not move the large one when the finger is on the small one', async () => {
      const svg = mountTouch([big, small], { selectedId: 'big' });
      stroke(svg, [200, 200], [240, 240]); await flush();
      expect(options.onUpdate).not.toHaveBeenCalled();
    });

    it('gives the drawn handle to the selected region, and its unseen reach to a region drawn over it', async () => {
      const over = region('over', 'Over', { type: 'rect', x: 0.8, y: 0.8, width: 0.2, height: 0.2 });
      const svg = mountTouch([big, over], { selectedId: 'big' });
      stroke(svg, [374, 374], [394, 394]); await flush();
      expect(options.onUpdate).not.toHaveBeenCalled();
      stroke(svg, [365, 365], [385, 385]); await flush();
      expect(options.onUpdate).toHaveBeenCalledWith(big, expect.objectContaining({ width: 0.85, height: 0.85 }), 'Big');
    });

    it('keeps the full reach of a small region’s handle over the large one it lies on', async () => {
      const svg = mountTouch([big, small], { selectedId: 'small' });
      stroke(svg, [254, 254], [274, 274]); await flush();
      expect(options.onUpdate).toHaveBeenCalledWith(small, expect.objectContaining({ x: 0.4, y: 0.4, width: 0.25, height: 0.25 }), 'Small');
    });
  });

  it('gives a hand no control to press while a pen draws, not even one it already touched', () => {
    const svg = mountTouch(); const zoomIn = q('[data-action="zoom-in"]');
    const touchEvent = (type: string) => { const event = new Event(type, { bubbles: true, cancelable: true }); zoomIn.dispatchEvent(event); return event.defaultPrevented; };
    finger(zoomIn, 'pointerdown', 5, 5, 1); expect(touchEvent('touchstart')).toBe(false);
    finger(svg, 'pointerdown', 80, 80, 9, 'pen'); finger(svg, 'pointermove', 160, 160, 9, 'pen');
    finger(zoomIn, 'pointerup', 5, 5, 1); expect(touchEvent('touchend')).toBe(true);
    finger(zoomIn, 'pointerdown', 5, 5, 2); expect(touchEvent('touchstart')).toBe(true);
    finger(zoomIn, 'pointerup', 5, 5, 2); touchEvent('touchend');
    finger(svg, 'pointerup', 160, 160, 9, 'pen'); expect(namer()).toBeTruthy();
    finger(zoomIn, 'pointerdown', 5, 5, 3); expect(touchEvent('touchstart')).toBe(false);
  });

  it('keeps the new region in view when the keyboard closes, until the next touch', async () => {
    let resize = () => {}; const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(run: () => void) { resize = run; } observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
    try {
      const svg = mountTouch(); const viewport = q('.region-editor__viewport'), stage = q('.region-editor__stage');
      let height = 200; Object.defineProperty(viewport, 'clientHeight', { get: () => height }); Object.defineProperty(viewport, 'clientWidth', { value: 400 });
      for (const side of ['clientWidth', 'clientHeight']) Object.defineProperty(stage, side, { value: 1200 });
      viewport.scrollTo = ((to: ScrollToOptions) => { viewport.scrollLeft = to.left!; viewport.scrollTop = to.top!; }) as typeof viewport.scrollTo;
      for (let i = 0; i < 4; i++) q<HTMLButtonElement>('[data-action="zoom-in"]').click();
      viewport.scrollLeft = 300; viewport.scrollTop = 300;
      stroke(svg, [120, 120], [160, 160]); namer()!.value = 'Low';
      height = 60; resize(); key(namer()!, 'Enter'); await flush();
      height = 200; resize(); expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([300, 302]);
      finger(svg, 'pointerdown', 390, 10); finger(svg, 'pointerup', 390, 10);
      viewport.scrollTop = 0; resize(); expect(viewport.scrollTop).toBe(0);
    } finally { globalThis.ResizeObserver = Real; }
  });
});

describe('keys belong to the editor', () => {
  const press = (target: EventTarget, k: string) => { const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); target.dispatchEvent(event); return event.defaultPrevented; };

  it('takes F2 with no region selected, and while a name is typed, so Obsidian does not rename a note', () => {
    const svg = mount([region('a', 'Eyes')]);
    expect(press(q('.region-editor'), 'F2')).toBe(true); expect(q('.region-editor__status').textContent).toMatch(/select a region/i);
    tool('rect').click(); pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    expect(press(namer()!, 'F2')).toBe(true); expect(namer()).toBeTruthy();
  });

  it('takes Escape with nothing to discard, and keeps the focus', () => {
    mount([region('a', 'Eyes')], { selectedId: 'a' });
    expect(press(q('.region-editor'), 'Escape')).toBe(true);
    expect(host.contains(document.activeElement) || document.activeElement === q('.region-editor')).toBe(true);
  });

  it('has the focus after a save, so the next tool key works', async () => {
    const svg = mount(); pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    namer()!.value = 'Eyes'; key(namer()!, 'Enter'); await flush();
    expect(document.activeElement).toBe(q('.region-editor__viewport'));
  });

  it('leaves keys with a modifier to Obsidian', () => {
    mount([region('a', 'Eyes')], { selectedId: 'a' });
    expect(handle!.pressKey(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true }))).toBe(false);
  });

  it('keeps the focus in the name field when the click that finishes a polygon ends', () => {
    const svg = mount(); tool('polygon').click();
    for (const [x, y] of [[10, 10], [50, 10], [30, 40], [11, 11]]) pointer(svg, 'pointerdown', x, y);
    expect(namer()).toBeTruthy();
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); svg.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('undo and redo', () => {
  /** A history that records what it was asked, and answers when it is let. */
  const steps = (...labels: string[]) => {
    const done = [...labels], undone: string[] = [], calls: string[] = [];
    const go = (way: string, from: string[], to: string[]) => async () => { calls.push(way); await flush(); const step = from.pop(); if (!step) return undefined; to.push(step); return { message: `${way} ${step}` }; };
    return { calls, history: { next: (way: 'undo' | 'redo') => (way === 'undo' ? done : undone).at(-1), undo: go('undo', done, undone), redo: go('redo', undone, done) } };
  };
  const press = (target: EventTarget, k: string, more: KeyboardEventInit = {}) => { const event = new KeyboardEvent('keydown', { key: k, ctrlKey: true, bubbles: true, cancelable: true, ...more }); target.dispatchEvent(event); return event; };
  const button = (way: string) => q<HTMLButtonElement>(`[data-action="${way}"]`);
  const status = () => q('.region-editor__status').textContent;
  const settled = async () => { for (let i = 0; i < 8; i++) await flush(); };

  it('says on its buttons what comes next, and on the status line what was done', async () => {
    const { history } = steps('move of “Eyes”');
    mount([region('a', 'Eyes')], { history });
    expect(button('undo').getAttribute('aria-label')).toBe('Undo the move of “Eyes” (Ctrl+Z)');
    expect(button('redo').getAttribute('aria-disabled')).toBe('true');
    button('undo').click(); await settled();
    expect(status()).toBe('undo move of “Eyes”');
    expect(button('redo').getAttribute('aria-label')).toBe('Redo the move of “Eyes” (Ctrl+Shift+Z)');
  });

  it('takes Ctrl+Z, Cmd+Z, Ctrl+Shift+Z and Ctrl+Y, on a layout without Latin letters too', async () => {
    const { history, calls } = steps('a', 'b', 'c');
    mount([region('a', 'Eyes')], { history }); const root = q('.region-editor');
    expect(press(root, 'z').defaultPrevented).toBe(true); await settled();
    press(root, 'z', { ctrlKey: false, metaKey: true }); await settled();
    press(root, 'Z', { shiftKey: true }); await settled();
    press(root, 'y'); await settled();
    press(root, 'य', { code: 'KeyZ' }); await settled();
    expect(calls).toEqual(['undo', 'undo', 'redo', 'redo', 'undo']);
  });

  it('leaves Ctrl+Z to a text field', async () => {
    const { history, calls } = steps('a');
    const svg = mount([], { history });
    pointer(svg, 'pointerdown', 10, 10); pointer(svg, 'pointermove', 40, 40); pointer(svg, 'pointerup', 40, 40);
    expect(press(namer()!, 'z').defaultPrevented).toBe(false); await settled();
    expect(calls).toEqual([]);
  });

  it('takes two quick presses one after the other', async () => {
    const { history, calls } = steps('a', 'b');
    mount([region('a', 'Eyes')], { history });
    press(q('.region-editor'), 'z'); press(q('.region-editor'), 'z'); await settled();
    expect(calls).toEqual(['undo', 'undo']); expect(status()).toBe('undo a');
  });

  it('waits for a save that is under way, so it undoes that save and not the one before', async () => {
    const { history, calls } = steps('a');
    let save = () => {}; const onUpdate = vi.fn((r: Region, geometry: Geometry, title: string) => new Promise<Region>((resolve) => { save = () => resolve({ ...r, geometry, title }); }));
    const svg = mount([region('a', 'Eyes')], { history, onUpdate, selectedId: 'a' });
    pointer(svg.querySelector('.region-editor__region')!, 'pointerdown', 30, 30); pointer(svg, 'pointermove', 50, 50); pointer(svg, 'pointerup', 50, 50);
    press(q('.region-editor'), 'z'); await flush(); expect(calls).toEqual([]);
    save(); await settled(); expect(calls).toEqual(['undo']);
  });

  it('does not undo an older change when the save it waited for failed', async () => {
    const { history, calls } = steps('a');
    let fail = () => {}; const onUpdate = vi.fn(() => new Promise<Region>((_, reject) => { fail = () => reject(new Error('disk full')); }));
    const svg = mount([region('a', 'Eyes')], { history, onUpdate, selectedId: 'a' });
    pointer(svg.querySelector('.region-editor__region')!, 'pointerdown', 30, 30); pointer(svg, 'pointermove', 50, 50); pointer(svg, 'pointerup', 50, 50);
    press(q('.region-editor'), 'z'); fail(); await settled();
    expect(calls).toEqual([]); expect(status()).toMatch(/disk full/);
  });

  it('takes back what is in progress before anything that was saved', async () => {
    const { history, calls } = steps('a');
    const svg = mount([region('a', 'Eyes')], { history, selectedId: 'a' });
    pointer(svg.querySelector('.region-editor__region')!, 'pointerdown', 30, 30); pointer(svg, 'pointermove', 50, 50);
    press(q('.region-editor'), 'z'); pointer(svg, 'pointerup', 50, 50); await settled();
    expect(options.onUpdate).not.toHaveBeenCalled(); expect(calls).toEqual([]);
    key(q('.region-editor'), 'p');
    for (const [x, y] of [[60, 60], [80, 60], [70, 80]]) { pointer(svg, 'pointerdown', x, y); pointer(svg, 'pointerup', x, y); }
    press(q('.region-editor'), 'z'); expect(q('.region-editor__draft').getAttribute('points')).toBe('0.6,0.6 0.8,0.6');
    press(q('.region-editor'), 'y'); expect(q('.region-editor__draft').getAttribute('points')).toBe('0.6,0.6 0.8,0.6 0.7,0.8');
    expect(calls).toEqual([]);
  });

  it('shows the reason when a step is refused, and in a notice when the status line is hidden', async () => {
    const notify = vi.fn(), history = { next: () => 'move of “Eyes”', undo: async () => { throw new Error('Did not undo it.'); }, redo: async () => undefined };
    mount([region('a', 'Eyes')], { history, notify });
    button('undo').click(); await settled(); expect(status()).toBe('Did not undo it.'); expect(notify).not.toHaveBeenCalled();
    q('.region-editor__footer').style.display = 'none';
    button('undo').click(); await settled(); expect(notify).toHaveBeenCalledWith('Did not undo it.');
  });

  it('stops a held key where the drawing began, and lets a new press go on', async () => {
    const { history, calls } = steps('a');
    const svg = mount([region('a', 'Eyes')], { history }), root = q('.region-editor'); key(root, 'p');
    for (const [x, y] of [[60, 60], [80, 60]]) { pointer(svg, 'pointerdown', x, y); pointer(svg, 'pointerup', x, y); }
    for (let i = 0; i < 5; i++) press(root, 'z', { repeat: i > 0 }); await settled();
    expect(calls).toEqual([]); press(root, 'y'); expect(q('.region-editor__draft').getAttribute('points')).toBe('0.6,0.6');
    press(root, 'z'); press(root, 'z'); await settled(); expect(calls).toEqual(['undo']);
  });
});

describe('names a note cannot have', () => {
  const typed = (input: HTMLInputElement, value: string) => { input.value = value; key(input, 'Enter'); };

  it('offers the nearest name before anything is written, for a drawing', async () => {
    const svg = mount();
    pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    typed(namer()!, '.5 mm'); await flush();
    expect(options.onCreate).not.toHaveBeenCalled(); expect(namer()!.value).toBe('.5 mm');
    expect(q('.region-editor__namer-note').textContent).toBe('“.5 mm” does not work as a note name. Press Enter to save “0.5 mm”.');
    key(namer()!, 'Enter'); await flush(); expect(options.onCreate).toHaveBeenCalledWith(expect.anything(), '0.5 mm');
  });

  it('does the same for a rename, and changes nothing when the field is left', async () => {
    mount([region('a', 'Eyes')], { selectedId: 'a' }); const field = () => q<HTMLInputElement>('.region-editor__rename');
    key(q('.region-editor'), 'F2'); typed(field(), 'a/b'); expect(field().value).toBe('a/b'); expect(options.onUpdate).not.toHaveBeenCalled();
    field().value = '.x'; field().dispatchEvent(new Event('input')); field().dispatchEvent(new Event('blur')); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled(); expect(q('.region-editor__status').textContent).toMatch(/not changed.*“-x”/);
  });

  it('does not save an offered name when the field is left or the tab is closed', async () => {
    mount([region('a', 'Eyes')], { selectedId: 'a' }); const field = () => q<HTMLInputElement>('.region-editor__rename');
    key(q('.region-editor'), 'F2'); typed(field(), '.5 mm'); field().dispatchEvent(new Event('blur')); await flush();
    key(q('.region-editor'), 'F2'); field().value = 'Hal'; handle!.destroy(); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled();
  });

  it('takes an offered name at the second Enter, and asks again when the text changed', async () => {
    mount([region('a', 'Eyes')], { selectedId: 'a' }); const field = () => q<HTMLInputElement>('.region-editor__rename');
    key(q('.region-editor'), 'F2'); typed(field(), '.5 mm'); field().value = '.6 mm'; field().dispatchEvent(new Event('input')); key(field(), 'Enter'); await flush();
    expect(options.onUpdate).not.toHaveBeenCalled(); key(field(), 'Enter'); await flush();
    expect(options.onUpdate).toHaveBeenCalledWith(expect.anything(), expect.anything(), '0.6 mm');
  });

  it('lets a region keep a name it has', async () => {
    mount([region('a', 'a:b')], { selectedId: 'a' });
    key(q('.region-editor'), 'F2'); key(q('.region-editor__rename'), 'Enter'); await flush();
    expect(host.querySelector('.region-editor__rename')).toBeNull(); expect(options.onUpdate).not.toHaveBeenCalled();
  });
});

describe('changes that come during a rename, and the order of overlapping regions', () => {
  it('keeps a half-typed name in its field when another region changes', async () => {
    const eyes = region('a', 'Eyes'), lips = region('b', 'Lips'); mount([eyes, lips], { selectedId: 'a' });
    key(q('.region-editor'), 'F2'); const field = q<HTMLInputElement>('.region-editor__rename'); field.value = 'Hal';
    handle!.setRegions([eyes, { ...lips, title: 'Mouth' }]); await flush();
    expect(q('.region-editor__rename')).toBe(field); expect(options.onUpdate).not.toHaveBeenCalled();
    key(field, 'Escape'); expect(items().map((i) => i.querySelector('.region-editor__item-title')!.textContent)).toEqual(['Eyes', 'Mouth']);
  });

  it('takes the select tool when the regions arrive after the editor, unless a tool was chosen', () => {
    mount(); handle!.setRegions([region('a', 'Eyes')]); expect(tool('select').getAttribute('aria-pressed')).toBe('true'); handle!.destroy();
    mount(); key(q('.region-editor'), 'p'); handle!.setRegions([region('a', 'Eyes')]); expect(tool('polygon').getAttribute('aria-pressed')).toBe('true');
  });

  it('draws the smallest on top, whatever the order of the list', () => {
    const big = region('big', 'Big', { type: 'rect', x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
    mount([region('a', 'Eyes'), big]);
    expect(Array.from(host.querySelectorAll<SVGElement>('.region-editor__region')).map((shape) => shape.dataset.regionId)).toEqual(['big', 'a']);
    expect(items().map((i) => i.dataset.regionId)).toEqual(['a', 'big']);
  });
});

describe('a copy of a region note on the same place', () => {
  const eyes = region('r-a', 'Eyes'), copy = region('r-a-9ek9', 'Eyes.sync-conflict'), title = (name: string) => Array.from(host.querySelectorAll<HTMLElement>('.region-editor__item-title')).find((one) => one.textContent === name)!;
  const shape = (id: string) => q<SVGElement>(`.region-editor__region[data-region-id="${id}"]`);
  /** The mouse presses what is drawn on top there. */
  const drag = async (svg: Element) => { pointer(host.querySelectorAll('.region-editor__region').item(host.querySelectorAll('.region-editor__region').length - 1), 'pointerdown', 30, 30); pointer(svg, 'pointermove', 50, 50); pointer(svg, 'pointerup', 50, 50); await flush(); };

  it('is not moved in the place of the region that is selected', async () => {
    const svg = mount([eyes]); title('Eyes').click(); handle!.setRegions([eyes, copy]); await drag(svg);
    expect(options.onUpdate).toHaveBeenCalledTimes(1); expect(vi.mocked(options.onUpdate!).mock.calls[0][0].id).toBe('r-a');
  });
  it('is not moved also when it has the older shape and lies over the region', async () => {
    const svg = mount([eyes]); title('Eyes').click(); handle!.setRegions([eyes, { ...copy, geometry: { type: 'rect', x: 0.25, y: 0.25, width: 0.1, height: 0.1 } }]); await drag(svg);
    expect(vi.mocked(options.onUpdate!).mock.calls.map(([one]) => one.id)).toEqual(['r-a']);
  });
  it('is moved when it is the one selected in the list', async () => {
    const svg = mount([eyes, copy]); title(copy.title).click(); await drag(svg);
    expect(vi.mocked(options.onUpdate!).mock.calls.map(([one]) => one.id)).toEqual(['r-a-9ek9']);
  });
  it('changes nothing when none is selected, says why, and selects the first', async () => {
    const svg = mount([copy, eyes]); await drag(svg);
    expect(options.onUpdate).not.toHaveBeenCalled(); expect(q('.region-editor__status').textContent).toMatch(/2 regions have this shape\. “Eyes” is selected now/);
    await drag(svg); expect(vi.mocked(options.onUpdate!).mock.calls.map(([one]) => one.id)).toEqual(['r-a']);
  });
  it('draws the selected one on top', () => { mount([eyes, copy]); title('Eyes').click(); expect(shape('r-a-9ek9').compareDocumentPosition(shape('r-a')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); });
  it('is not selected in the place of a note that is away, and the note is selected again when it is back', () => {
    // While the note is away the copy has its region_id.
    let now: Region | undefined = eyes; mount([eyes], { currentOf: () => now }); title('Eyes').click();
    now = undefined; handle!.setRegions([{ ...copy, id: 'r-a' }]); expect(q('.region-editor__item.is-selected')).toBeNull();
    now = eyes; handle!.setRegions([copy, eyes]); expect(q('.region-editor__item.is-selected').dataset.regionId).toBe('r-a');
  });
});

describe('a redraw after a sync', () => {
  const eyes = region('a', 'Eyes'), lips = region('b', 'Lips');
  it.each(['.is-selected .region-editor__item-title', '.is-selected .region-editor__more', '.region-editor__open-note', '.region-editor__insert', '.region-editor__insert-elsewhere'])('keeps the focus on %s, and what is selected', (control) => {
    mount([eyes, lips], { onInsert: vi.fn(), insertTarget: () => 'Log' }); handle!.select('a'); q(control).focus(); expect(document.activeElement).toBe(q(control));
    handle!.setRegions([eyes, lips, region('c', 'Nose')]); expect(document.activeElement).toBe(q(control)); expect(document.activeElement).not.toBe(document.body);
    handle!.refresh(); expect(document.activeElement).toBe(q(control)); expect(q('.is-selected').dataset.regionId).toBe('a');
  });
  it('keeps the focus on the button above the list', () => {
    mount([eyes], { renderNotice: (el) => { const repair = document.createElement('button'); repair.textContent = 'Repair…'; el.append(repair); } }); q('.region-editor__notice button').focus();
    handle!.setRegions([eyes, lips]); expect(document.activeElement).toBe(q('.region-editor__notice button'));
  });
  it('gives the focus to the image when the region is gone, and takes it from nowhere else', () => {
    mount([eyes, lips]); handle!.select('a'); handle!.setRegions([lips]); expect(document.activeElement).toBe(q('.region-editor__viewport'));
    const field = document.createElement('input'); host.append(field); field.focus(); handle!.setRegions([lips, eyes]); expect(document.activeElement).toBe(field);
  });
});

describe('one press is one act', () => {
  const held = (target: EventTarget, k = 'Enter') => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, repeat: true, bubbles: true, cancelable: true }));
  it('does not take a held Enter as the yes to another name', async () => {
    const svg = mount(); pointer(svg, 'pointerdown', 10, 20); pointer(svg, 'pointermove', 30, 50); pointer(svg, 'pointerup', 30, 50);
    const input = namer()!; input.value = 'a/b'; key(input, 'Enter'); held(input); held(input); await flush(); expect(options.onCreate).not.toHaveBeenCalled();
    key(input, 'Enter'); await flush(); expect(options.onCreate).toHaveBeenCalledTimes(1);
  });
  it('inserts once for a double click', () => {
    const onInsert = vi.fn(); mount([region('a', 'Eyes')], { onInsert, insertTarget: () => 'Log' }); handle!.select('a');
    for (const detail of [1, 2]) q('.region-editor__insert').dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }));
    expect(onInsert).toHaveBeenCalledTimes(1);
  });
});
