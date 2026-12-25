import { ItemView, Notice, Scope, TFile, type App, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import type { HistoryStep, ImageRef, Region, RegionEditorHandle } from './types';
import type { DraftPlace } from './drafts';
import type ImageAnnotationPlugin from './main';
import { mountRegionEditor } from './region-editor';
import type { Place } from './sight';
import { excerpt } from './region-note';
import { counted } from './repairs';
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
const nameOf = (path: string) => path.split('/').pop()!.replace(/\.md$/, '');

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
  private handle?: RegionEditorHandle;
  /** The image as its regions record it. Its source note is settled once, then reused. */
  private image?: ImageRef;
  private sourceSettled = false;
  /** The file as it was when it was put on the screen, and when the shape in progress was begun. A shape belongs to the picture that the owner saw. */
  private shown?: string; private begun?: string; private loading?: string;
  /** The tab shows no image, because its file was not there or could not be opened. */
  private isEmpty = false;
  /**
   * What this tab changed, by image: undo never reaches an image that is not on screen, or another
   * tab's work. It ends with the tab, as a note's own undo does. A deleted note is then still in the trash.
   */
  private histories = new Map<string, RegionHistory>();
  /** Where this tab keeps what is begun and not saved. */
  private drafts?: DraftPlace;
  private mounts = 0;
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
    if (!this.image) return 'Image editor';
    if (this.image.articlePath) return `Image in ${nameOf(this.image.articlePath)}`;
    return this.image.path.startsWith(`${ROOT}/`) ? 'Image editor' : nameOf(this.image.path);
  }
  getState(): Record<string, unknown> { return { ...this.state, view: this.handle ? this.handle.view : this.state?.view }; }
  get imagePath() { return this.state?.path; }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const next = state as EditorState;
    const sameImage = this.handle && next.path === this.state?.path;
    this.state = next;
    if (sameImage) { if (next.selectedId) this.handle!.select(next.selectedId); }
    else await this.mount();
    await super.setState(state, result);
  }

  /** Takes the regions as the store now reads them, and redraws the selected row. */
  refresh() {
    // No event says that a file was removed and another one was put in its place under the same name.
    if (this.state && this.stampAt(this.state.path) !== this.shown) this.plugin.run(() => this.reload());
    if (!this.handle || !this.state) return;
    this.handle.setRegions(this.plugin.store.regionsForImage(this.state.path));
    this.handle.refresh();
    this.resume();
  }

  /** Obsidian gives the tab the focus: after a switch of tabs by a key, it was on nothing. */
  override setEphemeralState(state: unknown) { super.setEphemeralState(state); if ((state as { focus?: boolean } | null)?.focus) this.handle?.focus(); }

  /** Puts back a shape, a name or numbers that were begun and not saved, once the regions are read. */
  private resume() {
    const { handle } = this;
    if (!handle || !this.plugin.isReady) return;
    const waits = this.drafts?.take((found) => {
      const { begun } = this; if (found.seen !== undefined) this.begun = found.seen;
      if (handle.resume(found, found.seen !== undefined && found.seen !== this.shown)) return true;
      this.begun = begun; return false;
    });
    if (waits) new Notice(`Something older that you began on “${nameOf(this.image!.path)}” is not saved yet either. It is kept on this device, and comes back when you annotate this image again.`, 10000);
  }
  /** Ends the editor. What is unfinished stays on this device, and the owner is told so. */
  private leave() {
    const saving = this.handle?.destroy(), path = this.image?.path; this.handle = undefined;
    void this.drafts?.leave(saving).then((where) => { if (where && path) new Notice(`What you began on “${nameOf(path)}” is not saved yet. It is kept ${where === 'device' ? 'on this device' : 'until Obsidian closes, because this device could not store it'}, and comes back when you annotate this image again.`, 10000); });
    this.drafts = undefined;
  }

  /** The file holds another picture now. The regions stay, and so does what is being drawn. */
  async reload() {
    const path = this.state?.path, url = path && this.plugin.resourceUrl(path);
    if (!url) return;
    if (!this.handle) { if (this.isEmpty) { this.isEmpty = false; await this.mount(); } return; }
    const stamp = this.stampAt(path);
    if (stamp === this.loading) return;
    this.loading = stamp;
    const size = await this.plugin.imageSize(url).catch(() => undefined);
    if (this.loading === stamp) this.loading = undefined;
    // A later write that was opened faster is on the screen already.
    if (this.handle && size && this.state?.path === path && this.stampAt(path) === stamp) { this.shown = stamp; this.handle.setImage(url, path, size); }
  }

  private stampAt(path: string) { const file = this.app.vault.getAbstractFileByPath(path); return isFile(file) ? stampOf(file) : undefined; }

  override onResize() { this.handle?.resized(); }
  /** Shows a region close up. For a person who comes from its crop, and wants to see that. */
  lookAt(id: string) { this.handle?.lookAt(id); }

  /** Redraws only the selected row: its note's text or its backlinks changed, not the regions. */
  refreshDetails() { this.handle?.refresh(); }

  /** Says how many regions of this image the list cannot show, and leads to their repair. */
  private renderNotice(el: HTMLElement) {
    const path = this.state?.path, broken = this.plugin.store.brokenRegions().filter(({ imagePath }) => imagePath === path);
    const changed = this.plugin.pictures?.changes().filter((change) => change.path === path) ?? [], regions = changed.flatMap((change) => change.regions);
    if (!broken.length && regions.length) {
      el.createSpan({ text: changed.some(({ from }) => from) ? `${counted(regions.length, 'region')} on this image ${regions.length === 1 ? 'was' : 'were'} on another picture before.` : `The picture changed under ${counted(regions.length, 'region')}.` });
      el.createEl('button', { text: 'Look…' }).addEventListener('click', () => this.plugin.openRepair(regions[0].region.notePath));
    }
    if (!broken.length) return;
    el.createSpan({ text: this.plugin.resourceUrl(path!) ? `${counted(broken.length, 'region')} of this image cannot be shown.` : 'This image is not in the vault any more.' });
    el.createEl('button', { text: 'Repair…' }).addEventListener('click', () => this.plugin.openRepair(broken[0].notePath));
  }

  /** Keeps the tab on its image, and on its source note, when Obsidian renames or moves one. */
  follow(oldPath: string, path: string) {
    const history = this.histories.get(oldPath);
    if (history && !this.histories.has(path)) { this.histories.delete(oldPath); this.histories.set(path, history); }
    if (!this.state) return;
    if (this.state.path === oldPath) {
      this.state = { ...this.state, path }; if (this.image) this.image = { ...this.image, path };
      this.handle?.setImage(this.plugin.resourceUrl(path), path);
    } else if (this.state.articlePath === oldPath) {
      this.state = { ...this.state, articlePath: path }; if (this.image) this.image = { ...this.image, articlePath: path };
    } else return;
    (this.leaf as { updateHeader?(): void }).updateHeader?.();
    void this.app.workspace.requestSaveLayout();
  }

  async onClose() { this.mounts++; this.leave(); }

  private async mount() {
    this.leave(); this.contentEl.empty(); const turn = ++this.mounts;
    const state = this.state;
    if (!state) return;
    const { store } = this.plugin;
    const history = this.histories.get(state.path) ?? new RegionHistory(store, (path) => this.plugin.linkingNotes(path).length);
    this.histories.set(state.path, history);
    /** Redraws every place that shows a region after a step, whether its note is there or not. */
    const stepped = async (step: Promise<HistoryStep | undefined>) => { try { return await step; } finally { this.plugin.regionsChanged(); } };
    const url = this.plugin.resourceUrl(state.path);
    if (!url) { this.isEmpty = true; this.contentEl.createEl('p', { cls: 'ia-error', text: `The image “${state.path}” is not in this vault.` }); this.contentEl.createEl('button', { text: 'Repair its regions…' }).addEventListener('click', () => this.plugin.openRepair()); return; }
    this.image = { path: state.path, ...(state.articlePath ? { articlePath: state.articlePath } : {}), ...(state.originalUrl ? { originalUrl: state.originalUrl } : {}) };
    this.sourceSettled = !!state.articlePath;
    // Asked for now, so that the image and the drafts are read at the same time.
    const drafts = this.plugin.drafts.open(state.path, () => { if (this.drafts === drafts) this.resume(); });
    const stamp = this.stampAt(state.path), size = await this.plugin.imageSize(url).catch((error) => { this.isEmpty = true; this.shown = stamp; void drafts.leave(); throw error; });
    await this.plugin.drafts.ready();
    // Another image was asked for meanwhile, or the tab was closed.
    if (turn !== this.mounts) { void drafts.leave(); return; }
    this.isEmpty = false; this.shown = this.begun = stamp;
    this.contentEl.addClass('image-annotation-view');
    this.drafts = drafts;
    this.handle = mountRegionEditor(this.contentEl, {
      source: { ...this.image, ...size }, imageUrl: url, regions: store.regionsForImage(state.path), selectedId: state.selectedId, view: placeIn(state.view),
      onView: () => { void this.app.workspace.requestSaveLayout(); },
      onCreate: async (geometry, title) => { const seen = this.begun; const region = await history.create(await this.settledImage(), geometry, title); this.plugin.pictures?.written(region, seen); this.plugin.regionsChanged(region.notePath); return region; },
      // Read now, before the file can be written again.
      onBegin: () => { this.begun = this.shown; void this.plugin.pictures?.look(this.state?.path ?? state.path); },
      onDraft: (draft) => { drafts.keep(draft && { ...draft, ...(this.begun === undefined ? {} : { seen: this.begun }) }); },
      onKeys: () => new KeysModal(this.app).open(),
      isTaken: (event) => this.plugin.isHotkey(event),
      isInFront: () => this.app.workspace.getActiveViewOfType(ImageEditorView) === this,
      onOpenNote: (region) => this.plugin.run(() => this.openBeside(region)),
      onUpdate: async (region, geometry, title, movement) => { const seen = this.begun; const updated = await history.update(region, geometry, title, movement); if (updated.geometry !== region.geometry) this.plugin.pictures?.written(updated, seen); this.plugin.regionsChanged(updated.notePath); return updated; },
      onDelete: async (region) => {
        if (!(await this.plugin.confirmDelete(region))) return undefined;
        const says = await history.remove(region); this.plugin.regionsChanged(region.notePath); return says;
      },
      history: { next: (way) => history.next(way), undo: () => stepped(history.undo()), redo: () => stepped(history.redo()) },
      currentRegions: () => store.regionsForImage(this.state?.path ?? state.path),
      currentOf: (region) => store.current(region),
      notify: (message) => { new Notice(message); },
      onDuplicate: async (region) => { const copy = await history.duplicate(region); this.plugin.regionsChanged(copy.notePath); return copy; },
      onInsert: (region) => this.plugin.run(() => this.plugin.insertRegion(region)),
      onInsertElsewhere: (region) => this.plugin.insertRegionElsewhere(region),
      onCompare: (region) => this.plugin.compareWith(region),
      onNumbered: () => this.plugin.run(async () => { await this.handle?.flush(); this.plugin.numberedPicture(this.state?.path ?? state.path); }),
      insertTarget: () => this.plugin.insertTarget(),
      dragText: (region) => this.plugin.embedText(region),
      renderDetails: (region, el) => this.renderDetails(region, el),
      renderNotice: (el) => this.renderNotice(el),
      onOpenArticle: this.image.articlePath ? () => this.plugin.run(() => this.plugin.openArticle(this.image!)) : undefined,
    });
    this.resume();
    // What the owner draws from now on is on this picture.
    void this.plugin.pictures?.look(state.path);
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
  private async settledImage(): Promise<ImageRef> {
    if (this.sourceSettled) return this.image!;
    const answer = this.plugin.store.sourceNoteOf(this.image!.path);
    const articlePath = answer.choose ? await new Promise<string | undefined>((resolve) => new SourcePicker(this.app, answer.choose!, resolve).open()) : answer.known;
    this.sourceSettled = true;
    if (articlePath) { this.image = { ...this.image!, articlePath }; this.state = { ...this.state!, articlePath }; }
    return this.image!;
  }
}
