// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountRegionEditor } from '../src/region-editor';
import type { Geometry, Region, RegionEditorHandle, RegionEditorOptions } from '../src/types';
import { Page } from './page';

const platform = vi.hoisted(() => ({ isMacOS: false, isMobile: false }));
vi.mock('obsidian', () => ({ setIcon() {}, setTooltip() {}, Platform: platform, Menu: class { addItem() { return this; } addSeparator() { return this; } showAtMouseEvent() {} showAtPosition() {} } }));

let host: HTMLElement, handle: RegionEditorHandle, page: Page, options: RegionEditorOptions;
const SIZE = { width: 20000, height: 14000 };
const region = (id: string, geometry: Geometry): Region => ({ id, title: id, notePath: `${id}.md`, source: { path: 'map.png', ...SIZE }, geometry }) as unknown as Region;
const q = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const says = () => q('.region-editor__status').textContent!, level = () => q('.region-editor__zoom-level').textContent, button = (name: string) => q<HTMLButtonElement>(`[data-action="${name}"]`);
const press = (key: string) => { q('.region-editor').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); q('.region-editor').dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true })); };
const pointer = (type: string, x: number, y: number, more: PointerEventInit = {}) => host.querySelector('svg')!.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', ...more }));
/** happy-dom leaves out what a wheel takes from a mouse. */
const wheel = (x: number, y: number, deltaY: number) => q('.region-editor__viewport').dispatchEvent(Object.assign(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }), { clientX: x, clientY: y, ctrlKey: true }));
const scrolled = () => q('.region-editor__viewport').dispatchEvent(new Event('scroll'));
const flush = () => new Promise((done) => setTimeout(done, 0));
/** The place of the screen where a point of the image is. */
const on = (x: number, y: number) => { const b = page.stage.getBoundingClientRect(); return [b.left + x * b.width, b.top + y * b.height] as const; };
function mount(regions: Region[] = [], extra: Partial<RegionEditorOptions> = {}, wide = 700, high = 600) {
  const get = Element.prototype.getBoundingClientRect;
  options = { source: { path: 'map.svg', ...SIZE }, imageUrl: '', regions, onCreate: vi.fn(async (geometry: Geometry) => region('new', geometry)), onOpenNote: vi.fn(), onUpdate: vi.fn(async (r: Region, geometry: Geometry) => ({ ...r, geometry })), onDelete: vi.fn(async () => ''), notify: vi.fn(), ...extra } as RegionEditorOptions;
  handle = mountRegionEditor(host, options); Element.prototype.getBoundingClientRect = get;
  page = new Page(wide, high, { ...SIZE }, q('.region-editor__viewport'), q('.region-editor__stage')); page.lay();
  host.querySelector('svg')!.getBoundingClientRect = () => page.stage.getBoundingClientRect();
  handle.resized();
}
beforeEach(() => { Object.assign(globalThis, { createEl: (tag: string) => document.createElement(tag), createDiv: () => document.createElement('div') }); platform.isMobile = false; window.activeDocument = document; host = document.createElement('div'); document.body.append(host); });
afterEach(() => { handle?.destroy(); host.remove(); });
const eye: Geometry = { type: 'rect', x: 0.7, y: 0.2, width: 0.01, height: 0.02 };

describe('how large the image is, in words a person can use', () => {
  it('says the share of its own pixels, and goes on past 400% of the view', () => { mount(); expect(level()).toBe('3.5%'); for (let i = 0; i < 40; i++) button('zoom-in').click(); expect(level()).toBe('1600%'); expect(button('zoom-in').disabled).toBe(true); });
  it('draws single pixels as squares only when they are large', () => { mount(); const squares = () => q('.region-editor__stage').classList.contains('is-squares'); press('1'); expect(level()).toBe('100%'); expect(squares()).toBe(false); for (let i = 0; i < 4; i++) press('+'); expect(squares()).toBe(true); });
});

