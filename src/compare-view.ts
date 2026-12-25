import { ItemView, Menu, Notice, Platform, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import type ImageAnnotationPlugin from './main';
import { chosenIn, comparedOf, nameFor, noteOf, refsOf, type Chosen, type Ref } from './compare-list';
import { CompareParts } from './compare-parts';
import { CompareTable, type Compared, type TableState } from './compare-table';
import { MOST } from './compare-sight';
import { freeNoteName } from './note-names';
import { onePress, once } from './one-press';
import { DeviceCutter } from './region-cutter';
import { counted } from './repairs';
import { excerpt, titleOf } from './region-note';
import { isFile, Refused } from './store';

export const COMPARE_VIEW = 'image-annotation-compare';
/** What the tab remembers: which regions, and how they are looked at. */
export interface CompareState extends Chosen, Partial<TableState> {}

/** The tab that shows regions beside each other. */
export class CompareView extends ItemView {
  private chosen: Chosen = { regions: [] }; private table?: CompareTable; private looks: Partial<TableState> = {};
  /** The note is being made. A second press must not make another. */
  private isKeeping = false;
  /** The leaf beside this one where notes open, reused while it stays open. */
  private noteLeaf?: WorkspaceLeaf;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: ImageAnnotationPlugin) {
    super(leaf); onePress(this.contentEl);
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.follow(oldPath, file.path)));
    for (const what of ['create', 'delete'] as const) this.registerEvent(this.app.vault.on(what as 'delete', ({ path }) => { if (path === this.chosen.note) { this.leafHeader(); this.table?.news(); } }));
    // A tab that goes behind another one is not told so in any other way.
    this.registerEvent(this.app.workspace.on('layout-change', () => this.table?.resized())); this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.table?.resized()));
    this.registerEvent(this.app.workspace.on('css-change', () => this.table?.resized()));
  }
  getViewType() { return COMPARE_VIEW; }
  getIcon() { return 'columns-2'; }
  getDisplayText() { return this.isKept ? `Compare: ${titleOf(this.chosen.note!)}` : 'Compare regions'; }

  getState(): Record<string, unknown> { return { ...this.chosen, ...(this.table?.state ?? this.looks) }; }
  async setState(state: unknown, result: ViewStateResult) {
    this.chosen = chosenIn(state); this.looks = state ?? {};
    if (this.table) { this.table.set(this.looks); this.table.refresh(); }
    await super.setState(state, result); this.leafHeader();
  }
  override setEphemeralState(state: unknown) { super.setEphemeralState(state); if ((state as { focus?: boolean } | null)?.focus) this.table?.focus(); }
  override onResize() { this.table?.resized(); }
  refresh() { this.table?.news(); }

  async onOpen() {
    const { app, plugin } = this, file = (path: string) => { const found = app.vault.getAbstractFileByPath(path); return isFile(found) ? found : undefined; };
    this.table = new CompareTable(this.contentEl, {
      regions: () => (plugin.isReady ? this.regions() : undefined),
      size: (path) => plugin.imageSize(path),
      words: async (path) => { const note = file(path); return note ? excerpt(await app.vault.cachedRead(note), Infinity) : ''; },
      pixels: (ready) => new CompareParts(plugin.images, new DeviceCutter(), ready),
      openNote: ({ notePath }) => plugin.run(() => this.openBeside(notePath)),
      repair: ({ notePath }) => plugin.openRepair(notePath),
      menu: (region, event) => this.showMenu(region, event),
      add: () => plugin.chooseRegion('Add a region to the comparison', this.refs().map(({ id }) => id), (region) => plugin.run(() => this.add({ id: region.id, note: region.notePath }))),
      keep: { says: () => (this.isKept ? 'Open its note' : 'Keep in a note'), press: () => plugin.run(() => (this.isKept ? this.openBeside(this.chosen.note!) : this.keep())) },
      onState: () => { void app.workspace.requestSaveLayout(); },
    }, this.looks);
  }
  async onClose() { this.table?.end(); this.table = undefined; }

  private get isKept() { const { note } = this.chosen; return note !== undefined && isFile(this.app.vault.getAbstractFileByPath(note)); }
  private refs(): Ref[] { return refsOf(this.app, this.plugin.store, this.chosen); }
  private regions() {
    const { app, plugin: { store } } = this, refs = this.refs(), all = refs.map((ref) => comparedOf(app, store, ref));
    // Also remembered of a note: when the note goes, the regions stay in the tab.
    this.chosen = { ...this.chosen, regions: all.map(({ key, notePath }) => ({ id: key, note: notePath })) };
    return { all: all.slice(0, MOST), total: all.length };
  }
  private changed(chosen: Chosen) { this.chosen = chosen; this.table?.refresh(); this.leafHeader(); void this.app.workspace.requestSaveLayout(); }
  /** The name on the tab, and the one above the view. */
  private leafHeader() { (this.leaf as { updateHeader?(): void }).updateHeader?.(); (this as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText()); }
  private follow(oldPath: string, path: string) { if (this.chosen.note !== oldPath) return; this.chosen = { ...this.chosen, note: path }; this.leafHeader(); void this.app.workspace.requestSaveLayout(); }

  /** One more region: in the tab, and in the note when there is one. */
  private async add(ref: Ref) {
    const { chosen, plugin } = this;
    if (this.refs().some(({ id }) => id === ref.id)) return;
    if (this.refs().length >= MOST) throw new Refused(`${MOST} regions can be beside each other. Take one away first.`);
    if (!this.isKept) { this.changed({ regions: [...chosen.regions, ref] }); return; }
    if (chosen.without?.includes(ref.id)) { this.changed({ ...chosen, without: chosen.without.filter((id) => id !== ref.id) }); return; }
    const region = plugin.store.getRegion(ref.id), note = this.app.vault.getAbstractFileByPath(chosen.note!);
    // The tab shows it when Obsidian has read the note.
    if (region && isFile(note)) { this.table?.expect(); await plugin.addAtEnd(region, note); }
  }
  private takeAway({ key }: Compared) {
    const { chosen } = this;
    this.changed(this.isKept ? { ...chosen, without: [...chosen.without ?? [], key] } : { regions: chosen.regions.filter(({ id }) => id !== key) });
  }
  private shift({ key }: Compared, by: number) {
    const regions = [...this.chosen.regions], at = regions.findIndex(({ id }) => id === key), [one] = regions.splice(at, 1);
    regions.splice(at + by, 0, one); this.changed({ regions });
  }

  /** Writes a note that embeds the regions, where Obsidian puts new notes. From then on, the tab shows what that note shows. */
  private async keep() {
    if (this.isKeeping) return;
    const { app, plugin: { store } } = this, refs = this.refs(), /* A region that cannot be read has a note too, and an embed needs no more. */ regions = refs.flatMap(({ id, note }) => store.getRegion(id) ?? store.regionAt(note) ?? (isFile(app.vault.getAbstractFileByPath(note)) ? { notePath: note } : [])), left = refs.length - regions.length;
    if (!regions.length) throw new Refused('there is no region to keep.');
    this.isKeeping = true;
    try {
      const { path } = app.fileManager.getNewFileParent(''), at = (name: string) => (path && path !== '/' ? `${path}/${name}.md` : `${name}.md`), notePath = at(freeNoteName(app, nameFor(regions.map(({ notePath: from }) => titleOf(from)))));
      await app.vault.create(notePath, noteOf(regions.map((region) => this.plugin.embedText(region, notePath))));
      // The regions that cannot be shown now stay in the tab until it reads the note.
      this.changed({ regions: this.chosen.regions, note: notePath });
      new Notice(`“${titleOf(notePath)}” keeps this comparison. Write in it what you see.${left ? ` ${counted(left, 'region')} ${left === 1 ? 'is' : 'are'} not in it, because the ${left === 1 ? 'note is' : 'notes are'} not in the vault any more.` : ''}`);
      if (!Platform.isPhone) await this.openBeside(notePath, true);
    } finally { this.isKeeping = false; }
  }
  /** Opens a note in a split beside the images, so that a person can look and write at the same time. A phone has no room for that. */
  private async openBeside(path: string, atEnd = false) {
    const { workspace, vault } = this.app, file = vault.getAbstractFileByPath(path);
    if (!isFile(file)) throw new Error(`The note “${path}” is not in the vault.`);
    if (Platform.isPhone) { await workspace.getLeaf('tab').openFile(file); return; }
    if (!this.noteLeaf || !workspace.getLeavesOfType('markdown').includes(this.noteLeaf)) this.noteLeaf = workspace.createLeafBySplit(this.leaf, 'vertical');
    await this.noteLeaf.openFile(file, atEnd ? { eState: { line: (await vault.cachedRead(file)).split('\n').length - 1 } } : {});
    workspace.setActiveLeaf(this.noteLeaf, { focus: true });
  }

  private showMenu(region: Compared, event: MouseEvent) {
    const { plugin, isKept, chosen: { regions } } = this, { key, notePath, problem, isGone } = region, menu = new Menu(), at = regions.findIndex(({ id }) => id === key);
    const add = (title: string, icon: string, act: () => void) => menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick((press) => once(press, act)));
    if (problem === undefined) add('Open in editor', 'scan', () => plugin.openRegion(key)); else if (!isGone) add('Repair…', 'wrench', () => plugin.openRepair(notePath));
    if (!isGone) add('Open note', 'file-text', () => plugin.run(() => this.openBeside(notePath)));
    // A note has its own order.
    if (!isKept) { menu.addSeparator(); if (at > 0) add('Move back', 'arrow-left', () => this.shift(region, -1)); if (at < regions.length - 1) add('Move forward', 'arrow-right', () => this.shift(region, 1)); }
    menu.addSeparator(); add('Take away', 'x', () => this.takeAway(region));
    if (event.detail || event.type === 'contextmenu') menu.showAtMouseEvent(event); else { const { left, bottom } = (event.target as Element).getBoundingClientRect(); menu.showAtPosition({ x: left, y: bottom }); }
  }
}
