import { setIcon } from 'obsidian';
import { browse, followed, limitsIn, lineOf, linesIn, nameOf, ORDERS, isSameLimit, shortNamesOf, stepOn, wallOf, withLimit, wordFor, type Choice, type Entry, type Found, type Group, type Limit, type Order, type Wall, type Wish } from './browse-list';
import { MOST } from './compare-sight';
import { counted } from './repairs';
import type { NoCrop, Wanted } from './region-crops';

/** What the tab remembers: what was asked for, and the region that was at the top. */
export interface WallState extends Wish { at?: string }
/** Where the crops come from. */
export interface CropSource { at(wanted: Wanted): Blob | NoCrop | undefined; want(wanted: Wanted[]): void; end(): void }
export interface WallOptions {
  /** Every region, also those that cannot be shown. Undefined while they are not read. */
  entries(): Entry[] | undefined;
  /** What is written in a note, and when that changed. Undefined when the note is not there. */
  noteAt(notePath: string): { mtime: number; read(): Promise<string> } | undefined;
  /** `rest` gives the regions of an image that are on the wall; `ready` is told when a crop can be drawn. */
  crops(rest: (path: string) => Wanted[], ready: () => void): CropSource;
  /** A press on a region: shows it large, or leads to its repair. */
  open(entry: Entry): void;
  /** `pick` begins to select regions, with this one. */
  menu(entry: Entry, event: MouseEvent, limit: (to: Limit) => void, pick: () => void): void;
  /** Shows the regions of these notes beside each other. */
  compare(notePaths: string[]): void;
  /** The heading of a group: opens its image or its note. */
  openGroup(group: Group): void;
  /** Lets the owner choose what to limit the wall to. */
  choose(limits: Choice[], chosen: (limit: Limit) => void): void;
  /** What to say of a region whose picture changed under it. */
  isChanged(notePath: string): boolean;
  /** There are no regions at all. */
  begin(): void;
  /** What the tab remembers is another thing now. */
  onState(): void;
  /** How large things are drawn. */
  measure?(probe: HTMLElement, scroller: HTMLElement): Sizes;
  /** A phone: a field that takes the focus brings a keyboard over half of the screen. */
  isPhone: boolean;
}
export interface Sizes { columns: number; row: number; heading: number; height: number }

/** Milliseconds of rest after a letter, before a search, and after news, before the wall is drawn again. */
const TYPED = 120, NEWS = 150;
/** Milliseconds in which a pointer does nothing after the wall changed by itself: what was under it may be another region now. */
const STILL = 500;
/** Notes that are read at once. */
const READS = 40;
const NO_CROP: Record<NoCrop, string> = { damaged: 'The image cannot be opened', large: 'Too large to show on this device' };

let named = 0;
const isWanted = (entry: Entry): entry is Entry & { image: string; geometry: NonNullable<Entry['geometry']> } => !entry.fault && !!entry.image && !!entry.geometry;
const wantedOf = (entry: Entry): Wanted[] => (isWanted(entry) ? [{ path: entry.image, geometry: entry.geometry }] : []);

/** The sizes from the styles: a card and a heading that nobody sees stand in the wall for this. */
function measured(probe: HTMLElement, scroller: HTMLElement): Sizes {
  const [card, heading] = Array.from(probe.children) as HTMLElement[], gap = parseFloat(getComputedStyle(probe).columnGap) || 0, wide = card.offsetWidth + gap;
  return { columns: Math.max(1, Math.floor((probe.clientWidth + gap) / wide)), row: card.offsetHeight + (parseFloat(getComputedStyle(card).marginBottom) || 0), heading: heading.offsetHeight, height: scroller.clientHeight };
}

/**
 * Every region as a crop, on one wall that a person looks over. Only the lines in view are in the page, so that thousands
 * of regions cost as much as a screen of them. What the owner looks at stays where it is when something comes or goes.
 */
