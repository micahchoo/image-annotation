import type { App, FuzzyMatch } from 'obsidian';
import { shortNamesOf } from './browse-list';
import { OnePressPicker } from './one-press-picker';
import type { NoCrop, Wanted } from './region-crops';
import type { Region } from './types';

/** Where the crops come from. */
export interface Crops { at(wanted: Wanted): Blob | NoCrop | undefined; want(wanted: Wanted[]): void; end(): void }

/** A list of regions to choose from, each with its crop: a name such as “Untitled region 12” tells nobody which one it is. */
export class RegionPicker extends OnePressPicker<Region> {
  private readonly names: Map<string, string>; private readonly crops: Crops; private rows: Array<{ box: HTMLElement; wanted: Wanted }> = []; private readonly urls = new Map<Blob, string>(); private frame?: number;

  constructor(app: App, private readonly regions: Region[], crops: (ready: () => void) => Crops, private readonly choose: (region: Region) => void, placeholder: string) {
    super(app); this.names = shortNamesOf(regions.map(({ source }) => source.articlePath ?? source.path)); this.setPlaceholder(placeholder); this.crops = crops(() => this.draw()); this.modalEl.addClass('ia-picker');
  }
  getItems() { return this.regions; }
  getItemText({ title, source }: Region) { return `${title} · ${this.names.get(source.articlePath ?? source.path)}`; }
  onChooseItem(region: Region) { this.close(); window.setTimeout(() => this.choose(region), 0); }
  override renderSuggestion(match: FuzzyMatch<Region>, el: HTMLElement) {
    const { item: { source: { path }, geometry } } = match;
    el.addClass('ia-picker__row'); this.rows.push({ box: el.createDiv({ cls: 'ia-picker__crop' }), wanted: { path, geometry } }); super.renderSuggestion(match, el.createDiv());
    // Obsidian makes all rows again at each letter. They are in the page in the next frame.
    this.frame ??= window.requestAnimationFrame(() => { this.frame = undefined; this.rows = this.rows.filter(({ box }) => box.isConnected); this.crops.want(this.rows.map(({ wanted }) => wanted)); this.draw(); });
  }
  private draw() {
    for (const { box, wanted } of this.rows) {
      const crop = box.childElementCount ? undefined : this.crops.at(wanted);
      if (!(crop instanceof Blob)) continue;
      const url = this.urls.get(crop) ?? URL.createObjectURL(crop); this.urls.set(crop, url); box.createEl('img', { attr: { alt: '', src: url, draggable: 'false' } });
    }
  }
  override onClose() { super.onClose(); if (this.frame !== undefined) window.cancelAnimationFrame(this.frame); this.crops.end(); this.rows = []; for (const url of this.urls.values()) URL.revokeObjectURL(url); this.urls.clear(); }
}
