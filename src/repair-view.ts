import { ItemView, Scope, setIcon, setTooltip, TFile, type App, type WorkspaceLeaf } from 'obsidian';
import type ImageAnnotationPlugin from './main';
import type { BrokenRegion, Geometry, NoteChange } from './types';
import { addressOf } from './picture-read';
import { counted, RepairPlan, type Card, type Proposal } from './repairs';
import { geometryToSvgPoints } from './geometry';
import { isImage } from './image-paths';
import { fileIn, inFile, isPdf, pageIn, pageOfLink, pagePath, sayPath } from './page-paths';
import { letGo } from './pdf-pages';
import { onePress, STEPS_ATTRIBUTE } from './one-press';
import { OnePressPicker } from './one-press-picker';
import { excerpt, formatShape, linkTarget, titleOf } from './region-note';
import { DIGITS } from './pixels';
import { UNDO_KEYS, wayOf, type Way } from './region-editor';

export const REPAIR_VIEW = 'image-annotation-repair';
/** Cards drawn at once, and regions on one card. The rest comes when the owner asks. */
const CARDS = 20, ROWS = 10;
/** The longest side of a page of a PDF on a card, in pixels. */
const PAGE_SIDE = 800;
/** Pictures named in the line about those that are not watched. */
const UNWATCHED = 10;
/** Milliseconds in which a pointer does nothing after the list changed: what was under it may be another thing now. */
const STILL = 500;
/** Milliseconds that a note must be broken before an open list says so. A slow sync writes half of a note first, and the rest a moment later. */
const ARRIVING = 2000;
let named = 0;

class ImagePicker extends OnePressPicker<TFile> {
  constructor(app: App, private readonly files: TFile[], private readonly choose: (file: TFile) => void) { super(app); this.setPlaceholder(files.some(({ path }) => isPdf(path)) ? 'Which PDF is it?' : 'Which image is it?'); }
  getItems() { return this.files; }
  getItemText(file: TFile) { return file.path; }
  onChooseItem(file: TFile) { this.choose(file); }
}

/** A card on the screen. It keeps its place when it is repaired, so nothing moves under a pointer. */
interface Face { card: Card; el: HTMLElement; drawn: string; rows: number; isOpen: boolean; chosen?: string; says?: string; words: Array<() => void> }

