// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
const said = vi.hoisted(() => ({ notices: [] as string[], questions: [] as Array<{ items: Array<string | null>; choose: (path: string | null) => void }> }));
vi.mock('obsidian', async () => {
  class TFile {}
  class ItemView { contentEl = document.createElement('div'); containerEl = this.contentEl; app: unknown; scope: unknown; constructor(public leaf: { app: unknown }) { this.app = leaf.app; document.body.append(this.contentEl); } registerEvent() {} async setState() {} setEphemeralState() {} }
  class FuzzySuggestModal { modalEl = document.createElement('div'); containerEl = this.modalEl; inputEl = document.createElement('input'); resultContainerEl = document.createElement('div'); scope = { register() {} }; constructor(public app: unknown) {} setPlaceholder() {} getItems(): Array<string | null> { return []; } onChooseItem(_: string | null) {} onClose() {} open() { said.questions.push({ items: this.getItems(), choose: (path) => { this.onClose(); this.onChooseItem(path); } }); } }
  return { parseYaml: (await import('yaml')).parse, ItemView, TFile, FuzzySuggestModal, Modal: class {}, Menu: class {}, Notice: class { constructor(text: string) { said.notices.push(text); } }, Scope: class { register() {} }, Platform: { isMobile: false }, setIcon() {}, setTooltip() {}, requestUrl: vi.fn(), normalizePath: (path: string) => path };
});
import { TFile } from 'obsidian';
import { Drafts } from '../src/drafts';
import { ImageEditorView, type EditorState } from '../src/editor-view';
import { fileIn, pageIn } from '../src/page-paths';
import { PageProblem } from '../src/pdf-pages';
import { RegionStore } from '../src/store';
import { obsidianElements } from './elements';
import { fakeApp } from './fake-app';