export class RegionWall {
  private readonly input: HTMLInputElement; private readonly order: HTMLSelectElement; private readonly filter: HTMLElement; private readonly chips: HTMLElement; private readonly status: HTMLElement;
  private readonly scroller: HTMLElement; private readonly probe: HTMLElement; private readonly canvas: HTMLElement; private readonly rows: HTMLElement; private readonly nothing: HTMLElement;
  private readonly crops: CropSource;
  private limits: Limit[] = []; private words = '';
  private groups: Group[] = []; private wall: Wall = { lines: [], height: 0, count: 0 }; private sizes: Sizes = { columns: 1, row: 1, heading: 1, height: 0 };
  /** All regions of the wall in order, and the place of each. */
  private all: Found[] = []; private places = new Map<string, number>();
  /** The cards in the page, by note, and the crop that each shows. */
  private cards = new Map<string, Card>(); private headings = new Map<Group, HTMLElement>();
  /** The region that the keys go on from. */
  private current?: string;
  /** The notes of the regions that the owner selects to compare, in the order of the presses. Undefined while a press opens a region. */
  private picked?: string[]; private readonly picker: HTMLElement; private readonly pickButton: HTMLElement;
  private readonly pickSays: HTMLElement; private readonly compareButton: HTMLButtonElement;
  private texts = new Map<string, { mtime: number; text: string }>();
  /** What the cards call the images and the source notes. */
  private names = new Map<string, string>();
  /** Where to be once the regions are read and the tab has a size. */
  private seek?: { notePath: string; below: number };
  /** The regions, or what is asked for, changed since the wall was drawn. `isAsked`: by the owner, so it begins at its top. */
  private isStale = true; private isAsked = false; private said = ''; private reading?: Promise<boolean>;
  /** Where the wall was scrolled to when it was seen last. */
  private top = 0;
  private movedAt = -STILL; private isEnded = false; private newsAt?: number; private typedAt?: number; private frame?: number;