/** The tab that lists the regions that cannot be shown, says why in plain words, and repairs them. */
export class RepairView extends ItemView {
  private faces = new Map<string, Face>();
  private plan?: RepairPlan;
  private room = CARDS;
  private busy = false;
  private movedAt = -STILL;
  private timer: number | undefined;
  /** The cards of the last drawing, and when a broken note that is not among them was first met. */
  private known?: Set<string>; private brokenAt: number | undefined;
  private seek: string | undefined;
  /** What a card says that closes now, when an undo or a redo closed it. */
  private says: string | undefined;
  private summary!: HTMLElement; private status!: HTMLElement; private list!: HTMLElement; private blind!: HTMLElement; private all!: HTMLButtonElement; private more!: HTMLButtonElement;
  private ways!: Record<Way, HTMLButtonElement>;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: ImageAnnotationPlugin) {
    super(leaf); onePress(this.contentEl);
    this.scope = new Scope(this.app.scope);
    this.scope.register(null, null, (event) => {
      const way = wayOf(event);
      if (!way) return undefined;
      void this.step(way); return false;
    });
  }

  getViewType() { return REPAIR_VIEW; }
  getIcon() { return 'wrench'; }
  getDisplayText() { return 'Regions to repair'; }

  async onOpen() {
    this.contentEl.empty(); this.contentEl.addClass('ia-repair'); this.contentEl.setAttribute('tabindex', '-1');
    const bar = this.contentEl.createDiv({ cls: 'ia-repair__bar' });
    this.summary = bar.createDiv({ cls: 'ia-repair__summary' });
    this.all = this.button(bar, '', () => void this.repairSure(), 'mod-cta');
    const button = (way: Way, icon: string) => { const el = bar.createEl('button', { cls: 'clickable-icon', attr: { [STEPS_ATTRIBUTE]: '' } }); setIcon(el, icon); el.addEventListener('click', () => void this.step(way)); return el; };
    this.ways = { undo: button('undo', 'undo-2'), redo: button('redo', 'redo-2') };
    this.status = bar.createDiv({ cls: 'ia-repair__status', attr: { role: 'status', 'aria-live': 'polite' } });
    this.list = this.contentEl.createDiv({ cls: 'ia-repair__list' });
    this.blind = this.contentEl.createDiv({ cls: 'ia-repair__blind' });
    this.more = this.button(this.contentEl, '', () => { this.room += CARDS; void this.draw(); });
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { for (const face of this.faces.values()) if (face.chosen && fileIn(face.chosen) === oldPath) { face.chosen = inFile(face.chosen, file.path); this.refresh(); } }));
    if (this.plugin.isReady) await this.plugin.store.findHidden();
    await this.draw();
  }
  async onClose() { window.clearTimeout(this.timer); }

  /** Brings the card of one note into view. */
  show(notePath: string) { this.seek = notePath; this.refresh(); }

  /** Puts the focus in the list, for a keyboard or a screen reader, unless it is there already. */
  focusList() { if (!this.contentEl.contains(this.contentEl.ownerDocument.activeElement)) this.contentEl.focus({ preventScroll: true }); }

  /** Reads what is broken again, soon. Many changes at once are one drawing. */
  refresh() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { if (this.busy) this.refresh(); else void this.draw(true); }, 150);
  }

  /** How long an open list still waits with what is new. Then it says all of it, also what broke since. */
  private waitFor(cards: Card[]) {
    const isNew = this.known && !this.seek && cards.some(({ key, fault }) => !this.known!.has(key) && fault !== 'image' && fault !== 'picture');
    this.brokenAt = isNew ? this.brokenAt ?? performance.now() : undefined;
    return this.brokenAt === undefined ? 0 : this.brokenAt + ARRIVING - performance.now();
  }

  private button(parent: HTMLElement, text: string, act: () => void, cls = '') {
    const el = parent.createEl('button', { text, cls });
    // A click made by a key has no detail. The focus moves only with the owner, so a key is safe.
    el.addEventListener('click', (event) => { if (!this.busy && (event.detail === 0 || performance.now() - this.movedAt > STILL)) act(); });
    return el;
  }

  private async draw(isNews = false): Promise<void> {
    // A tab that Obsidian restores at its start opens before the notes are read. It is drawn again then.
    if (!this.plugin.isReady) { this.summary.setText('Reading the regions…'); this.all.hide(); this.more.hide(); return; }
    const plan = new RepairPlan(this.app, this.plugin.store, this.plugin.pictures?.changes()), byKey = new Map(plan.cards.map((card) => [card.key, card])), wait = isNews ? this.waitFor(plan.cards) : 0;
    if (wait > 0) { window.clearTimeout(this.timer); this.timer = window.setTimeout(() => this.refresh(), wait); return; }
    this.plan = plan; this.known = new Set(byKey.keys()); this.brokenAt = undefined;
    const sought = this.seek && plan.cards.find((card) => card.regions.some(({ notePath }) => notePath === this.seek));
    this.seek = undefined;
    if (sought) this.room = Math.max(this.room, plan.cards.indexOf(sought) + 1);
    for (const [key, face] of this.faces) if (!byKey.has(key)) this.finish(face);
    let open = [...this.faces.values()].filter((face) => face.isOpen && byKey.has(face.card.key)).length;
    const drawing: Array<Promise<void>> = [];
    for (const card of plan.cards) {
      const face = this.faces.get(card.key);
      if (!face && open >= this.room && card !== sought) continue;
      if (!face) open++;
      drawing.push(this.face(card, face));
    }
    await Promise.all(drawing);
    if (plan !== this.plan) return;
    this.head(plan, plan.cards.filter(({ key }) => !this.faces.has(key)).length);
    if (this.app.workspace.getActiveViewOfType(RepairView) === this) this.plugin.listSeen();
    if (sought) { const el = this.faces.get(sought.key)!.el; el.scrollIntoView({ block: 'start' }); el.focus({ preventScroll: true }); }
  }

  /** The pictures that are not watched. A region on one of them is never asked about, so the list says it. */
  private unwatched() {
    const held = this.plugin.pictures?.unwatched() ?? [], why = { damaged: 'it cannot be opened', large: 'it is too large', changing: 'its size on the disk is not what Obsidian says' };
    this.blind.empty(); this.blind.toggle(held.length > 0);
    if (!held.length) return;
    this.blind.createEl('p', { text: `The plugin does not notice a change of ${held.length === 1 ? 'this picture' : `these ${held.length} pictures`}:` });
    const list = this.blind.createEl('ul');
    for (const one of held.slice(0, UNWATCHED)) list.createEl('li', { text: `“${sayPath(one.path)}”: ${why[one.why]}.` });
    if (held.length > UNWATCHED) list.createEl('li', { text: `and ${held.length - UNWATCHED} more.` });
  }

  private head(plan: RepairPlan, hidden: number) {
    this.unwatched();
    const active = this.contentEl.ownerDocument.activeElement, had = active === this.all || active === this.more;
    const sum = (cards: Card[]) => cards.reduce((all, { regions }) => all + regions.length, 0), pictures = plan.cards.filter(({ change }) => change), count = sum(plan.cards) - sum(pictures), on = sum(pictures), sure = plan.sure(), regions = sure.reduce((sum, { card }) => sum + card.regions.length, 0);
    const changed = pictures.length ? ` ${counted(on, 'region')} ${on === 1 ? 'was' : 'were'} on another picture before.` : '';
    this.summary.setText(`${count ? `${counted(count, 'region')} cannot be shown. What you wrote in ${count === 1 ? 'it' : 'them'} is still in the ${count === 1 ? 'note' : 'notes'}.${sure.length > 1 ? ` ${regions} of them ${regions === 1 ? 'has' : 'have'} a certain repair.` : ''}` : 'Every region can be shown.'}${changed}`);
    this.all.toggle(sure.length > 1); this.all.setText(`Repair those ${regions}`);
    setTooltip(this.all, 'A link without quotation marks, a region_id that is missing, or a hidden name. No region goes to another image. You can undo it.');
    this.more.toggle(hidden > 0); this.more.setText(`Show ${Math.min(CARDS, hidden)} more of ${hidden}`);
    // A button that goes away would drop the focus on the page.
    if (had && !(active as HTMLElement).isShown()) this.contentEl.focus({ preventScroll: true });
    for (const [way, button] of Object.entries(this.ways) as Array<[Way, HTMLButtonElement]>) {
      const what = this.plugin.repairs.next(way), verb = way === 'undo' ? 'Undo' : 'Redo', label = what ? `${verb} the ${what} (${UNDO_KEYS[way]})` : `Nothing to ${way}`;
      button.setAttribute('aria-disabled', String(!what)); button.setAttribute('aria-label', label); setTooltip(button, label);
    }
  }

  /** Draws a card that is new or not what it was, in its old place when it had one. */
  private async face(card: Card, held?: Face): Promise<void> {
    const face = held ?? { card, el: this.list.createDiv({ cls: 'ia-repair__card', attr: { tabindex: '-1', role: 'group', 'aria-labelledby': `ia-repair-${++named}` } }), drawn: '', rows: ROWS, isOpen: true, words: [] };
    this.faces.set(card.key, face);
    const proposals = await this.plugin.attempt(() => this.plan!.proposals(card)) ?? [];
    if (face.chosen && !this.app.vault.getAbstractFileByPath(fileIn(face.chosen))) face.chosen = undefined;
    if (face.chosen) proposals.unshift(this.plan!.chosen(card, face.chosen));
    const drawn = JSON.stringify([card.regions.map(({ notePath, found }) => [notePath, found]), face.rows, proposals, proposals.map(({ image }) => image && this.plugin.resourceUrl(image))]);
    face.card = card;
    // What is written in the notes changes in its place: a button must not move because somebody writes.
    if (face.isOpen && face.drawn === drawn) { for (const read of face.words) read(); return; }
    const { el } = face, had = el.contains(el.ownerDocument.activeElement), focused = had && (el.ownerDocument.activeElement as HTMLElement).dataset.act;
    face.drawn = drawn; face.isOpen = true; face.says = undefined; this.movedAt = performance.now();
    el.empty(); el.removeClass('is-done');
    this.title(face); el.createEl('p', { text: card.reason });
    if (card.change) this.before(face, card);
    for (const proposal of proposals) this.proposal(face, proposal, proposal === proposals[0] && (proposal.isSure || !!face.chosen));
    if (!proposals.length && !card.change) el.createEl('p', { cls: 'ia-repair__why', text: card.fault === 'image' ? (card.imagePath && pageIn(card.imagePath) ? 'No PDF in this vault has its name or its size. Put the PDF back, or choose another.' : 'No image in this vault has its name or its size. Put the image back, or choose another.') : card.fault === 'link' ? 'Choose the image that this region is part of.' : 'The plugin cannot repair this safely. Open the note and correct it.' });
    if (card.fault === 'image' || card.fault === 'link') this.button(el, `Choose ${proposals.length ? 'another' : card.imagePath && pageIn(card.imagePath) ? 'a' : 'an'} ${card.imagePath && pageIn(card.imagePath) ? 'PDF' : 'image'}…`, () => this.choose(face)).dataset.act = 'choose';
    if (card.change) this.button(el, 'Open in the editor', () => this.plugin.openRegion(card.regions[0].id)).dataset.act = 'editor';
    this.rows(face);
    if (had) ((focused && el.querySelector<HTMLElement>(`[data-act="${CSS.escape(focused)}"]`)) || el).focus({ preventScroll: true });
  }

  /** The card is named by its heading. An aria-label would show as a tooltip in Obsidian. */
  private title({ el, card }: Face) { el.createEl('h3', { text: card.title, attr: { id: el.getAttribute('aria-labelledby')! } }); }

  private proposal(face: Face, proposal: Proposal, isFirst: boolean) {
    const { card } = face, row = face.el.createDiv({ cls: 'ia-repair__proposal' }), url = proposal.image && this.plugin.resourceUrl(proposal.image);
    if (url) { if (pageIn(proposal.image!)) this.page(row, proposal.image!, proposal.outlines); else this.picture(row, url, proposal.outlines); }
    const text = row.createDiv({ cls: 'ia-repair__text' });
    if (proposal.image) text.createDiv({ cls: 'ia-repair__path', text: card.change ? 'Now' : sayPath(proposal.image) });
    text.createDiv({ cls: 'ia-repair__why', text: proposal.why });
    if (proposal.lines) {
      const lines = text.createEl('pre');
      for (const [sign, part] of [['−', proposal.lines.before], ['+', proposal.lines.after]] as const) for (const line of part.split('\n')) lines.createDiv({ text: `${sign} ${line}` });
    }
    const button = this.button(text, proposal.about ? proposal.about.button : card.regions.length > 1 ? `${proposal.action} for ${counted(card.regions.length, 'region')}` : proposal.action, () => void this.repair([{ card, proposal }], face), isFirst ? 'mod-cta' : '');
    button.dataset.act = `${proposal.action} ${proposal.image ?? ''} ${proposal.why}`;
  }

  /** The small copy of the picture that the regions were drawn on, with the regions. */
  private before({ el }: Face, { change, regions }: Card) {
    const row = el.createDiv({ cls: 'ia-repair__proposal' }), figure = row.createDiv(), text = row.createDiv({ cls: 'ia-repair__text' });
    text.createDiv({ cls: 'ia-repair__path', text: 'Before' });
    const why = text.createDiv({ cls: 'ia-repair__why' });
    void this.plugin.pictures?.small(change!.was.hash).then((small) => {
      why.setText(small ? 'A small copy of the picture that the regions were on. The plugin has no other copy of it.' : 'The plugin has no copy of the picture that the regions were on.');
      if (small) this.picture(figure, addressOf(small), regions.flatMap(({ geometry }) => geometry ?? []));
    }, () => undefined);
  }

  /** The image with the outlines of the regions on it, so the owner sees if they fit. */
  private picture(row: HTMLElement, url: string, outlines: Geometry[]) {
    const figure = row.createDiv({ cls: 'ia-repair__picture' });
    figure.createEl('img', { attr: { src: url, alt: '', loading: 'lazy' } });
    const svg = figure.createSvg('svg', { attr: { viewBox: '0 0 1 1', preserveAspectRatio: 'none', 'aria-hidden': 'true' } });
    for (const shape of outlines) {
      if (shape.type === 'rect') svg.createSvg('rect', { attr: { x: shape.x, y: shape.y, width: shape.width, height: shape.height } });
      else svg.createSvg('polygon', { attr: { points: geometryToSvgPoints(shape.points) } });
    }
  }

  /** The same for a page of a PDF, which must be drawn. */
  private page(row: HTMLElement, path: string, outlines: Geometry[]) {
    const place = row.createDiv(), { pages } = this.plugin, isWanted = () => place.isConnected;
    void (async () => {
      const { width, height } = await this.plugin.imageSize(path), canvas = await pages.draw(path, { x: 0, y: 0, width, height, level: PAGE_SIDE / Math.max(width, height) }, isWanted);
      try { if (isWanted()) this.picture(place, canvas.toDataURL('image/jpeg', 0.85), outlines); } finally { letGo(canvas); }
    })().catch((error: unknown) => { if (isWanted()) place.createDiv({ cls: 'ia-repair__why', text: error instanceof Error ? error.message : String(error) }); });
  }

  /** The regions of a card by name, each with the start of what is written in it. */
  private rows(face: Face) {
    const { card, el } = face, list = el.createDiv({ cls: 'ia-repair__rows' }); face.words = [];
    for (const region of card.regions.slice(0, face.rows)) {
      const row = list.createDiv({ cls: 'ia-repair__row' });
      if (region.fault === 'hidden') row.createSpan({ text: region.notePath });
      else {
        const open = this.button(row, titleOf(region.notePath), () => this.plugin.run(() => this.app.workspace.openLinkText(region.notePath, '', 'tab')), 'ia-repair__note');
        open.setAttribute('aria-label', `Open the note “${titleOf(region.notePath)}”`); open.dataset.act = `note ${region.notePath}`;
      }
      const words = row.createDiv({ cls: 'ia-repair__words' });
      let shown: string | undefined;
      const read = () => void this.wordsOf(region).then((text) => { if (text === shown) return; shown = text; words.setText(text || 'Nothing written in it.'); words.toggleClass('is-empty', !text); }, () => undefined);
      face.words.push(read); read();
    }
    const left = card.regions.length - face.rows;
    if (left > 0) this.button(el, `Show ${Math.min(50, left)} more of ${left} regions`, () => { face.rows += 50; void this.draw(); }).dataset.act = 'rows';
  }
  private async wordsOf({ notePath, fault }: BrokenRegion) {
    if (fault === 'hidden') return excerpt(await this.app.vault.adapter.read(notePath));
    const file = this.app.vault.getAbstractFileByPath(notePath);
    return file instanceof TFile ? excerpt(await this.app.vault.cachedRead(file)) : '';
  }

  /** A card whose fault is gone, by a repair here or by the owner elsewhere. It says so in its old place. */
  private finish(face: Face) {
    const { el, card } = face;
    if (!face.isOpen) return;
    const had = el.contains(el.ownerDocument.activeElement);
    face.isOpen = false; face.drawn = ''; face.chosen = undefined; this.movedAt = performance.now();
    el.empty(); el.addClass('is-done');
    this.title(face);
    el.createEl('p', { text: face.says ?? this.says ?? 'This was changed somewhere else. There is nothing to repair here now.' });
    const shown = card.regions.map(({ notePath }) => this.plugin.store.regionAt(notePath)).find((region) => region && !('problem' in region));
    if (shown) this.button(el, card.regions.length === 1 ? 'Show in editor' : 'Show the image in the editor', () => this.plugin.openRegion(shown.id));
    if (had) el.focus({ preventScroll: true });
  }

  private choose(face: Face) {
    const { imagePath, regions: [{ found }] } = face.card, page = imagePath && pageIn(imagePath) || isPdf(linkTarget(found ?? ''));
    const images = this.app.vault.getFiles().filter(({ path }) => (page ? isPdf : isImage)(path)).sort((a, b) => b.stat.ctime - a.stat.ctime);
    new ImagePicker(this.app, images, (file) => {
      face.chosen = page ? inFile(imagePath && pageIn(imagePath) ? imagePath : pagePath(file.path, pageOfLink(found ?? '') ?? 1), file.path) : file.path;
      // Shown first with the outlines on it. The owner takes it with its button.
      void this.draw().then(() => face.el.querySelector<HTMLElement>('.ia-repair__proposal button')?.focus());
    }).open();
  }

  private repairSure() { return this.repair(this.plan?.sure() ?? []); }

  /** Takes one proposal for each card, as one step to undo. */
  private async repair(taken: Array<{ card: Card; proposal: Proposal }>, face?: Face): Promise<void> {
    if (this.busy) return;
    const { store, repairs, pictures } = this.plugin, total = taken.reduce((sum, { card }) => sum + card.regions.length, 0);
    const [{ card: { change } = {}, proposal: { about } = {} } = {}] = taken;
    this.busy = true; this.contentEl.addClass('is-busy');
    let done = 0;
    const repaired = new Set<Card>();
    const write = async (shown: BrokenRegion, { edit, image, imageFor }: Proposal): Promise<NoteChange> => {
      // The note is what the owner saw. Its region_id can be another one since, when a copy of it came.
      const region = { ...shown, id: store.regionAt(shown.notePath)?.id ?? shown.id };
      if (++done % 50 === 0) this.status.setText(`Repairing ${done} of ${total}…`);
      if (edit === 'show') return store.showHidden(region.notePath);
      if (change && !pictures!.isAt(change.path, change.now.hash)) throw new Error(`“${titleOf(region.notePath)}”: its picture changed again`);
      const file = this.app.vault.getAbstractFileByPath(region.notePath);
      if (!(file instanceof TFile)) throw new Error(`“${titleOf(region.notePath)}” is not in the vault any more`);
      try {
        if (edit === 'leave') { about!.check(region)(await store.textNow(file)); return { answer: pictures!.answer(region, change!.path, region.found!, change!.now.hash) }; }
        const written = await store.changeLines(file, region.id, edit(region));
        // The owner saw the outline on this image.
        const answer = (region.fault === 'image' || region.fault === 'link') && image && region.geometry ? pictures?.accept(region, imageFor?.(shown) ?? image, formatShape(region.geometry, DIGITS)) : undefined;
        return answer ? { ...written, answer } : written;
      } catch (error) { throw new Error(`“${titleOf(region.notePath)}”: ${error instanceof Error ? error.message : String(error)}`); }
    };
    const one = async (card: Card, region: BrokenRegion, proposal: Proposal) => { const change = await write(region, proposal); repaired.add(card); return change; };
    try {
      if (change && !await pictures!.isStill(change.path, change.now.hash)) { this.plugin.pictures!.changed(); throw new Error('The picture changed again, so nothing was changed. The plugin looks at it in a moment.'); }
      const { changes, refused } = await repairs.repair((count) => `${about ? 'answer about' : 'repair of'} ${taken.length === 1 && total === 1 ? `“${titleOf(taken[0].card.regions[0].notePath)}”` : counted(count, 'region')}`, taken.flatMap(({ card, proposal }) => card.regions.map((region) => () => one(card, region, proposal))));
      for (const { card, proposal } of taken) if (repaired.has(card)) {
        const held = this.faces.get(card.key);
        if (held) held.says = proposal.about ? proposal.about.done : card.fault === 'image' || card.fault === 'link' ? `Repaired. ${card.regions.length === 1 ? 'The region is' : 'The regions are'} now on “${new Set(card.regions.map((region) => proposal.imageFor?.(region))).size > 1 ? fileIn(proposal.image!) : sayPath(proposal.image!)}”.` : 'Repaired.';
      }
      await this.caughtUp(changes);
      // An editor goes with its image only when no region waits for the old one any more.
      const waiting = new Set(store.brokenRegions().map(({ imagePath }) => imagePath));
      for (const { card, proposal } of taken) if (repaired.has(card) && proposal.image && card.fault === 'image') for (const region of card.regions) if (region.imagePath && !waiting.has(region.imagePath)) this.plugin.imageReplaced(region.imagePath, proposal.imageFor?.(region) ?? proposal.image);
      this.say(`${changes.length ? about ? `${refused.length ? `Left ${counted(changes.length, 'region')}.` : about.done} Undo takes it back.` : `Repaired ${counted(changes.length, 'note')}. Undo takes it back.` : 'Nothing was changed.'}${refused.length ? ` ${counted(refused.length, 'note')} could not be ${about ? 'answered for' : 'repaired'}. ${refused[0]}.` : ''}`);
    } catch (error) { this.say(error instanceof Error ? error.message : String(error)); }
    finally { this.busy = false; this.contentEl.removeClass('is-busy'); await this.draw(); if (face) face.el.focus({ preventScroll: true }); }
  }

  private async step(way: Way): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const taken = await this.plugin.repairs[way]();
      if (taken) await this.caughtUp([]);
      this.says = taken?.message; this.say(taken?.message ?? `Nothing to ${way}.`);
    } catch (error) { this.say(error instanceof Error ? error.message : String(error)); }
    finally { this.busy = false; await this.draw(); this.says = undefined; }
  }

  private say(message: string) { this.status.setText(message); }

  /** Obsidian reads a changed note a moment later. Until then the list would show what was repaired. */
  private async caughtUp(changes: NoteChange[]): Promise<void> {
    const { store } = this.plugin, wrote = new Map(changes.flatMap((change) => ('file' in change ? [[change.file.path, change] as const] : [])));
    const before = new Map(store.brokenRegions().filter(({ notePath }) => wrote.has(notePath)).map((region) => [region.notePath, JSON.stringify(region)]));
    for (let turn = 0; turn < 60; turn++) {
      await new Promise((resolve) => window.setTimeout(resolve, 50));
      if (!store.brokenRegions().some((region) => before.get(region.notePath) === JSON.stringify(region))) break;
    }
    await store.findHidden();
    this.plugin.regionsChanged();
  }
}
