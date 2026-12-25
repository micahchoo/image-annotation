import { getAllTags, ItemView, Menu, Notice, Platform, Scope, type App, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import type ImageAnnotationPlugin from './main';
import { followed, wordFor, type Choice, type Entry, type Limit } from './browse-list';
import { onePress, once } from './one-press';
import { OnePressPicker } from './one-press-picker';
import { DeviceCutter } from './region-cutter';
import { RegionCrops } from './region-crops';
import { excerpt, titleOf } from './region-note';
import { RegionWall, type WallState } from './region-wall';
import { isFile } from './store';

export const BROWSE_VIEW = 'image-annotation-regions';

const KINDS = { image: 'Image: ', note: 'Note: ', tag: '' };
class LimitPicker extends OnePressPicker<Choice> {
  constructor(app: App, private readonly choices: Choice[], private readonly choose: (limit: Limit) => void) { super(app); this.setPlaceholder('Show only one tag, image or source note'); }
  getItems() { return this.choices; }
  getItemText({ limit, count, name }: Choice) { return `${KINDS[limit.kind]}${name} (${count})`; }
  onChooseItem({ limit }: Choice) { this.choose(limit); }
}

/** The tab that shows every region as its crop, for a person who knows what it looks like and not what it is called. */
export class BrowseView extends ItemView {
  private wall?: RegionWall; private given?: Partial<WallState>;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: ImageAnnotationPlugin) {
    super(leaf); onePress(this.contentEl);
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { this.wall?.renamed(oldPath, file.path); if (!this.wall && this.given?.limits) this.given = { ...this.given, limits: followed(this.given.limits, oldPath, file.path) }; }));
    this.scope = new Scope(this.app.scope);
    this.scope.register(['Mod'], 'f', () => { this.wall?.search(); return false; });
  }
  getViewType() { return BROWSE_VIEW; }
  getIcon() { return 'layout-grid'; }
  getDisplayText() { return 'Image regions'; }

  getState(): Record<string, unknown> { return { ...(this.wall?.state ?? this.given) }; }
  async setState(state: unknown, result: ViewStateResult) { const given = (state ?? {}) as Partial<WallState>; if (this.wall) this.wall.set(given); else this.given = given; await super.setState(state, result); }
  override setEphemeralState(state: unknown) { super.setEphemeralState(state); if ((state as { focus?: boolean } | null)?.focus) this.wall?.focus(); }
  override onResize() { this.wall?.resized(); }
  refresh() { this.wall?.refresh(); }
  /** The owner ran the command: on a computer a name can be typed at once, as in the list that was here before. */
  begin(isPicking = false) { if (isPicking) this.wall?.pick(); if (Platform.isPhone) this.wall?.focus(); else this.wall?.search(); }

  async onOpen() {
    const { app, plugin } = this, { store } = plugin, file = (path: string) => { const found = app.vault.getAbstractFileByPath(path); return isFile(found) ? found : undefined; };
    this.wall = new RegionWall(this.contentEl, {
      entries: () => (plugin.isReady ? this.entries() : undefined),
      noteAt: (path) => { const note = file(path); return note && { mtime: note.stat.mtime, read: async () => excerpt(await app.vault.cachedRead(note), Infinity) }; },
      crops: (rest, ready) => new RegionCrops(plugin.images, new DeviceCutter(), rest, ready),
      open: (entry) => { if (entry.fault) plugin.openRepair(entry.notePath); else plugin.openRegion(entry.id); },
      menu: (entry, event, limit, pick) => this.showMenu(entry, event, limit, pick),
      openGroup: ({ kind, of }) => plugin.run(async () => { if (kind === 'image') await plugin.showEditor({ path: of! }); else await app.workspace.openLinkText(of!, '', 'tab'); }),
      choose: (limits, chosen) => { if (limits.length) new LimitPicker(app, limits, chosen).open(); else new Notice('These regions have the same tags, image and source note, so there is nothing to choose.'); },
      compare: (paths) => plugin.run(() => plugin.compare({ regions: paths.flatMap((path) => { const region = store.regionAt(path); return region ? [{ id: region.id, note: path }] : []; }) })),
      isChanged: (path) => !!plugin.pictureWord(path),
      begin: () => plugin.chooseImage(),
      onState: () => { void app.workspace.requestSaveLayout(); },
      isPhone: Platform.isPhone,
    }, this.given);
    this.registerEvent(app.workspace.on('css-change', () => this.wall?.resized()));
    store.findHidden().then((isNew) => { if (isNew) this.refresh(); }, () => undefined);
  }
  async onClose() { this.wall?.end(); this.wall = undefined; }

  private entries(): Entry[] {
    const { app, plugin: { store } } = this, tagsOf = (path: string) => { const note = app.vault.getAbstractFileByPath(path), cache = isFile(note) ? app.metadataCache.getFileCache(note) : null; return [...new Set(cache ? getAllTags(cache) ?? [] : [])]; };
    const broken = store.brokenRegions(), away = new Set(broken.map(({ notePath }) => notePath));
    return [
      ...store.allRegions().filter(({ notePath }) => !away.has(notePath)).map(({ id, title, notePath, geometry, source }): Entry => ({ id, title, notePath, geometry, image: source.path, ...(source.articlePath ? { article: source.articlePath } : {}), tags: tagsOf(notePath) })),
      ...broken.map(({ id, notePath, imagePath, fault, problem }): Entry => ({ id, title: titleOf(notePath), notePath, ...(imagePath ? { image: imagePath } : {}), fault, problem, tags: tagsOf(notePath) })),
    ];
  }

  private showMenu(entry: Entry, event: MouseEvent, limit: (to: Limit) => void, pick: () => void) {
    const { plugin, app } = this, { notePath, id, image, article, tags, fault } = entry, menu = new Menu(), region = fault ? undefined : plugin.store.getRegion(id), target = plugin.insertTarget();
    const add = (title: string, icon: string, act: () => void) => menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick((press) => once(press, act)));
    if (fault) add('Repair…', 'wrench', () => plugin.openRepair(notePath)); else add('Open in editor', 'scan', () => plugin.openRegion(id));
    if (fault !== 'hidden') add('Open note', 'file-text', () => plugin.run(() => app.workspace.openLinkText(notePath, '', 'tab')));
    if (!fault && plugin.pictureWord(notePath)) add('Look at the changed picture…', 'image', () => plugin.openRepair(notePath));
    if (region) {
      add('Select to compare', 'columns-2', pick);
      if (target) add(`Insert in ${target}`, 'text-cursor-input', () => plugin.run(() => plugin.insertRegion(plugin.store.current(region) ?? region)));
      add('Insert in…', 'file-input', () => plugin.insertRegionElsewhere(region));
    }
    menu.addSeparator();
    const only = (to: Limit, icon: string) => add(`Show only ${wordFor(to)}`, icon, () => limit(to));
    if (image) only({ kind: 'image', value: image }, 'image'); if (article) only({ kind: 'note', value: article }, 'file-text'); for (const tag of tags) only({ kind: 'tag', value: tag }, 'tag');
    menu.showAtMouseEvent(event);
  }
}