describe('keys that go somewhere and back', () => {
  it('goes to the whole image and back to the place', () => { mount(); wheel(500, 300, -90); wheel(500, 300, -90); const before = level(), { view } = handle; press('0'); expect(handle.view).toBeUndefined(); expect(says()).toMatch(/Press 0 again/); press('0'); expect(level()).toBe(before); expect(handle.view!.x).toBeCloseTo(view!.x, 3); });
  it('does not say 100% of an image that is smaller than the view', () => { mount([], { source: { path: 'icon.png', width: 16, height: 16 } }); Object.assign(page.size, { width: 16, height: 16 }); press('+'); press('1'); expect(handle.view).toBeUndefined(); expect(says()).toMatch(/fewer pixels/); });
  it('no longer offers the way back once the owner went on', () => { mount(); press('1'); expect(says()).toMatch(/Press 1 again/); press('+'); expect(says()).not.toMatch(/again/); });
  it('shows the selected region with Z, and says so when there is none', () => {
    mount([region('Eye', eye)]); press('z'); expect(says()).toMatch(/Select a region first/); expect(handle.view).toBeUndefined();
    handle.select('Eye'); press('z'); expect(handle.view!.x).toBeCloseTo(0.705, 3); expect(says()).toContain('Eye'); press('z'); expect(handle.view).toBeUndefined();
  });
  it('comes from a crop to the region, but not while a shape is begun', () => {
    mount([region('Eye', eye)]); handle.lookAt('Eye'); expect(handle.view!.y).toBeCloseTo(0.21, 3); press('0'); q('[data-tool="polygon"]').click(); pointer('pointerdown', ...on(0.1, 0.1)); pointer('pointerup', ...on(0.1, 0.1)); handle.lookAt('Eye'); expect(handle.view).toBeUndefined();
  });
  it('shows a region each time it is opened from outside, and the next key does not go back from there', () => {
    mount([region('Eye', eye)]); for (let i = 0; i < 3; i++) { handle.lookAt('Eye'); expect(handle.view!.x).toBeCloseTo(0.705, 3); }
    press('0'); press('z'); handle.lookAt('Eye'); expect(handle.view!.x).toBeCloseTo(0.705, 3); handle.select('Eye'); press('z'); expect(handle.view!.x).toBeCloseTo(0.705, 3);
  });
  it('goes with Z to another region that is selected, and back only from the same one', () => {
    mount([region('Eye', eye), region('Lid', { ...eye, x: 0.703, width: 0.008, height: 0.012 } as Geometry)]); handle.select('Eye'); press('z'); const { zoom } = handle.view!;
    handle.select('Lid'); press('z'); expect(handle.view!.zoom).toBeGreaterThan(zoom); press('z'); expect(handle.view!.zoom).toBeCloseTo(zoom, 6);
  });
  it('waits with that until the tab can be seen', () => { mount([region('Eye', eye)]); page.wide = 0; handle.lookAt('Eye'); expect(handle.view).toBeUndefined(); page.wide = 700; handle.resized(); expect(handle.view!.x).toBeCloseTo(0.705, 3); });
});