  constructor(private readonly root: HTMLElement, private readonly options: WallOptions, state?: Partial<WallState>) {
    root.empty(); root.addClass('ia-wall');
    const bar = root.createDiv({ cls: 'ia-wall__bar' });
    this.input = bar.createEl('input', { cls: 'ia-wall__search', attr: { type: 'search', placeholder: 'Search names, notes, images and tags', 'aria-label': 'Search the regions', spellcheck: 'false', enterkeyhint: 'search' } });
    this.order = bar.createEl('select', { cls: 'dropdown ia-wall__order', attr: { 'aria-label': 'Order' } });
    for (const [value, text] of Object.entries(ORDERS)) this.order.createEl('option', { value, text });
    this.filter = bar.createEl('button', { cls: 'ia-wall__filter', text: 'Filter…', attr: { dir: 'auto' } });
    this.pickButton = bar.createEl('button', { cls: 'ia-wall__select', text: 'Select', attr: { 'aria-pressed': 'false' } });
    this.chips = bar.createDiv({ cls: 'ia-wall__chips' });
    this.status = bar.createDiv({ cls: 'ia-wall__status', attr: { role: 'status', 'aria-live': 'polite', dir: 'auto', id: `ia-wall-${++named}` } });
    // Named by the line that counts the regions. A label would show as a tooltip over all of the wall.
    this.scroller = root.createDiv({ cls: 'ia-wall__scroller', attr: { tabindex: '-1', role: 'group', 'aria-labelledby': this.status.id } });
    this.probe = this.scroller.createDiv({ cls: 'ia-wall__probe ia-wall__rows', attr: { 'aria-hidden': 'true' } });
    new Card(this.probe, true); this.probe.createDiv({ cls: 'ia-wall__heading', text: 'A' });
    this.nothing = this.scroller.createDiv({ cls: 'ia-wall__nothing' }); this.nothing.hide();
    this.canvas = this.scroller.createDiv({ cls: 'ia-wall__canvas' }); this.rows = this.canvas.createDiv({ cls: 'ia-wall__rows' });
    // Under the wall, so that nothing on it moves when this comes.
    this.picker = root.createDiv({ cls: 'ia-wall__picker' }); this.compareButton = this.picker.createEl('button', { cls: 'mod-cta', text: 'Compare' }); this.picker.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.stopPicking());
    // Behind the buttons: its words change their length, and at the other end is the status bar of Obsidian.
    this.pickSays = this.picker.createDiv({ cls: 'ia-wall__picked', attr: { role: 'status', 'aria-live': 'polite', dir: 'auto' } }); this.picker.hide();
    this.crops = options.crops((path) => this.all.flatMap(({ entry }) => (entry.image === path ? wantedOf(entry) : [])), () => this.soon());
    this.take(state); this.listen();
    this.draw();
  }

  get state(): WallState { const at = this.anchor()?.notePath ?? this.seek?.notePath; return { words: this.words, order: this.order.value as Order, limits: this.limits, ...(at ? { at } : {}) }; }
  /** Asks for something else, as the tab remembers it. */
  set(state: Partial<WallState>) { this.take(state); this.isStale = true; this.draw(); }
  private take({ words, order, limits, at }: Partial<WallState> = {}) {
    const isLimit = (limit: Partial<Limit> | undefined): limit is Limit => !!limit && ['image', 'note', 'tag'].includes(limit.kind!) && typeof limit.value === 'string';
    this.words = this.input.value = typeof words === 'string' ? words : ''; this.order.value = order && Object.hasOwn(ORDERS, order) ? order : 'new'; this.limits = Array.isArray(limits) ? limits.filter(isLimit).map(({ kind, value }) => ({ kind, value })) : [];
    this.seek = typeof at === 'string' ? { notePath: at, below: 0 } : undefined;
  }

  private listen() {
    const { input, scroller, rows } = this;
    input.addEventListener('input', () => { window.clearTimeout(this.typedAt); this.typedAt = window.setTimeout(() => this.ask(), TYPED); });
    // The notes are read before the first letter needs them.
    input.addEventListener('focus', () => void this.read());
    input.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); void this.openFirst(); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); this.focusOn(0); }
      else if (event.key === 'Escape' && input.value) { event.preventDefault(); event.stopPropagation(); input.value = ''; this.ask(); }
    });
    this.order.addEventListener('change', () => this.afresh());
    this.filter.addEventListener('click', () => this.options.choose(limitsIn(this.all).filter(({ limit }) => !this.limits.some((held) => isSameLimit(held, limit))), (limit) => this.limit(limit)));
    this.root.addEventListener('keydown', (event) => { if (event.key === 'Escape' && this.picked && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); this.stopPicking(); } });
    this.pickButton.addEventListener('click', () => { if (this.picked) this.stopPicking(); else this.pick(); });
    this.compareButton.addEventListener('click', () => { const { picked = [] } = this; if (picked.length < 2) return; this.stopPicking(); this.options.compare(picked); });
    scroller.addEventListener('scroll', () => { if (!this.isSeen) return; this.soon(); this.options.onState(); }, { passive: true });
    rows.addEventListener('click', (event) => {
      const found = this.under(event);
      if (!found) return;
      // A click made by a key has no detail. The focus moves only with the owner, so a key is safe.
      if (event.detail && performance.now() - this.movedAt < STILL) return;
      this.current = found.entry.notePath; this.stops();
      if (this.picked || event.ctrlKey || event.metaKey) this.pick(found.entry); else this.options.open(found.entry);
    });
    rows.addEventListener('contextmenu', (event) => {
      const found = this.under(event);
      if (!found) return;
      event.preventDefault(); this.current = found.entry.notePath; this.stops(); this.options.menu(found.entry, event, (limit) => this.limit(limit), () => { if (!this.picked?.includes(found.entry.notePath)) this.pick(found.entry); });
    });
    rows.addEventListener('focusin', (event) => { const found = this.under(event); if (found) { this.current = found.entry.notePath; this.stops(); } });
    scroller.addEventListener('keydown', (event) => this.key(event));
  }
  private under(event: Event): Found | undefined { const card = (event.target as Element).closest<HTMLElement>('.ia-wall__card'), at = card?.dataset.note === undefined ? undefined : this.places.get(card.dataset.note); return at === undefined ? undefined : this.all[at]; }

  // Regions to compare ------------------------------------------------------

  /** From now on a press selects. With a region, that one is selected, or left out again. */
  pick(entry?: Entry) {
    this.picked ??= []; let says: string | undefined;
    if (entry) {
      const at = this.picked.indexOf(entry.notePath);
      if (at >= 0) this.picked.splice(at, 1); else if (!isWanted(entry)) says = `“${entry.title}” cannot be shown, so it cannot be compared.`; else if (this.picked.length >= MOST) says = `${MOST} regions can be compared at a time.`; else this.picked.push(entry.notePath);
    }
    this.drawPicked(says);
  }
  private stopPicking() { const had = this.picker.contains(this.root.ownerDocument.activeElement); this.picked = undefined; this.drawPicked(); if (had) this.pickButton.focus({ preventScroll: true }); }
  private drawPicked(says?: string) {
    const { picked } = this, count = picked?.length ?? 0;
    this.picker.toggle(!!picked); this.root.toggleClass('is-picking', !!picked); this.pickButton.setAttribute('aria-pressed', String(!!picked)); this.pickButton.toggleClass('is-active', !!picked);
    this.pickSays.setText(says ?? (count ? `${counted(count, 'region')} selected` : 'Select the regions to compare')); this.compareButton.disabled = count < 2;
    // The bar takes some of the height.
    this.sizes = this.measure(); this.show();
  }
  /** A note, an image or a source note has another path now. */
  renamed(oldPath: string, path: string) {
    this.picked = this.picked?.map((held) => (held === oldPath ? path : held)); if (this.current === oldPath) this.current = path;
    if (!this.limits.some(({ kind, value }) => kind !== 'tag' && value === oldPath)) return;
    this.limits = followed(this.limits, oldPath, path); this.options.onState(); this.refresh();
  }

  // What is on the wall -----------------------------------------------------

  /** The owner typed. */
  private ask() { window.clearTimeout(this.typedAt); this.typedAt = undefined; if (this.input.value !== this.words) { this.words = this.input.value; this.afresh(); } }
  /** The owner asked for something else: it begins at its top. */
  private afresh() { this.seek = this.current = undefined; this.isStale = this.isAsked = true; this.options.onState(); this.draw(); }
  private limit(limit: Limit) { this.limits = withLimit(this.limits, limit); this.afresh(); this.focus(); }
  /** Enter in the field: the first region that has the words, also when they were typed just now. */
  private async openFirst() {
    this.ask(); const { words } = this;
    // A region that has them in its name is certain. Else the notes are read first.
    if (!this.all.length || this.all[0].says !== undefined) await this.read();
    if (!this.isEnded && words === this.words && words === this.input.value && this.all.length) { const [{ entry }] = this.all; this.current = entry.notePath; if (this.picked) this.pick(entry); else this.options.open(entry); }
  }

  /** Something changed in the vault. Many changes at once are one drawing. */
  refresh() { this.isStale = true; window.clearTimeout(this.newsAt); this.newsAt = window.setTimeout(() => this.draw(), NEWS); }
  /** The tab has another size, or it is seen again. */
  resized() { this.draw(); }

  /** Draws what was asked for. */
  private draw(): void {
    // A tab that is not seen has no size. It is drawn when it gets one.
    if (this.isEnded || !this.isSeen) return;
    let isFewer = false; const { isAsked } = this, anchor = isAsked ? undefined : this.seek ?? this.anchor(), before = this.all;
    const entries = this.isStale ? this.options.entries() : undefined;
    if (this.isStale && !entries) { this.status.setText('Reading the regions…'); return; }
    if (entries) {
      if (this.words.trim()) void this.read(entries);
      this.names = new Map([...shortNamesOf(entries.flatMap(({ image }) => image ?? [])), ...shortNamesOf(entries.flatMap(({ article }) => article ?? []))]);
      this.isStale = false; this.groups = browse(entries, this.wish, (path) => this.texts.get(path)?.text ?? '');
      this.all = this.groups.flatMap(({ found }) => found); this.places = new Map(this.all.map(({ entry }, at) => [entry.notePath, at]));
      if (this.picked) { const there = new Set(entries.filter(isWanted).map(({ notePath }) => notePath)), left = this.picked.filter((path) => there.has(path)); isFewer = left.length < this.picked.length; this.picked = left; }
      this.say(entries.length);
      if (!isAsked && before.some(({ entry }, at) => this.all[at]?.entry.notePath !== entry.notePath)) this.movedAt = performance.now();
    }
    // Now, because what stands above the wall can be higher than before.
    this.sizes = this.measure(); this.rows.style.setProperty('--ia-columns', String(this.sizes.columns));
    this.wall = wallOf(this.groups, this.sizes.columns, this.sizes); this.canvas.style.height = `${this.wall.height}px`; this.seek = undefined; this.isAsked = false;
    const kept = anchor && this.stillThere(anchor.notePath, before);
    if (isAsked) this.scroller.scrollTop = 0; else if (anchor && kept !== undefined) this.scroller.scrollTop = lineOf(this.wall, kept)!.top - anchor.below;
    if (isFewer) this.drawPicked(); else this.show();
  }
  private measure() { return (this.options.measure ?? measured)(this.probe, this.scroller); }
  /** A tab behind another one has no size, and says that it is scrolled to its top. */
  private get isSeen() { return this.measure().height > 0; }
  private get wish(): Wish { return { words: this.words, order: this.order.value as Order, limits: this.limits }; }
  /** The place now of a region that was on the wall, or of the next one that is still there. */
  private stillThere(notePath: string, before: Found[]): number | undefined {
    const from = before.findIndex(({ entry }) => entry.notePath === notePath);
    return this.places.get(notePath) ?? (from < 0 ? undefined : before.slice(from).map(({ entry }) => this.places.get(entry.notePath)).find((place) => place !== undefined));
  }
  /** The first region that is wholly in view, and how far it is under the top. Undefined at the top, where the newest stay in view. */
  private anchor(): { notePath: string; below: number } | undefined {
    const scrollTop = this.isSeen ? this.scroller.scrollTop : this.top, line = scrollTop > 0 ? this.wall.lines.find(({ top, found }) => found && top >= scrollTop) ?? this.wall.lines.at(-1) : undefined;
    return line?.found ? { notePath: line.found[0].entry.notePath, below: line.top - scrollTop } : undefined;
  }

  /**
   * Reads what is written in the notes that were not read, or that changed. Names are searched at once and do not wait for this:
   * what only a text holds comes after them, so it moves nothing that is there. True when there was something to read.
   */
  private read(entries = this.options.entries() ?? []): Promise<boolean> {
    if (this.reading) return this.reading;
    const waits = entries.flatMap(({ notePath }) => { const note = this.options.noteAt(notePath); return note && this.texts.get(notePath)?.mtime !== note.mtime ? [{ notePath, note }] : []; });
    if (!waits.length) return Promise.resolve(false);
    return this.reading = (async () => {
      for (let at = 0; at < waits.length && !this.isEnded; at += READS) await Promise.all(waits.slice(at, at + READS).map(async ({ notePath, note }) => { this.texts.set(notePath, { mtime: note.mtime, text: await note.read().catch(() => '') }); }));
      this.reading = undefined;
      if (this.words.trim()) { this.isStale = true; this.draw(); }
      return true;
    })();
  }

  private say(total: number) {
    const { all, limits, words, nothing } = this, isPart = limits.length > 0 || !!words.trim(), away = all.filter(({ entry }) => entry.fault).length;
    this.status.setText(!total ? '' : `${isPart ? `${all.length} of ${counted(total, 'region')}` : counted(total, 'region')}${away ? `. ${away} cannot be shown` : ''}${this.reading ? '. Reading the notes…' : ''}`);
    // A button that is made again while it is pressed gets no click.
    const said = JSON.stringify([limits, all.length > 0, total > 0]); if (said === this.said) return; this.said = said;
    const had = this.chips.contains(this.chips.ownerDocument.activeElement); this.chips.empty(); this.chips.toggle(limits.length > 0);
    for (const limit of limits) {
      const chip = this.chips.createEl('button', { cls: 'ia-wall__chip', attr: { 'aria-label': `Remove the filter ${wordFor(limit)}` } });
      setIcon(chip.createSpan({ cls: 'ia-wall__chip-icon' }), { image: 'image', note: 'file-text', tag: 'tag' }[limit.kind]); chip.createSpan({ cls: 'ia-wall__chip-text', text: wordFor(limit) }); setIcon(chip.createSpan({ cls: 'ia-wall__chip-icon' }), 'x');
      chip.addEventListener('click', () => { this.limits = this.limits.filter((held) => held !== limit); this.afresh(); });
    }
    if (had) (this.chips.querySelector<HTMLElement>('button') ?? this.filter).focus({ preventScroll: true });
    nothing.empty(); nothing.toggle(!all.length);
    if (all.length) return;
    nothing.createEl('p', { text: total ? 'No region fits what you asked for.' : 'There are no regions yet. Mark a part of an image, and it shows here.' });
    const button = nothing.createEl('button', { text: total ? 'Show all regions' : 'Annotate an image' });
    button.addEventListener('click', () => { if (!total) { this.options.begin(); return; } this.limits = []; this.words = this.input.value = ''; this.afresh(); this.focus(); });
  }

  // What is in the page -----------------------------------------------------

  /** Draws what is in view once in the next frame. */
  private soon() { this.frame ??= window.requestAnimationFrame(() => { this.frame = undefined; this.show(); }); }
  private show() {
    if (this.isEnded || !this.isSeen) return;
    const { scroller, wall, rows, crops } = this, { height } = this.sizes, top = this.top = scroller.scrollTop, room = height / 2, [from, to] = linesIn(wall, top - room, top + height + room), lines = wall.lines.slice(from, to), nodes: HTMLElement[] = [], cards = new Map<string, Card>(), headings = new Map<Group, HTMLElement>();
    for (const line of lines) {
      if (line.group) { const heading = this.headings.get(line.group) ?? this.heading(line.group); headings.set(line.group, heading); nodes.push(heading); }
      line.found?.forEach((found, column) => { const { notePath } = found.entry, card = this.cards.get(notePath) ?? new Card(); cards.set(notePath, card); this.fill(card, found, line.first + column); nodes.push(card.el); });
    }
    const active = rows.ownerDocument.activeElement, had = rows.contains(active);
    for (const [path, card] of this.cards) if (cards.get(path) !== card) { card.end(); card.el.remove(); }
    for (const [group, heading] of this.headings) if (headings.get(group) !== heading) heading.remove();
    this.cards = cards; this.headings = headings;
    // Moved only when it is not in its place: a card that is moved loses the focus.
    nodes.forEach((node, at) => { if (rows.children[at] !== node) rows.insertBefore(node, rows.children[at] ?? null); });
    rows.style.top = `${lines[0]?.top ?? 0}px`; this.stops();
    if (had && !rows.contains(rows.ownerDocument.activeElement)) (rows.contains(active) ? active as HTMLElement : scroller).focus({ preventScroll: true });
    const isSeen = (line: typeof lines[number]) => line.top < top + height && line.top + this.sizes.row > top, ask = (part: typeof lines) => part.flatMap(({ found = [] }) => found.flatMap(({ entry }) => wantedOf(entry)));
    crops.want([...ask(lines.filter(isSeen)), ...ask(lines.filter((line) => !isSeen(line)))]);
  }
  private heading(group: Group): HTMLElement {
    const el = createEl('h3', { cls: 'ia-wall__heading' });
    if (group.of) el.createEl('button', { text: group.title, attr: { 'aria-label': `Open the ${group.kind} ${group.title}` } }).addEventListener('click', () => this.options.openGroup(group)); else el.createSpan({ text: group.title });
    el.createSpan({ cls: 'ia-wall__count', text: String(group.found.length) }); return el;
  }
  private fill(card: Card, { entry, says }: Found, place: number) {
    const { image, article, title, fault, problem, notePath } = entry, isChanged = !fault && this.options.isChanged(notePath), [wanted] = wantedOf(entry), crop = wanted && this.crops.at(wanted), none = fault ? fault === 'image' ? 'The image is missing' : 'Cannot be shown' : typeof crop === 'string' ? NO_CROP[crop] : undefined;
    const from = this.order.value === 'image' ? article && this.names.get(article) : image && this.names.get(image);
    card.el.dataset.note = notePath; card.el.toggleClass('is-broken', !!fault); card.pick(this.picked && this.picked.indexOf(notePath) + 1);
    card.fill({ title, sub: says ?? (isChanged ? 'The picture changed' : from ?? ''), says: [title, image && `on ${this.names.get(image) ?? nameOf(image)}`, problem ?? none, isChanged && 'the picture changed under it'].filter(Boolean).join(', '), place: `${place + 1} of ${this.all.length}`, none, isBroken: !!fault, crop: crop instanceof Blob ? crop : undefined });
  }

  // Keys --------------------------------------------------------------------

  /** The wall is one stop of the Tab key: the region that the keys go on from, or the first in view. */
  private stops() { const stop = this.current !== undefined && this.cards.has(this.current) ? this.current : this.anchor()?.notePath ?? this.all[0]?.entry.notePath; for (const [path, { el }] of this.cards) el.tabIndex = path === stop ? 0 : -1; }
  private key(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !(event.target === this.scroller || (event.target as Element).closest('.ia-wall__card'))) return;
    const isMirrored = getComputedStyle(this.scroller).direction === 'rtl', page = Math.max(1, Math.floor(this.sizes.height / this.sizes.row)), at = this.places.get(this.current ?? '') ?? 0, { wall } = this;
    const to = { ArrowLeft: () => stepOn(wall, at, isMirrored ? 'right' : 'left'), ArrowRight: () => stepOn(wall, at, isMirrored ? 'left' : 'right'), ArrowUp: () => stepOn(wall, at, 'up'), ArrowDown: () => stepOn(wall, at, 'down'), PageUp: () => stepOn(wall, at, 'up', page), PageDown: () => stepOn(wall, at, 'down', page), Home: () => 0, End: () => wall.count - 1 }[event.key];
    if (!to || !wall.count) return;
    event.preventDefault(); event.stopPropagation(); this.focusOn(to());
  }
  /** Brings a region into view, and gives it the focus. */
  private focusOn(place: number) {
    const found = this.all[place], { scroller, sizes } = this;
    if (!found) return;
    const { top } = lineOf(this.wall, place)!, isFirst = this.wall.lines.some(({ group, top: over }) => group && over + sizes.heading === top);
    if (top < scroller.scrollTop) scroller.scrollTop = top - (isFirst ? sizes.heading : 0); else if (top + sizes.row > scroller.scrollTop + sizes.height) scroller.scrollTop = top + sizes.row - sizes.height;
    this.current = found.entry.notePath; this.show(); this.cards.get(this.current)?.el.focus({ preventScroll: true });
  }
  /** Where the owner goes on: at the region they were at, or in the field. */
  focus() {
    const { activeElement } = this.root.ownerDocument;
    if (activeElement !== this.root && this.root.contains(activeElement)) return;
    const card = this.current === undefined ? undefined : this.cards.get(this.current);
    if (card) card.el.focus({ preventScroll: true }); else if (this.options.isPhone) this.scroller.focus({ preventScroll: true }); else this.search();
  }
  /** Goes to the field. What stands in it is selected, so that new words take its place. */
  search() { this.input.focus({ preventScroll: true }); this.input.select(); }

  end() {
    this.isEnded = true; window.clearTimeout(this.typedAt); window.clearTimeout(this.newsAt); if (this.frame !== undefined) window.cancelAnimationFrame(this.frame);
    this.crops.end(); for (const card of this.cards.values()) card.end(); this.cards.clear(); this.texts.clear();
  }
}

