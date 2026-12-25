// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', () => ({ setIcon() {}, Platform: { isMobile: false }, Modal: class { containerEl = document.createElement('div'); modalEl = this.containerEl.createDiv(); contentEl = this.modalEl.createDiv(); setTitle() {} open() { document.body.append(this.containerEl); (this as unknown as { onOpen(): void }).onOpen(); } close() { this.containerEl.remove(); (this as unknown as { onClose(): void }).onClose(); } } }));
import type { App } from 'obsidian';
import { obsidianElements } from './elements';
obsidianElements();
import { NumberedModal, type Numbered } from '../src/numbered-modal';

const region = (n: number, words = '') => ({ id: `r-${n}`, key: `r-${n}`, title: `Region ${n}`, words, geometry: { type: 'rect' as const, x: 0.1, y: n / 10, width: 0.5, height: 0.05 } });
let modal: NumberedModal, given: Numbered, save: ReturnType<typeof vi.fn<(picture: Blob, title: string) => Promise<void>>>, open: ReturnType<typeof vi.fn<() => Promise<void>>>, bitmaps: Array<{ close: ReturnType<typeof vi.fn> }>, closed: ReturnType<typeof vi.fn<() => void>>;
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms), all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)], button = (text: string) => all('button').find((one) => one.textContent === text) as HTMLButtonElement;
const rows = () => all('.ia-numbered__row').map((row) => row.textContent), status = () => all('.ia-numbered__status')[0]?.textContent, press = (el: HTMLElement) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
const show = async () => {
  const cutter = { open: async () => {}, part: async () => { const bitmap = { close: vi.fn() }; bitmaps.push(bitmap); return bitmap as unknown as ImageBitmap; }, end: () => {} };
  modal = new NumberedModal({} as App, { cutter: cutter as never, read: async () => given, open, save, closed }); modal.open(); await tick();
};
beforeEach(() => {
  vi.useFakeTimers(); bitmaps = []; closed = vi.fn<() => void>(); open = vi.fn(async () => {}); save = vi.fn(async () => {});
  given = { path: 'a/pic.jpg', size: { width: 1000, height: 800 }, title: 'Plate', from: '', warnings: [], entries: [region(3), region(1, 'word '.repeat(200)), region(2)] };
  const context = new Proxy({}, { get: (_, name) => (name === 'measureText' ? (text: string) => ({ width: text.length * 10 }) : () => {}), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never); vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => { setTimeout(() => done(new Blob(['x'], { type })), 100); });
});
afterEach(() => { if (modal.containerEl.isConnected) modal.close(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the window of a numbered picture', () => {
  it('numbers the regions, and says what is cut', async () => { await show(); expect(rows()).toEqual(['1Region 1', '2Region 2', '3Region 3']); expect(status()).toContain('1 text is cut'); });
  it('says at the region that its words are left out, and at the top how many', async () => {
    given.entries = [region(1), { ...region(2), lacks: 'unsure' as const }, { ...region(3, 'x'), lacks: 'code' as const }]; await show(); expect(rows()).toEqual(['1Region 1', '2Region 2Text left out', '3Region 3Code left out']);
    expect(all('.ia-numbered__warning').map((one) => one.textContent)).toEqual(['The text of 1 region is not in the legend, because the plugin cannot be sure what is hidden in it. Look at “Text left out” below.']);
  });
  it('leaves a region out and counts on', async () => {
    await show(); const box = all('.ia-numbered__row input')[0] as HTMLInputElement; box.checked = false; box.dispatchEvent(new Event('change')); expect(rows()).toEqual(['Region 1', '1Region 2', '2Region 3']);
    for (const one of all('.ia-numbered__row input') as HTMLInputElement[]) { one.checked = false; one.dispatchEvent(new Event('change')); } expect(button('Save picture').disabled).toBe(true); expect(status()).toBe('Choose one region or more.');
  });
  it('writes once when it is pressed again meanwhile, and takes the title that was typed just now', async () => {
    await show(); const name = all('.ia-numbered__field input')[0] as HTMLInputElement; name.value = 'New'; name.dispatchEvent(new Event('input')); press(button('Save picture')); await tick(50); button('Save picture').click(); await tick(500);
    expect(save).toHaveBeenCalledOnce(); expect(save.mock.calls[0][1]).toBe('New'); expect(save.mock.calls[0][0].type).toBe('image/jpeg'); expect(modal.containerEl.isConnected).toBe(false);
  });
  it('writes nothing when it is closed while the picture is made', async () => { await show(); press(button('Save picture')); await tick(50); modal.close(); await tick(500); expect(save).not.toHaveBeenCalled(); expect(closed).toHaveBeenCalledOnce(); });
  it('stays open with the reason when it cannot be written, and tries again', async () => { save.mockRejectedValueOnce(new Error('The disk is full.')); await show(); press(button('Save picture')); await tick(200); expect(status()).toBe('The disk is full.'); await tick(1000); press(button('Save picture')); await tick(200); expect(save).toHaveBeenCalledTimes(2); });
  it('says why an image does not open', async () => { open.mockRejectedValue(new Error('Too large.')); await show(); expect(all('[role=alert]')[0].textContent).toBe('Too large.'); expect(button('Save picture')).toBeUndefined(); });
  it('lets the images go when it is closed, also while it loads', async () => {
    await show(); modal.close(); expect(bitmaps.length).toBeGreaterThan(0); expect(bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true); expect(closed).toHaveBeenCalledOnce();
    let go = () => {}; open.mockReturnValue(new Promise<void>((done) => { go = done; })); bitmaps = []; await show(); modal.close(); go(); await tick(); expect(bitmaps.every(({ close }) => close.mock.calls.length === 1)).toBe(true); expect(rows()).toEqual([]);
  });
});
