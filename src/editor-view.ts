import { ItemView, Notice, Platform, Scope, TFile, type App, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import type { HistoryStep, ImageRef, Region, RegionEditorHandle } from './types';
import type { DraftPlace } from './drafts';
import type ImageAnnotationPlugin from './main';
import { mountRegionEditor } from './region-editor';
import type { RegionEditorOptions } from './types';
import type { Place } from './sight';
import { excerpt } from './region-note';
import { counted } from './repairs';
import { fileIn, movedPath, openedPath, pageIn, pagePath, sayName, sayPath, sayTitle } from './page-paths';
import { PageProblem } from './pdf-pages';
import { bitmapOf } from './region-cutter';
import { PAGE, PHONE_PAGE, type Opener } from './scan-parts';
import type { Size } from './pixels';
import { isFile, ROOT } from './store';
import { stampOf } from './pictures';
import { RegionHistory } from './history';
import { KeysModal } from './keys-modal';
import { onePress } from './one-press';
import { OnePressPicker } from './one-press-picker';

export const EDITOR_VIEW = 'image-annotation-editor';
/** What a tab remembers across a restart: the image, where it came from, the selected region, and where the owner looked. */
export interface EditorState { path: string; articlePath?: string; originalUrl?: string; selectedId?: string; view?: Place }

/** What a workspace file says of the view. A person or another program can have changed it. */
const placeIn = (view: Partial<Place> | undefined): Place | undefined => { const { zoom, x, y } = view ?? {}, isShare = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1; return typeof zoom === 'number' && zoom > 1 && Number.isFinite(zoom) && isShare(x) && isShare(y) ? { zoom, x, y } : undefined; };
/**
 * One picture on the screen, from the moment that the tab shows it until another one takes its place. What a person begins on it belongs
 * to it to the end: a save can wait for a question or a slow file, and by then the tab can show another page. So whatever acts later
 * holds this object, and never asks the tab what it shows.
 */
interface OnScreen {
  /** The image as its regions record it. Its source note is settled once, then reused. */
  image: ImageRef; isSettled: boolean;
  /** The file as it was when it was put on the screen, and when the shape in progress was begun. A shape belongs to the picture that the owner saw. */
  shown?: string; begun?: string; loading?: string;
  /** What stands for the page, and how many the PDF has, when it is one. */
  sheet?: string; count?: number;
  /** Where it keeps what is begun and not saved. */
  drafts: DraftPlace;
  handle?: RegionEditorHandle;
}

/** Milliseconds for which the tab says that a page did not come. */
const SAID = 8000;
const nameOf = (path: string) => sayName(path).replace(/\.md$/, '');
/** An empty sheet of the size of a page. It keeps the room until the page is drawn over it. */
const sheet = ({ width, height }: Size) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/></svg>`)}`;

const isAbsent = (error: unknown) => error instanceof PageProblem && error.why === 'absent';

/** Asks which note an image came from, when several embed it. Escape answers "none". */
class SourcePicker extends OnePressPicker<string | null> {
  private answered = false;
  constructor(app: App, private paths: string[], private answer: (path: string | undefined) => void) { super(app); this.setPlaceholder('Which note did this image come from?'); }
  getItems() { return [...this.paths, null]; }
  getItemText(path: string | null) { return path === null ? 'No source note' : path.replace(/\.md$/, ''); }
  onChooseItem(path: string | null) { this.answered = true; this.answer(path ?? undefined); }
  // Obsidian closes the modal before it reports the choice; wait a turn so a choice wins.
  onClose() { window.setTimeout(() => { if (!this.answered) this.answer(undefined); }, 0); }
}

/**
 * The editor as a tab: the image on the left of the workspace, and a region note opened beside
 * it, so the owner draws and writes at once. A modal could be moved but never let go of the rest
 * of Obsidian.
 */
export class ImageEditorView extends ItemView {
  private state?: EditorState;
  private on?: OnScreen;
  private get handle(): RegionEditorHandle | undefined { return this.on?.handle; }
  /** The picture on the screen, and those before it that still save something. A renamed file is followed in all of them. */
  private readonly held = new Set<OnScreen>();
  /** The tab shows no image, because its file was not there or could not be opened. */
  private isEmpty = false;
  /**
   * What this tab changed, by image: undo never reaches an image that is not on screen, or another
   * tab's work. It ends with the tab, as a note's own undo does. A deleted note is then still in the trash.
   */
  private histories = new Map<string, RegionHistory>();
  /** The page that was asked for last, while it is read. */
  private goal?: number; private sayingEnds?: number;
  /** The leaf beside this one where region notes open, reused while it stays open. */
  private noteLeaf?: WorkspaceLeaf;

  constructor(leaf: WorkspaceLeaf, private plugin: ImageAnnotationPlugin) {
    super(leaf); onePress(this.contentEl);
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.follow(oldPath, file.path)));
    this.registerEvent(this.app.workspace.on('quit', (tasks) => { tasks.add(async () => { await this.handle?.flush(); await this.plugin.drafts.settled(); }); }));
    // Obsidian reads keys at the window, before any element. Only the view's scope comes earlier.
    this.scope = new Scope(this.app.scope);
    this.scope.register(null, null, (event) => {
      const target = event.target as Node | null;
      const isOurs = !target || target.nodeName === 'BODY' || this.containerEl.contains(target);
      return isOurs && this.handle?.pressKey(event) ? false : undefined;
    });
  }

  getViewType() { return EDITOR_VIEW; }
  getIcon() { return 'scan'; }
  getDisplayText() {
    const image = this.on?.image;
    if (!image) return 'Image editor';
    if (pageIn(image.path)) return sayTitle(image.path);
    if (image.articlePath) return `Image in ${nameOf(image.articlePath)}`;
    return image.path.startsWith(`${ROOT}/`) ? 'Image editor' : nameOf(image.path);
  }
  getState(): Record<string, unknown> { return { ...this.state, view: this.handle ? this.handle.view : this.state?.view }; }
  get imagePath() { return this.state?.path; }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const saved = state as EditorState, next = saved.path ? { ...saved, path: openedPath(saved.path) } : saved;
    const handle = next.path === this.state?.path ? this.handle : undefined;
    this.state = next; this.awaitPage(undefined);
    if (handle) { if (next.selectedId) handle.select(next.selectedId); }
    else await this.mount();
    await super.setState(state, result);
  }

  /** Takes the regions as the store now reads them, and redraws the selected row. */
  refresh() {
    // No event says that a file was removed and another one was put in its place under the same name.
    if (this.state && this.stampAt(this.state.path) !== this.on?.shown) this.plugin.run(() => this.reload());
    if (!this.on?.handle) return;
    this.on.handle.setRegions(this.plugin.store.regionsForImage(this.on.image.path));
    this.on.handle.refresh();
    this.resume();
  }

  /** Obsidian gives the tab the focus: after a switch of tabs by a key, it was on nothing. */
  override setEphemeralState(state: unknown) { super.setEphemeralState(state); if ((state as { focus?: boolean } | null)?.focus) this.handle?.focus(); }

  /** Puts back a shape, a name or numbers that were begun and not saved, once the regions are read. */
  private resume() {
    const { on } = this, handle = on?.handle;
    if (!handle || !this.plugin.isReady) return;
    const waits = on.drafts.take((found) => {
      const { begun } = on; if (found.seen !== undefined) on.begun = found.seen;
      if (handle.resume(found, found.seen !== undefined && found.seen !== on.shown)) return true;
      on.begun = begun; return false;
    });
    if (waits) new Notice(`Something older that you began on “${nameOf(on.image.path)}” is not saved yet either. It is kept on this device, and comes back when you annotate this image again.`, 10000);
  }
  /** Ends the editor. What is unfinished stays on this device, and the owner is told so. */
  private leave() {
    const { on } = this; this.on = undefined; this.awaitPage(undefined);
    if (!on) return;
    const { handle } = on, saving = handle?.destroy(); on.handle = undefined;
    void on.drafts.leave(saving).then((where) => { this.held.delete(on); if (where) new Notice(`What you began on “${nameOf(on.image.path)}” is not saved yet. It is kept ${where === 'device' ? 'on this device' : 'until Obsidian closes, because this device could not store it'}, and comes back when you annotate this image again.`, 10000); });
  }

  /** The file holds another picture now. The regions stay, and so does what is being drawn. */
  async reload() {
    const path = this.state?.path, url = path && this.plugin.resourceUrl(path), { on } = this;
    if (!url) return;
    if (!on?.handle) { if (this.isEmpty) { this.isEmpty = false; await this.mount(); } return; }
    const stamp = this.stampAt(path);
    if (stamp === on.loading) return;
    on.loading = stamp;
    const at = pageIn(path); let isGone = false;
    const [size, count] = await Promise.all([this.plugin.imageSize(path), at && this.plugin.pages.count(at.file)]).catch((error) => { isGone = isAbsent(error); return [undefined, undefined] as const; });
    if (on.loading === stamp) on.loading = undefined;
    // A later write that was opened faster is on the screen already.
    if (this.on !== on || on.image.path !== path || this.stampAt(path) !== stamp) return;
    // The new version ends before this page. The tab says so, as when it opens there, and what is begun is kept.
    if (isGone) { await this.mount(); return; }
    if (!size) return;
    on.shown = stamp; on.sheet = at && sheet(size); on.handle.setImage(on.sheet ?? url, path, size);
    if (count !== undefined && count !== on.count) { on.count = count; on.handle.setPages({ count }); }
  }

  private stampAt(path: string) { const file = this.app.vault.getAbstractFileByPath(fileIn(path)); return isFile(file) ? stampOf(file) : undefined; }

  override onResize() { this.handle?.resized(); }
  /** Shows a region close up. For a person who comes from its crop, and wants to see that. */
  lookAt(id: string) { this.handle?.lookAt(id); }

  /** Redraws only the selected row: its note's text or its backlinks changed, not the regions. */
  refreshDetails() { this.handle?.refresh(); }

  /** Says how many regions of this image the list cannot show, and leads to their repair. */
  private renderNotice(path: string, el: HTMLElement) {
    const broken = this.plugin.store.brokenRegions().filter(({ imagePath }) => imagePath === path);
    const changed = this.plugin.pictures?.changes().filter((change) => change.path === path) ?? [], regions = changed.flatMap((change) => change.regions);
    if (!broken.length && regions.length) {
      el.createSpan({ text: changed.some(({ from }) => from) ? `${counted(regions.length, 'region')} on this image ${regions.length === 1 ? 'was' : 'were'} on another picture before.` : `The picture changed under ${counted(regions.length, 'region')}.` });
      el.createEl('button', { text: 'Look…' }).addEventListener('click', () => this.plugin.openRepair(regions[0].region.notePath));
    }
    if (!broken.length) return;
    el.createSpan({ text: this.plugin.resourceUrl(path) ? `${counted(broken.length, 'region')} of this image cannot be shown.` : 'This image is not in the vault any more.' });
    el.createEl('button', { text: 'Repair…' }).addEventListener('click', () => this.plugin.openRepair(broken[0].notePath));
  }

  /** Keeps the tab on its image, and on its source note, when Obsidian renames or moves one. */
  follow(oldPath: string, path: string) {
    for (const [from, history] of [...this.histories]) { const to = movedPath(from, oldPath, path); if (to !== from && !this.histories.has(to)) { this.histories.delete(from); this.histories.set(to, history); } }
    for (const on of this.held) { const { image } = on; on.image = { ...image, path: movedPath(image.path, oldPath, path), ...(image.articlePath === oldPath ? { articlePath: path } : {}) }; }
    if (!this.state) return;
    const now = movedPath(this.state.path, oldPath, path);
    if (now !== this.state.path) {
      this.state = { ...this.state, path: now };
      // The same page of the same PDF: what is drawn stays.
      this.handle?.setImage(this.on?.sheet ?? this.plugin.resourceUrl(now), now);
    } else if (this.state.articlePath === oldPath) this.state = { ...this.state, articlePath: path };
    else return;
    this.header();
    void this.app.workspace.requestSaveLayout();
  }

  /** The name on the tab, and the one above the view. */
  private header() { (this.leaf as { updateHeader?(): void }).updateHeader?.(); (this as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText()); }
  /** Says which page is on its way, or that none is. */
  private awaitPage(page: number | undefined, says = page === undefined ? undefined : `Opening page ${page}…`) {
    if (this.goal === undefined && page === undefined) return;
    this.goal = page; window.clearTimeout(this.sayingEnds); this.handle?.setPages({ says, isOpening: page !== undefined });
    if (says && page === undefined) { const { on } = this; this.sayingEnds = window.setTimeout(() => on?.handle?.setPages({ isOpening: false }), SAID); }
  }
  /** A person begins or changes something on this picture. A page that is still on its way would take it from under their hands, so it does not come. */
  private stay(on: OnScreen) {
    const at = pageIn(on.image.path)?.page;
    if (this.on === on && this.goal !== undefined) this.awaitPage(undefined, `Page ${at} stays, because you began to work on it.`);
  }
  /** Shows another page of the PDF: in its own tab when it has one, or else here. The page here stays until the other one can be drawn. */
  private async goTo(on: OnScreen, page: number) {
    const bar = this.contentEl.ownerDocument.activeElement?.closest('.region-editor__pages'), had = bar && this.contentEl.contains(bar) ? this.contentEl.ownerDocument.activeElement!.getAttribute('aria-label') : null;
    const isAwaited = () => this.on === on && this.goal === page, fileNow = () => fileIn(on.image.path);
    this.awaitPage(page);
    let path: string;
    do {
      path = pagePath(fileNow(), page);
      try { await this.plugin.imageSize(path); } catch (error) { if (isAwaited() && fileNow() === fileIn(path)) { this.awaitPage(undefined); throw error; } }
      if (!isAwaited()) return;
      // The PDF got another name meanwhile.
    } while (fileNow() !== fileIn(path));
    this.awaitPage(undefined);
    const { articlePath } = on.image, state = { path, ...(articlePath ? { articlePath } : {}) };
    if (this.plugin.hasEditor(path)) await this.plugin.showEditor(state);
    else await this.leaf.setViewState({ type: EDITOR_VIEW, state });
    // The bar was drawn again. A person who goes on with a key finds the same button under it.
    const next = had && this.state?.path === path ? this.contentEl.querySelector<HTMLInputElement>(`.region-editor__pages [aria-label="${CSS.escape(had)}"]`) : undefined;
    if (next) (next.disabled ? this.contentEl.querySelector<HTMLElement>('.region-editor__page')! : next).focus({ preventScroll: true });
  }
  /** What the editor needs for a page of a PDF. */
  private async pageParts(on: OnScreen): Promise<Pick<RegionEditorOptions, 'drawn' | 'pages'>> {
    const at = pageIn(on.image.path);
    if (!at) return {};
    const { pages, app } = this.plugin, count = on.count = await pages.count(at.file);
    const go = (page: number) => { if (page >= 1 && page <= on.count! && page !== this.goal) this.plugin.run(() => this.goTo(on, page)); };
    const opener = async (): Promise<Opener> => { let isOpen = true; return { open: async (cut) => bitmapOf(await pages.draw(on.image.path, cut, () => isOpen)), close: () => { isOpen = false; } }; };
    return {
      drawn: { opener, amount: Platform.isMobile ? PHONE_PAGE : PAGE },
      pages: { page: at.page, count, go, step: (by) => go((this.goal ?? at.page) + by), openFile: () => this.plugin.run(() => app.workspace.openLinkText(on.image.path, '', 'tab')) },
    };
  }

  async onClose() { this.leave(); }

  private async mount() {
    this.leave(); this.contentEl.empty();
    const state = this.state;
    if (!state) return;
    const { store } = this.plugin;
    const history = this.histories.get(state.path) ?? new RegionHistory(store, (path) => this.plugin.linkingNotes(path).length);
    this.histories.set(state.path, history);
    /** Redraws every place that shows a region after a step, whether its note is there or not. */
    const stepped = async (step: Promise<HistoryStep | undefined>) => { try { return await step; } finally { this.plugin.regionsChanged(); } };
    const url = this.plugin.resourceUrl(state.path);
    if (!url) { this.isEmpty = true; this.contentEl.createEl('p', { cls: 'ia-error', text: `The image “${sayPath(state.path)}” is not in this vault.` }); this.contentEl.createEl('button', { text: 'Repair its regions…' }).addEventListener('click', () => this.plugin.openRepair()); return; }
    const image = { path: state.path, ...(state.articlePath ? { articlePath: state.articlePath } : {}), ...(state.originalUrl ? { originalUrl: state.originalUrl } : {}) };
    // Asked for now, so that the image and the drafts are read at the same time.
    const drafts = this.plugin.drafts.open(state.path, () => { if (this.on === on) this.resume(); });
    const on: OnScreen = this.on = { image, isSettled: !!state.articlePath, drafts }; this.held.add(on); this.header();
    const stamp = this.stampAt(state.path), [size, parts] = await Promise.all([this.plugin.imageSize(state.path), this.pageParts(on)]).catch((error) => {
      // The tab was closed, or shows another picture: nobody waits for this one.
      if (this.on !== on) return [undefined, {}] as const;
      this.isEmpty = true; on.shown = stamp;
      // A notice goes away. Why a page is not here stays in the tab, and it opens by itself when the PDF is written again.
      if (error instanceof PageProblem) { this.contentEl.createEl('p', { cls: 'ia-error', text: error.message }); return [undefined, {}] as const; }
      throw error;
    });
    await this.plugin.drafts.ready();
    // Another image was asked for meanwhile, or the tab was closed.
    if (this.on !== on || !size) return;
    this.isEmpty = false; on.shown = on.begun = stamp;
    this.contentEl.addClass('image-annotation-view');
    on.sheet = parts.drawn && sheet(size);
    /** An act of a person on this picture. */
    const acts = <T>(work: () => T): T => { this.stay(on); return work(); };
    on.handle = mountRegionEditor(this.contentEl, {
      source: { ...on.image, ...size }, imageUrl: on.sheet ?? this.plugin.resourceUrl(on.image.path), ...parts, regions: store.regionsForImage(on.image.path), selectedId: state.selectedId, view: placeIn(state.view),
      onView: () => { void this.app.workspace.requestSaveLayout(); },
      onCreate: async (geometry, title) => { this.stay(on); const seen = on.begun; const region = await history.create(await this.settledImage(on), geometry, title); this.plugin.pictures?.written(region, seen); this.plugin.regionsChanged(region.notePath); return region; },
      // Read now, before the file can be written again.
      onBegin: () => { this.stay(on); on.begun = on.shown; void this.plugin.pictures?.look(on.image.path); },
      onDraft: (draft) => { if (draft) this.stay(on); drafts.keep(draft && { ...draft, ...(on.begun === undefined ? {} : { seen: on.begun }) }); },
      onKeys: () => new KeysModal(this.app).open(),
      isTaken: (event) => this.plugin.isHotkey(event),
      isInFront: () => this.app.workspace.getActiveViewOfType(ImageEditorView) === this,
      onOpenNote: (region) => this.plugin.run(() => this.openBeside(region)),
      onUpdate: async (region, geometry, title, movement) => { this.stay(on); const seen = on.begun; const updated = await history.update(region, geometry, title, movement); if (updated.geometry !== region.geometry) this.plugin.pictures?.written(updated, seen); this.plugin.regionsChanged(updated.notePath); return updated; },
      onDelete: async (region) => {
        this.stay(on); if (!(await this.plugin.confirmDelete(region))) return undefined;
        const says = await history.remove(region); this.plugin.regionsChanged(region.notePath); return says;
      },
      history: { next: (way) => history.next(way), undo: () => acts(() => stepped(history.undo())), redo: () => acts(() => stepped(history.redo())) },
      currentRegions: () => store.regionsForImage(on.image.path),
      currentOf: (region) => store.current(region),
      notify: (message) => { new Notice(message); },
      onDuplicate: async (region) => { this.stay(on); const copy = await history.duplicate(region); this.plugin.regionsChanged(copy.notePath); return copy; },
      onInsert: (region) => this.plugin.run(() => this.plugin.insertRegion(region)),
      onInsertElsewhere: (region) => this.plugin.insertRegionElsewhere(region),
      onCompare: (region) => this.plugin.compareWith(region),
      onNumbered: () => this.plugin.run(async () => { this.stay(on); await on.handle?.flush(); this.plugin.numberedPicture(on.image.path); }),
      insertTarget: () => this.plugin.insertTarget(),
      dragText: (region) => this.plugin.embedText(region),
      renderDetails: (region, el) => this.renderDetails(region, el),
      renderNotice: (el) => this.renderNotice(on.image.path, el),
      onOpenArticle: on.image.articlePath ? () => this.plugin.run(() => this.plugin.openArticle(on.image)) : undefined,
    });
    this.resume();
    // What the owner draws from now on is on this picture.
    void this.plugin.pictures?.look(on.image.path);
  }

  /** What the row of the selected region shows: the start of its text, and the notes it is used in. */
  private renderDetails(region: Region, el: HTMLElement) {
    const text = el.createDiv({ cls: 'region-editor__excerpt' });
    const file = this.app.vault.getAbstractFileByPath(region.notePath);
    if (file instanceof TFile) this.plugin.run(async () => {
      const start = excerpt(await this.app.vault.cachedRead(file));
      text.setText(start || 'Nothing written yet. Open the note to write about this region.');
      text.toggleClass('is-empty', !start);
    });
    const used = this.plugin.linkingNotes(region.notePath);
    el.createDiv({ cls: 'region-editor__used-heading', text: used.length ? 'Used in' : 'Not used in a note yet.' });
    for (const path of used) {
      const link = el.createEl('a', { cls: 'internal-link region-editor__used', text: nameOf(path), href: '#' });
      link.addEventListener('click', (event) => { event.preventDefault(); this.plugin.run(() => this.app.workspace.openLinkText(path, '', 'tab')); });
    }
  }

  /** Opens a region note in a split beside the editor, reusing that split while it stays open. */
  private async openBeside(region: Region) {
    const file = this.app.vault.getAbstractFileByPath(region.notePath);
    if (!(file instanceof TFile)) throw new Error(`The region note “${region.notePath}” is missing.`);
    const open = this.noteLeaf && this.app.workspace.getLeavesOfType('markdown').includes(this.noteLeaf);
    if (!open) this.noteLeaf = this.app.workspace.createLeafBySplit(this.leaf, 'vertical');
    await this.noteLeaf!.openFile(file);
    this.app.workspace.setActiveLeaf(this.noteLeaf!, { focus: true });
  }

  /**
   * The image with its source note, found the first time a region is saved: from the note the
   * editor was opened from, another region of the image, the one note that embeds it, or the
   * owner's answer when several do. "No source note" is an answer too, kept until the tab closes.
   */
  private async settledImage(on: OnScreen): Promise<ImageRef> {
    if (!on.isSettled) {
      const answer = this.plugin.store.sourceNoteOf(on.image.path);
      const articlePath = answer.choose ? await new Promise<string | undefined>((resolve) => new SourcePicker(this.app, answer.choose!, resolve).open()) : answer.known;
      on.isSettled = true;
      if (articlePath) { on.image = { ...on.image, articlePath }; if (this.on === on) this.state = { ...this.state!, articlePath }; }
    }
    // Another program wrote the PDF since this page was shown: the new version can end before it.
    if (pageIn(on.image.path) && this.stampAt(on.image.path) !== on.shown) await this.plugin.imageSize(on.image.path).catch((error) => { if (isAbsent(error)) throw error; });
    return on.image;
  }
}