interface Face { title: string; sub: string; /** For a screen reader, and for a pointer that rests on a name that is cut. */ says: string; place: string; none?: string; isBroken: boolean; crop?: Blob }
/** One region: its crop, its name, and where it is from. */
class Card {
  readonly el: HTMLElement; private readonly box: HTMLElement; private readonly title: HTMLElement; private readonly sub: HTMLElement;
  private crop?: Blob; private url?: string; private none?: string; private image?: HTMLImageElement; private badge?: HTMLElement;
  constructor(parent?: HTMLElement, isProbe = false) {
    const make = { cls: 'ia-wall__card' }; this.el = isProbe ? createDiv(make) : createEl('button', make); parent?.append(this.el);
    this.box = this.el.createDiv({ cls: 'ia-wall__crop' }); this.title = this.el.createDiv({ cls: 'ia-wall__title', text: 'A' }); this.sub = this.el.createDiv({ cls: 'ia-wall__sub', text: 'A' });
  }
  fill({ title, sub, says, place, none, isBroken, crop }: Face) {
    const put = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
    put(this.title, title); put(this.sub, sub); this.title.dir = this.sub.dir = 'auto';
    if (this.el.title !== says) { this.el.setAttribute('aria-label', says); this.el.title = says; } this.el.setAttribute('aria-description', place);
    // While a crop of a changed file is made, the old one stays: a gap would only flicker.
    if (none !== this.none || (crop && crop !== this.crop)) {
      this.end(); this.box.empty(); this.none = none; this.crop = crop;
      if (none) { setIcon(this.box.createDiv({ cls: 'ia-wall__none' }), isBroken ? 'image-off' : 'image-minus'); this.box.createDiv({ cls: 'ia-wall__why', text: none }); }
      else if (crop) { this.image = this.box.createEl('img', { attr: { alt: '', draggable: 'false' } }); this.url = URL.createObjectURL(crop); this.image.src = this.url; }
    }
  }
  /** Its number among the selected regions, 0 when it is not selected. Undefined while nothing is selected here. */
  pick(number?: number) {
    this.el.toggleClass('is-picked', !!number); if (number === undefined) this.el.removeAttribute('aria-pressed'); else this.el.setAttribute('aria-pressed', String(number > 0));
    if (!number) { this.badge?.remove(); this.badge = undefined; return; }
    this.badge ??= this.el.createDiv({ cls: 'ia-wall__badge', attr: { 'aria-hidden': 'true' } }); if (this.badge.textContent !== String(number)) this.badge.textContent = String(number);
  }
  end() { if (this.url) URL.revokeObjectURL(this.url); this.url = this.crop = undefined; }
}