const PDF = 'Papers/scan.pdf', on = (page: number, file = PDF) => `${file}#page=${page}`, rest = (ms = 0) => new Promise((done) => setTimeout(done, ms));
/** An editor on page 1 of a PDF whose other pages come when the test says so. Two notes embed the PDF, so a save asks for the source note. */
async function world() {
  const fake = fakeApp({ 'Essay.md': `![[${PDF}]]`, 'Letter.md': `![[${PDF}]]` }, [PDF]), store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
  store.sourceNoteOf = () => ({ choose: ['Essay.md', 'Letter.md'] });
  const isFile = (path: string) => { const found = fake.app.vault.getAbstractFileByPath(path); return found && Object.setPrototypeOf(found, TFile.prototype) as object; };
  const pdf = { count: 4, stamp: '' }, slow = new Map<number, Array<() => void>>(), sizes = new Map<string, Promise<{ width: number; height: number }>>();
  const size = async (path: string) => { const { page } = pageIn(path)!, waits = slow.get(page); if (waits) await new Promise<void>((done) => { waits.push(done); }); if (page > pdf.count) throw new PageProblem('absent', `no page ${page}`); if (!isFile(fileIn(path))) throw new PageProblem('missing', 'gone'); return { width: 1000, height: 1000 }; };
  const kept = new Map<string, unknown>(), drafts = new Drafts({ all: async () => [...kept.values()], put: async (_: string, key: string, value: unknown) => { kept.set(key, value); }, drop: async (_: string, key: string) => { kept.delete(key); } } as never), failed: string[] = [];
  const plugin = {
    store, drafts, isReady: true, pages: { count: async () => pdf.count, draw: async () => { throw new Error('closed'); } }, linkingNotes: () => [], regionsChanged: () => view.refresh(), confirmDelete: async () => true, insertTarget: () => undefined, isHotkey: () => false,
    resourceUrl: (path: string) => (isFile(fileIn(path)) ? `app://${path}` : ''), hasEditor: () => false,
    imageSize: (path: string) => { const key = path + pdf.stamp; let one = sizes.get(key); if (!one) { one = size(path); sizes.set(key, one); one.catch(() => sizes.delete(key)); } return one; },
    run: (work: () => Promise<void>) => { void work().catch((error: Error) => failed.push(error.message)); },
  };
  const app = { ...fake.app, vault: { ...fake.app.vault, on: () => ({}), getAbstractFileByPath: (path: string) => isFile(path) }, scope: {}, workspace: { on: () => ({}), requestSaveLayout() {}, getActiveViewOfType: () => null } };
  const leaf = { app, setViewState: async ({ state }: { state: EditorState }) => view.setState(state, {} as never) }, view: ImageEditorView = new ImageEditorView(leaf as never, plugin as never);
  await view.setState({ path: on(1) }, {} as never); await rest();
  const find = <T extends HTMLElement>(selector: string) => view.contentEl.querySelector<T>(selector)!;
  return {
    fake, view, store, failed, pdf, find, leaf,
    slowly: (page: number) => { slow.set(page, []); return async () => { slow.get(page)!.splice(0).forEach((go) => go()); slow.delete(page); await rest(5); }; },
    press: async (label: string) => { find(`[aria-label="${label}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true })); await rest(); },
    draw: async (name: string) => {
      view.contentEl.querySelector('.region-editor__viewport')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', bubbles: true }));
      const svg = find('.region-editor__overlay'); svg.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 1000);
      for (const [type, x] of [['pointerdown', 100], ['pointermove', 300], ['pointerup', 500]] as const) svg.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: x }));
      await rest(); const input = find<HTMLInputElement>('.region-editor__namer input'); input.value = name; input.dispatchEvent(new Event('input', { bubbles: true })); return input;
    },
    enter: async (input: HTMLInputElement) => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); await rest(5); },
    note: (name: string) => /image: .*/.exec(fake.files.get(`Regions/${name}.md`) ?? '')?.[0], news: () => find('.region-editor__page-news')?.textContent,
  };
}
beforeEach(() => { document.body.replaceChildren(); said.notices = []; said.questions = []; obsidianElements(); vi.stubGlobal('activeDocument', document); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); });

it('keeps the page under the hands of a person who begins to draw while another page is on its way', async () => {
  const it = await world(), arrives = it.slowly(2); await it.press('Next page'); expect(it.view.imagePath).toBe(on(1)); expect(it.news()).toContain('Opening page 2');
  const input = await it.draw('Seal'); expect(it.news()).toContain('Page 1 stays'); await it.enter(input); expect(said.questions).toHaveLength(1); await arrives();
  said.questions[0].choose('Essay.md'); await rest(5); expect(it.note('Seal')).toContain(`${on(1)}]]`); expect(it.view.imagePath).toBe(on(1));
  await it.press('Next page'); await rest(5); expect(it.view.imagePath).toBe(on(2)); expect(it.failed).toEqual([]);
});
it('saves on the page of the drawing, also when the tab shows another page before the question is answered', async () => {
  const it = await world(); await it.enter(await it.draw('Seal')); await it.leaf.setViewState({ state: { path: on(3) } });
  said.questions[0].choose('Essay.md'); await rest(5); expect(it.note('Seal')).toContain(`${on(1)}]]`); expect(it.view.imagePath).toBe(on(3));
  // Page 3 has a source note of its own to be asked for.
  await it.enter(await it.draw('Knot')); expect(said.questions).toHaveLength(2); said.questions[1].choose(null); await rest(5); expect(it.note('Knot')).toContain(`${on(3)}]]`);
});
it('follows a PDF that gets another name while the question is open, or while a page is on its way', async () => {
  const it = await world(), to = 'Archive/seals.pdf', move = (from: string, path: string) => { it.fake.moveImage(from, path); it.view.follow(from, path); };
  await it.enter(await it.draw('Seal')); await it.leaf.setViewState({ state: { path: on(3) } }); move(PDF, to); said.questions[0].choose(null); await rest(5); expect(it.note('Seal')).toContain(`${on(1, to)}]]`);
  const arrives = it.slowly(4); await it.press('Next page'); move(to, 'Archive/seals.bak'); expect(it.view.imagePath).toBe('Archive/seals.bak#page=3'); move('Archive/seals.bak', PDF); expect(it.view.imagePath).toBe(on(3)); await arrives(); await rest(5); expect(it.view.imagePath).toBe(on(4)); expect(it.failed).toEqual([]);
});
it('says that the page is gone when a new version of the PDF has fewer pages, and saves nothing there', async () => {
  const it = await world(); await it.leaf.setViewState({ state: { path: on(3) } }); const input = await it.draw('Seal'); await it.enter(input);
  it.pdf.count = 2; it.pdf.stamp = '2'; it.fake.file(PDF).stat.mtime += 5; await it.view.reload(); expect(it.view.contentEl.textContent).toContain('no page 3');
  said.questions[0].choose(null); await rest(5); expect(it.note('Seal')).toBeUndefined(); await vi.waitFor(() => { expect(said.notices.join()).toContain('is not saved yet'); });
});
it('counts the pages again when a new version of the PDF still has this one', async () => {
  const it = await world(); it.pdf.count = 9; it.pdf.stamp = '2'; it.fake.file(PDF).stat.mtime += 5; await it.view.reload(); expect(it.find('.region-editor__page-count').textContent).toBe('of 9');
});
it('is quiet about a page that is not there when the tab was closed meanwhile', async () => {
  const it = await world(), arrives = it.slowly(9), opening = it.leaf.setViewState({ state: { path: on(9) } }); await it.view.onClose(); await arrives(); await expect(opening).resolves.toBeUndefined();
});