describe('a mouse and a large image', () => {
  it('moves the image with the middle button, with any tool, and draws nothing', () => {
    mount(); press('1'); const { left, top } = page; pointer('pointerdown', 400, 300, { button: 1, buttons: 4 }); q('.region-editor__viewport').dispatchEvent(new PointerEvent('pointermove', { clientX: 350, clientY: 280, buttons: 4, pointerId: 1, bubbles: true }));
    expect([page.left - left, page.top - top]).toEqual([50, 20]); pointer('pointerup', 350, 280, { button: 1 }); expect(host.querySelector('.region-editor__namer')).toBeNull();
  });
  it('lets go when the button came up outside', () => { mount(); press('1'); pointer('pointerdown', 400, 300, { button: 1, buttons: 4 }); const { left } = page; pointer('pointermove', 300, 300, { buttons: 0 }); expect(page.left).toBe(left); expect(q('.region-editor').classList.contains('is-moving')).toBe(false); });
  it('moves the image beside a region with the select tool, and only deselects without zoom', () => { mount([region('Eye', eye)]); press('v'); press('1'); const { left } = page; pointer('pointerdown', 400, 300); pointer('pointermove', 380, 300); pointer('pointerup', 380, 300); expect(page.left - left).toBe(20); });
  it('grows a rectangle while the image moves under a mouse that is still', async () => {
    mount(); press('1'); pointer('pointerdown', 300, 200); pointer('pointermove', 400, 300); page.left += 250; scrolled(); pointer('pointerup', 400, 300);
    q<HTMLInputElement>('.region-editor__namer input').value = 'x'; q('.region-editor__namer input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush();
    const made = vi.mocked(options.onCreate).mock.calls[0][0] as { width: number; height: number }; expect(made.width * SIZE.width).toBeCloseTo(350, 0); expect(made.height * SIZE.height).toBeCloseTo(100, 0);
  });
  it('keeps the point under the wheel', () => { mount(); wheel(500, 300, -200); wheel(500, 300, -200); const image = () => { const b = page.stage.getBoundingClientRect(); return (500 - b.left) / b.width; }, at = image(); for (let i = 0; i < 9; i++) wheel(500, 300, -60); expect(Math.abs(image() - at) * page.image.width).toBeLessThan(1); expect(handle.view!.zoom).toBeGreaterThan(8); });
});

describe('a pointer that aims at a pixel', () => {
  const draw = async (from: readonly [number, number], to: readonly [number, number]) => { pointer('pointerdown', ...from); pointer('pointermove', ...to); pointer('pointerup', ...to); const input = host.querySelector<HTMLInputElement>('.region-editor__namer input'); if (!input) return undefined; input.value = 'x'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await flush(); return vi.mocked(options.onCreate).mock.calls.at(-1)![0] as { x: number; digits?: number }; };
  it('writes four decimals up to 400% of the view, as before, and the pixel itself closer than that', async () => {
    mount(); const far = (await draw(on(0.123456, 0.3), on(0.4, 0.5)))!; expect(far.digits).toBeUndefined();
    press('r'); press('1'); for (let i = 0; i < 6; i++) press('+'); const near = (await draw([300, 200], [700, 500]))!; expect(near.digits).toBe(5); const b = page.stage.getBoundingClientRect(); expect(Math.abs(near.x * SIZE.width - ((300 - b.left) / b.width) * SIZE.width)).toBeLessThan(0.51);
  });
  it('says why a rectangle that a person can see is not kept', async () => { mount(); press('1'); for (let i = 0; i < 6; i++) press('+'); expect(await draw([300, 200], [360, 260])).toBeUndefined(); expect(says()).toMatch(/too small/i); expect(says()).toMatch(/\d+/); });
  it('says why an outline is not kept, and leaves its points', () => { mount(); press('p'); press('1'); for (const [x, y] of [[300, 200], [340, 200], [320, 260]]) { pointer('pointerdown', x, y); pointer('pointerup', x, y); } press('Enter'); expect(says()).toMatch(/too small.*375 × 375 px/); expect(host.querySelector('polyline')!.getAttribute('points')!.trim().split(/\s+/).length).toBeGreaterThanOrEqual(3); });
});

describe('a finger on a region that fills the view', () => {
  const finger = (type: string, x: number, y: number) => pointer(type, x, y, { pointerType: 'touch' });
  const big: Geometry = { type: 'rect', x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
  it('moves the image, and the region stays', async () => { mount([region('Sheet', big)], { selectedId: 'Sheet' }); press('v'); handle.select('Sheet'); press('1'); const { left } = page; finger('pointerdown', 400, 300); finger('pointermove', 340, 300); finger('pointerup', 340, 300); await flush(); expect(page.left - left).toBe(60); expect(options.onUpdate).not.toHaveBeenCalled(); });
  it('keeps the region under a finger that rests while the view moves, also when a mouse rests on the image', async () => {
    mount([region('Eye', { ...eye, width: 0.02 } as Geometry)]); handle.select('Eye'); press('z'); press('v'); pointer('pointermove', 700, 500, { buttons: 0 });
    const from = on(0.71, 0.21), wide = page.image.width; finger('pointerdown', ...from); finger('pointermove', from[0] - 50, from[1]); page.left += 90; scrolled(); finger('pointerup', from[0] - 50, from[1]); await flush();
    const moved = vi.mocked(options.onUpdate!).mock.calls[0]![1] as { x: number; y: number }; expect(moved.x).toBeCloseTo(0.7 + (90 - 50) / wide, 4); expect(moved.y).toBeCloseTo(0.2, 4);
  });
  it('shows that at once, before the finger goes up, and also when only the size of the view changed', () => {
    mount([region('Eye', { ...eye, width: 0.02 } as Geometry)]); handle.select('Eye'); press('z'); press('v'); const from = on(0.71, 0.21), at = () => Number(q('.region-editor__region').getAttribute('x')); finger('pointerdown', ...from); finger('pointermove', from[0] - 50, from[1]);
    page.left += 90; scrolled(); expect(at()).toBeCloseTo(0.7 + 40 / page.image.width, 4); page.wide = 500; handle.resized(); const under = page.stage.getBoundingClientRect(); expect(at() + 0.01).toBeCloseTo((from[0] - 50 - under.left) / under.width, 3);
  });
  it('does not move the image again when its own scroll is reported', () => { mount([region('Eye', eye)]); press('v'); press('1'); const { left } = page; finger('pointerdown', 400, 300); finger('pointermove', 340, 300); scrolled(); scrolled(); expect(page.left - left).toBe(60); });
  it('still moves the region when its edge can be seen', async () => { mount([region('Sheet', big)], { selectedId: 'Sheet' }); press('v'); handle.select('Sheet'); const from = on(0.5, 0.5); finger('pointerdown', ...from); finger('pointermove', from[0] + 30, from[1]); finger('pointerup', from[0] + 30, from[1]); await flush(); expect(options.onUpdate).toHaveBeenCalledTimes(1); });
});

describe('where one is in the whole image', () => {
  it('shows the small image only while a part is out of view, and a click goes there', () => {
    mount(); const overview = q('.region-editor__overview'); expect(overview.hidden).toBe(true); press('1'); expect(overview.hidden).toBe(false); expect(overview.getAttribute('aria-label')).toMatch(/In view: \d+% to \d+% from the left/);
    overview.getBoundingClientRect = () => new DOMRect(0, 0, 200, 140); overview.dispatchEvent(new PointerEvent('pointerdown', { clientX: 150, clientY: 35, button: 0, bubbles: true })); overview.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); expect(handle.view!.x).toBeCloseTo(0.75, 2); expect(handle.view!.y).toBeCloseTo(0.25, 2); press('0'); expect(overview.hidden).toBe(true);
  });
  it('marks the selected region where it is now, also after a move and after a sync', async () => {
    mount([region('Eye', eye)]); handle.select('Eye'); press('z'); const mark = () => parseFloat(q('.region-editor__overview-region').style.left); expect(mark()).toBeCloseTo(70.5, 1);
    press('v'); const [x, y] = on(0.705, 0.21); q('.region-editor__region').dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, button: 0, buttons: 1, bubbles: true, pointerId: 1, pointerType: 'mouse' })); pointer('pointermove', x + 200, y); pointer('pointerup', x + 200, y); await flush(); const moved = vi.mocked(options.onUpdate!).mock.calls[0]?.[1] as { x: number; width: number }; expect(moved.x).toBeGreaterThan(0.7005); expect(mark()).toBeCloseTo((moved.x + moved.width / 2) * 100, 2);
    handle.setRegions([region('Eye', { ...eye, x: 0.3 } as Geometry)]); expect(mark()).toBeCloseTo(30.5, 1);
  });
  it('tells the tab where the owner looks, and begins there', async () => { const onView = vi.fn(); mount([], { view: { zoom: 20, x: 0.3, y: 0.6 }, onView }); expect(handle.view!.zoom).toBe(20); expect(handle.view!.x).toBeCloseTo(0.3, 3); await flush(); onView.mockClear(); press('+'); expect(onView).toHaveBeenCalled(); });
});

it('ends the zoom of a phone where it would have to open more than it can', () => { platform.isMobile = true; mount([], { source: { path: 'map.jpg', ...SIZE } }); for (let i = 0; i < 40; i++) button('zoom-in').click(); expect(parseFloat(level()!)).toBeCloseTo(25, 0); expect(says()).toMatch(/very large.*25%/); press('0'); press('1'); expect(says()).toMatch(/very large.*25%/); expect(says()).not.toMatch(/One pixel/); });

it('watches its size with the window where it is, also after it moved to another one', () => {
  const made: string[] = [], maker = (name: string) => class { constructor() { made.push(name); } observe() {} unobserve() {} disconnect() { made.push(`${name} ends`); } };
  let moved = () => {}; const proto = HTMLElement.prototype as unknown as { onWindowMigrated?: (act: () => void) => () => void }, own = window.ResizeObserver;
  proto.onWindowMigrated = (act) => { moved = act; return () => {}; }; window.ResizeObserver = maker('first') as unknown as typeof ResizeObserver;
  try {
    mount(); const owner = vi.spyOn(q('.region-editor'), 'ownerDocument', 'get').mockReturnValue({ defaultView: { ResizeObserver: maker('second') } } as unknown as Document);
    moved(); owner.mockRestore(); expect(made).toEqual(['first', 'first ends', 'second']);
  } finally { delete proto.onWindowMigrated; window.ResizeObserver = own; }
});

describe('the rows of an open editor', () => {
  const at = (id: string) => region(id, { type: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 }), rows = () => [...host.querySelectorAll('.region-editor__item-title')].map((row) => row.textContent);
  it('stay where they are when a sync brings an older region, and a region that comes back has its place', () => {
    mount([at('b'), at('c')]); expect(rows()).toEqual(['b', 'c']);
    handle.setRegions([at('a'), at('b'), at('c')]); expect(rows()).toEqual(['b', 'c', 'a']);
    handle.setRegions([at('a'), at('c')]); expect(rows()).toEqual(['c', 'a']);
    handle.setRegions([at('a'), at('b'), at('c')]); expect(rows()).toEqual(['b', 'c', 'a']);
  });
  it('give a region that was deleted here, and brought back, its place', async () => {
    mount([at('a'), at('b')], { selectedId: 'a', onDelete: vi.fn(async () => 'Deleted.') }); q('.region-editor').focus(); press('Delete'); await flush(); await flush(); expect(rows()).toEqual(['b']);
    handle.setRegions([at('b')]); handle.setRegions([at('a'), at('b')]); expect(rows()).toEqual(['a', 'b']);
  });
});
