import { setIcon } from 'obsidian';
import { namesOf } from './browse-list';
import { basesOf, gridFor, HOME, lookOf, MEASURES, moved, usualRatio, viewOf, zoomed, type Hand, type Look, type Measure, type Turn, type Under } from './compare-sight';
import type { Pieces, Wish } from './compare-parts';
import { cropBox, handlePoints } from './geometry';
import type { Size } from './pixels';
import type { NoCrop } from './region-crops';
import { STEPS_ATTRIBUTE } from './one-press';
import { listenForTouch } from './touch-gestures';
import type { Geometry, Point } from './types';

/** One region of the comparison, as it is now. */
export interface Compared {
  /** Stays when the region is renamed. */
  key: string;
  notePath: string; title: string;
  image?: string; geometry?: Geometry;
  /** Why it cannot be shown. `isGone`: its note is not in the vault. */
  problem?: string; isGone?: boolean;
}
/** What the tab remembers of the way it is looked at. */
export interface TableState { measure: Measure; together: boolean; turns: Record<string, Turn> }
export interface Pixels { at(key: string): Pieces | undefined; why(path: string): NoCrop | undefined; want(wishes: readonly Wish[]): void; end(): void }
export interface TableOptions {
  /** The regions in order. Undefined while they are not read. `total` is more when there are too many. */
  regions(): { all: Compared[]; total: number } | undefined;
  size(path: string): Promise<Size>;
  /** What is written in a region's note. */
  words(notePath: string): Promise<string>;
  pixels(ready: () => void): Pixels;
  /** Opens the note of a region, to read and to write in it. */
  openNote(region: Compared): void;
  repair(region: Compared): void;
  menu(region: Compared, event: MouseEvent): void;
  add(): void;
  /** The button that keeps the comparison in a note, or opens the note that it is kept in. */
  keep: { says(): string; press(): void };
  onState(): void;
  measure?(grid: HTMLElement): Area;
}
/** The room for the places, and the height of the words below an image. */
export interface Area extends Size { words: number; gap: number; least: Size }

/** Milliseconds in which a pointer does nothing after the places changed by themselves. */
const STILL = 500;
/** Milliseconds between news of the vault and the next drawing. */
const NEWS = 150;
/** Pixels of the screen for one press of an arrow key, and with Shift. */
const STEP = 40, LONG = 200;
/** How much one press of a button or a key enlarges. */
const TIMES = 1.25;
/** From here on, a pixel of an image is a square, as in the editor. */
const SQUARES = 4;
const NO_IMAGE: Record<NoCrop, string> = { damaged: 'The image cannot be opened.', large: 'The image is too large to show on this device.' };
const WAYS: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };

function areaOf(grid: HTMLElement): Area {
  const style = getComputedStyle(grid), px = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
  return { width: grid.clientWidth - px('padding-left') - px('padding-right'), height: grid.clientHeight - px('padding-top') - px('padding-bottom'), words: grid.querySelector<HTMLElement>('.ia-compare__words')?.offsetHeight ?? 0, gap: px('row-gap'), least: { width: px('--ia-least-width') || 120, height: px('--ia-least-height') || 120 } };
}
const isTurn = (turn: Partial<Turn> | undefined): turn is Turn => !!turn && [turn.x, turn.y, turn.zoom].every((value) => Number.isFinite(value)) && turn.zoom! > 0;

/**
 * Regions beside each other, each in a place of the same size. What the hand does on one image, all of them do. The words of
 * each region stand below it, and are written in its note.
 */
export class CompareTable {
  private readonly grid: HTMLElement; private readonly status: HTMLElement; private readonly nothing: HTMLElement; private readonly keep: HTMLElement;
  private readonly modes: Record<Measure, HTMLElement>; private readonly link: HTMLElement; private readonly pixels: Pixels;
  private places: Place[] = []; private place: Size = { width: 0, height: 0 }; private bases: Array<number | undefined> = [];
  private how: Measure = 'size'; private together = true;
  /** The views that the tab remembers, for regions that are not on the screen yet. */
  private remembered: Record<string, Turn> = {};
  /** The place under the hand. It says which image is made sharp first. */
  private current = 0;
  private total = 0; private turn = 0; private movedAt = -STILL; private isRead = false; private isEnded = false; private frame?: number; private newsAt?: number;
  private readonly touches: ReturnType<typeof listenForTouch>;

  constructor(private readonly root: HTMLElement, private readonly options: TableOptions, state?: Partial<TableState>) {
    root.empty(); root.addClass('ia-compare');
    const bar = root.createDiv({ cls: 'ia-compare__bar' });
    const icon = (name: string, says: string, act: () => void, isStep = false) => { const button = bar.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': says, ...(isStep ? { [STEPS_ATTRIBUTE]: '' } : {}) } }); setIcon(button, name); button.addEventListener('click', act); return button; };
    const text = (parent: HTMLElement, says: string, act: () => void) => { const button = parent.createEl('button', { text: says, attr: { dir: 'auto' } }); button.addEventListener('click', act); return button; };
    const group = bar.createDiv({ cls: 'ia-compare__modes', attr: { role: 'group', 'aria-label': 'Size of the regions' } });
    this.modes = { size: text(group, MEASURES.size, () => this.setMeasure('size')), scale: text(group, MEASURES.scale, () => this.setMeasure('scale')) };
    this.link = icon('link', 'Move and zoom all images together', () => { this.together = !this.together; this.marks(); this.options.onState(); });
    icon('zoom-out', 'Zoom out', () => this.zoom(1 / TIMES), true); icon('zoom-in', 'Zoom in', () => this.zoom(TIMES), true); icon('scan', 'Back to the regions', () => this.home());
    bar.createDiv({ cls: 'ia-compare__space' });
    const more = bar.createDiv({ cls: 'ia-compare__more' }); text(more, 'Add…', () => options.add()); this.keep = text(more, options.keep.says(), () => options.keep.press());
    this.status = root.createDiv({ cls: 'ia-compare__status', attr: { role: 'status', 'aria-live': 'polite', dir: 'auto' } });
    this.nothing = root.createDiv({ cls: 'ia-compare__nothing', text: 'There is no region here. Add one to begin.' }); this.nothing.hide();
    this.grid = root.createDiv({ cls: 'ia-compare__grid' });
    this.pixels = options.pixels(() => this.soon());
    this.take(state); this.touches = this.listen(); this.refresh();
  }

  get state(): TableState {
    const turns = { ...this.remembered }; for (const { region: { key }, turn: { x, y, zoom } } of this.places) if (x || y || zoom !== 1) turns[key] = { x, y, zoom }; else delete turns[key];
    return { measure: this.how, together: this.together, turns };
  }
  /** Looks as the tab remembers it. */
  set(state: Partial<TableState>) { this.take(state); for (const place of this.places) place.turn = this.remembered[place.region.key] ?? HOME; this.lay(); }
  private take({ measure, together, turns }: Partial<TableState> = {}) {
    this.how = measure && Object.hasOwn(MEASURES, measure) ? measure : 'size'; this.together = together !== false;
    this.remembered = Object.fromEntries(Object.entries(turns ?? {}).filter(([, turn]) => isTurn(turn)).map(([key, { x, y, zoom }]) => [key, { x, y, zoom }])); this.marks();
  }
  private setMeasure(measure: Measure) { this.how = measure; this.lay(); this.options.onState(); }
  private marks() {
    for (const [name, button] of Object.entries(this.modes)) { button.toggleClass('is-active', name === this.how); button.setAttribute('aria-pressed', String(name === this.how)); }
    this.link.toggleClass('is-active', this.together); this.link.setAttribute('aria-pressed', String(this.together));
    this.say();
  }
  private say() {
    const { places, total } = this;
    if (!this.isRead) { this.status.setText('Reading the regions…'); return; }
    this.status.setText(!places.length ? '' : [
      total > places.length ? `The first ${places.length} of ${total} regions.` : '',
      this.how === 'size' ? 'Each region fills its place.' : 'One pixel of each image is equally large. This is the true scale only if the images have the same resolution.',
      this.together ? '' : 'Each image moves alone.',
    ].filter(Boolean).join(' '));
  }

  /** The mouse rests or moves over the images. Then no news moves them, and they are laid out again when it is gone. */
  private isUnderMouse = false; private isStill = false; private isAwaited = false; private laid?: { columns: number; place: Size; width: number; height: number };

  // What is there -----------------------------------------------------------

  /** Something changed in the vault. Many changes at once are one drawing. */
  news() { window.clearTimeout(this.newsAt); this.newsAt = window.setTimeout(() => { this.isStill = this.isUnderMouse && !this.isAwaited; this.isAwaited = false; this.draw(); }, NEWS); }
  /** The owner asked for the next news, so the places can move for it. */
  expect() { this.isAwaited = true; }
  /** Reads the regions again. What the owner looks at stays as it is. */
  refresh() { this.isStill = false; this.draw(); }
  private draw() {
    const found = this.options.regions();
    if (this.isEnded || !found) return;
    const before = this.places, old = new Map(before.map((place) => [place.region.key, place])); this.isRead = true; this.total = found.total;
    if (this.keep.textContent !== this.options.keep.says()) this.keep.setText(this.options.keep.says());
    // Under a mouse, each region stays in its place, and a new one goes last.
    const at = ({ key }: Compared) => { const place = this.isStill ? old.get(key) : undefined; return place ? before.indexOf(place) : before.length; };
    this.places = (this.isStill ? [...found.all].sort((a, b) => at(a) - at(b)) : found.all).map((region) => { const place = old.get(region.key) ?? new Place(this.remembered[region.key] ?? HOME); old.delete(region.key); place.region = region; return place; });
    for (const [key, place] of old) { if (place.turn !== HOME) this.remembered[key] = place.turn; const had = place.el.contains(place.el.ownerDocument.activeElement); place.el.remove(); if (had) this.root.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }); }
    // Moved only when it is not in its place: what is moved loses the focus.
    this.places.forEach(({ el }, at) => { if (this.grid.children[at] !== el) this.grid.insertBefore(el, this.grid.children[at] ?? null); });
    if (before.length && (before.length !== this.places.length || before.some((place, at) => this.places[at] !== place))) this.movedAt = performance.now();
    this.current = Math.max(0, Math.min(this.current, this.places.length - 1)); this.nothing.toggle(!this.places.length); this.say();
    void this.load();
  }
  /** The sizes of the images and the words. All sizes are there before anything is drawn, because the scale can depend on each. */
  private async load() {
    const turn = ++this.turn, isOver = () => this.isEnded || turn !== this.turn, { places } = this;
    const images = [...new Set(places.flatMap(({ region: { image } }) => image ?? []))], names = namesOf(images);
    for (const place of places) { place.write(names[images.indexOf(place.region.image ?? '')] ?? ''); void this.options.words(place.region.notePath).then((words) => { if (!this.isEnded) place.setWords(words); }, () => undefined); }
    const sizes = await Promise.all(places.map(async ({ region: { image, geometry, problem } }) => (problem === undefined && image && geometry ? this.options.size(image).catch(() => null) : undefined)));
    if (isOver()) return;
    places.forEach((place, at) => { const size = sizes[at], { geometry } = place.region; place.isDamaged = size === null; place.under = size && geometry ? { size, box: cropBox(geometry, size.width, size.height) } : undefined; });
    this.lay();
  }

  /** The tab has another size, or it is seen again, or it went behind another tab. */
  resized() { this.lay(); }
  private lay() {
    if (this.isEnded) return;
    this.marks();
    const area = (this.options.measure ?? areaOf)(this.grid);
    // A tab that nobody sees gives its pixels back.
    if (!(area.width > 0 && area.height > 0)) { this.place = { width: 0, height: 0 }; this.pixels.want([]); return; }
    if (!this.places.length) { this.pixels.want([]); return; }
    const unders = this.places.map(({ under }) => under), isSame = this.isStill && this.laid?.width === area.width && this.laid.height === area.height;
    if (!isSame) this.laid = { ...gridFor(this.places.length, usualRatio(unders), area, area), width: area.width, height: area.height };
    const { columns, place } = this.laid!;
    this.grid.style.setProperty('--ia-columns', String(columns)); this.grid.style.setProperty('--ia-height', `${place.height}px`);
    // A scroll bar can take some of the width.
    this.place = { width: this.places[0].image.clientWidth || place.width, height: place.height }; this.bases = basesOf(unders, this.place, this.how);
    this.show();
  }
  private get hand(): Hand { return { all: this.places.map(({ under }) => under), bases: this.bases, place: this.place, at: this.current, alone: !this.together }; }

  /** Draws once in the next frame. */
  private soon() { this.frame ??= window.requestAnimationFrame(() => { this.frame = undefined; this.show(); }); }
  private show() {
    if (this.isEnded || !this.place.width) return;
    const ratio = this.root.ownerDocument.defaultView?.devicePixelRatio || 1, wishes: Wish[] = [];
    this.places.forEach((place, at) => {
      const base = this.bases[at], { under, region: { key, image } } = place;
      const why = place.region.problem ?? (place.isDamaged ? NO_IMAGE.damaged : image && this.pixels.why(image) ? NO_IMAGE[this.pixels.why(image)!] : undefined);
      if (why !== undefined || !under || !base || !image) { place.tell(why, () => this.options.repair(place.region)); return; }
      const look = lookOf(under, base, place.turn);
      place.draw(this.pixels.at(key), look, this.place, ratio); place.name(look.scale * ratio);
      wishes.push({ key, path: image, size: under.size, view: viewOf(under, look, this.place), scale: look.scale * ratio });
    });
    const first = this.places[this.current]?.region.key;
    this.pixels.want(wishes.sort((a, b) => Number(b.key === first) - Number(a.key === first)));
  }

  // The hand ----------------------------------------------------------------

  private turnAll(turns: Turn[]) { this.places.forEach((place, at) => { place.turn = turns[at]; }); this.soon(); this.options.onState(); }
  private move(x: number, y: number) { this.turnAll(moved(this.places.map(({ turn }) => turn), { x, y }, this.hand)); }
  /** Enlarges at a point of the page, or in the middle of each place. */
  private zoom(times: number, at?: Point) {
    const box = this.places[this.current]?.image.getBoundingClientRect(), point = at && box ? { x: at.x - box.x - box.width / 2, y: at.y - box.y - box.height / 2 } : { x: 0, y: 0 };
    // A place without an image leads nothing: then the first that has one does.
    if (!this.bases[this.current]) this.current = Math.max(0, this.bases.findIndex((base) => base));
    this.turnAll(zoomed(this.places.map(({ turn }) => turn), times, point, this.hand));
  }
  /** Shows the regions again as they were at first. */
  private home() { this.turnAll(this.places.map(({ turn }, at) => (this.together || at === this.current ? HOME : turn))); }

  private underHand(event: Event): Place | undefined { const el = (event.target as Element).closest('.ia-compare__place'), at = this.places.findIndex((place) => place.el === el); if (at >= 0) this.current = at; return this.places[at]; }
  private listen() {
    const { grid, options } = this, isImage = (event: Event) => !!(event.target as Element).closest('.ia-compare__image') && !(event.target as Element).closest('button');
    let from: { id: number; x: number; y: number } | undefined;
    const drop = () => { from = undefined; grid.removeClass('is-moving'); };
    grid.addEventListener('focusin', (event) => { this.underHand(event); });
    grid.addEventListener('pointerdown', (event) => {
      const place = this.underHand(event);
      if (!place || !isImage(event) || event.button > 1 || event.pointerType !== 'mouse') return;
      event.preventDefault(); place.image.focus({ preventScroll: true }); place.image.setPointerCapture?.(event.pointerId); from = { id: event.pointerId, x: event.clientX, y: event.clientY }; grid.addClass('is-moving');
    });
    grid.addEventListener('pointermove', (event) => {
      if (from?.id !== event.pointerId) return;
      if (!event.buttons) { drop(); return; }
      this.move(from.x - event.clientX, from.y - event.clientY); from = { id: from.id, x: event.clientX, y: event.clientY };
    });
    for (const type of ['pointerup', 'pointercancel'] as const) grid.addEventListener(type, drop);
    // Without this a middle press begins the browser's own scrolling.
    grid.addEventListener('mousedown', (event) => { if (event.button === 1 && isImage(event)) event.preventDefault(); });
    grid.addEventListener('wheel', (event) => {
      if (!isImage(event) || !this.underHand(event)) return;
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); this.zoom(Math.exp(-Math.max(-100, Math.min(100, event.deltaY)) * (event.deltaMode ? 0.05 : 0.002)), { x: event.clientX, y: event.clientY }); return; }
      // More places than the tab is high: the wheel goes to the others.
      if (grid.scrollHeight > grid.clientHeight + 1) return;
      const by = event.deltaMode ? 16 : 1; event.preventDefault(); this.move((event.shiftKey ? event.deltaY : event.deltaX) * by, event.shiftKey ? 0 : event.deltaY * by);
    }, { passive: false });
    grid.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || !(event.target as Element).matches('.ia-compare__image')) return;
      const way = WAYS[event.key], by = event.shiftKey ? LONG : STEP;
      if (way) this.move(way.x * by, way.y * by); else if (event.key === '+' || event.key === '=') this.zoom(TIMES); else if (event.key === '-') this.zoom(1 / TIMES); else if (event.key === '0') this.home(); else return;
      event.preventDefault(); event.stopPropagation();
    });
    grid.addEventListener('click', (event) => {
      const button = (event.target as Element).closest('button'), place = this.underHand(event);
      // A click made by a key has no detail. The focus moves only with the owner, so a key is safe.
      if (!button || !place || (event.detail && performance.now() - this.movedAt < STILL)) return;
      if (button === place.title && !place.region.isGone) options.openNote(place.region); else if (button === place.more) options.menu(place.region, event);
    });
    for (const type of ['pointerenter', 'pointerleave'] as const) grid.addEventListener(type, ({ pointerType }) => { this.isUnderMouse = type === 'pointerenter' && pointerType === 'mouse'; if (!this.isUnderMouse && this.isStill) this.refresh(); });
    grid.addEventListener('contextmenu', (event) => { const place = this.underHand(event); if (!place || !isImage(event)) return; event.preventDefault(); this.touches.cancel(); options.menu(place.region, event); });
    let last: Point = { x: 0, y: 0 }, spread = 1;
    const step = ({ x, y }: Point) => { this.move(last.x - x, last.y - y); last = { x, y }; }, pointOf = ({ clientX: x, clientY: y }: PointerEvent) => ({ x, y });
    return listenForTouch({ root: this.root, surface: grid, ignores: (target) => !target.closest('.ia-compare__image') || !!target.closest('button') }, {
      start: (event) => { this.underHand(event); last = pointOf(event); }, move: (event) => step(pointOf(event)), end: () => undefined, cancel: () => undefined,
      pinchStart: (centre) => { last = centre; spread = 1; }, pinchMove: (scale, centre) => { step(centre); this.zoom(scale / spread, centre); spread = scale; },
    });
  }

  focus() { const { activeElement } = this.root.ownerDocument; if (activeElement === this.root || !this.root.contains(activeElement)) this.places[this.current]?.image.focus({ preventScroll: true }); }
  end() { this.isEnded = true; window.clearTimeout(this.newsAt); if (this.frame !== undefined) window.cancelAnimationFrame(this.frame); this.touches.destroy(); this.pixels.end(); for (const place of this.places) place.end(); }
}

let places = 0;
/** One region: its image, its name, how large it is seen, and what is written about it. */
class Place {
  readonly el = createEl('section', { cls: 'ia-compare__place' }); readonly image: HTMLElement; readonly title: HTMLElement; readonly more: HTMLElement;
  private readonly canvas: HTMLCanvasElement; private readonly why: HTMLElement; private readonly from: HTMLElement; private readonly level: HTMLElement; private readonly words: HTMLElement;
  region!: Compared; under?: Under; isDamaged = false; private said?: string;

  constructor(public turn: Turn) {
    this.image = this.el.createDiv({ cls: 'ia-compare__image', attr: { tabindex: '0', role: 'group', 'data-ignore-swipe': 'true' } });
    this.canvas = this.image.createEl('canvas', { attr: { 'aria-hidden': 'true' } }); this.why = this.image.createDiv({ cls: 'ia-compare__why' }); this.why.hide();
    const words = this.el.createDiv({ cls: 'ia-compare__words' }), line = words.createDiv({ cls: 'ia-compare__line' });
    this.title = line.createEl('button', { cls: 'ia-compare__title', attr: { dir: 'auto', 'aria-description': 'Opens its note' } });
    this.level = line.createSpan({ cls: 'ia-compare__level' }); this.more = line.createEl('button', { cls: 'clickable-icon' }); setIcon(this.more, 'more-horizontal');
    this.from = words.createDiv({ cls: 'ia-compare__from', attr: { dir: 'auto' } });
    this.words = words.createDiv({ cls: 'ia-compare__text', attr: { dir: 'auto' } });
    // Named by what stands beside it. A label of its own would be a tooltip of Obsidian over the names, wherever the pointer rests.
    const id = `ia-compare-${++places}`, parts = [this.title, this.from, this.level, this.why]; parts.forEach((part, at) => { part.id = `${id}-${at}`; }); this.image.setAttribute('aria-labelledby', parts.map((part) => part.id).join(' '));
  }
  /** The name, and the image that the region is from. */
  write(from: string) {
    const { title } = this.region, put = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
    put(this.title, title); put(this.from, from); this.title.setAttribute('aria-label', title); this.more.setAttribute('aria-label', `More for “${title}”`);
  }
  setWords(text: string) { const says = text || 'Nothing written yet.'; if (this.words.textContent !== says) this.words.textContent = says; this.words.toggleClass('is-empty', !text); }
  /** How large the image is seen: at 100%, one pixel of it is one of the screen. */
  name(scale: number) {
    const share = scale * 100, says = `${share < 10 ? Math.round(share * 10) / 10 : Math.round(share)}%`;
    if (this.level.textContent !== says) this.level.textContent = says;
  }
  /** Says why there is no image, with the way to its repair. */
  tell(why: string | undefined, repair: () => void) {
    this.canvas.hide(); this.why.toggle(why !== undefined);
    if (why === this.said) return;
    this.said = why; this.level.textContent = ''; this.why.empty();
    if (why === undefined) return;
    this.why.createEl('p', { text: why });
    if (this.region.problem !== undefined && !this.region.isGone) this.why.createEl('button', { text: 'Repair…' }).addEventListener('click', repair);
  }
  draw(pieces: Pieces | undefined, look: Look, place: Size, ratio: number) {
    const { canvas, under } = this, wide = Math.round(place.width * ratio), high = Math.round(place.height * ratio), context = canvas.getContext('2d');
    this.canvas.show(); this.why.hide(); this.said = undefined;
    if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high; }
    if (!context || !under) return;
    const scale = look.scale * ratio, across = (x: number) => (x - look.x) * scale + wide / 2, down = (y: number) => (y - look.y) * scale + high / 2;
    context.clearRect(0, 0, wide, high); context.imageSmoothingEnabled = scale < SQUARES; context.imageSmoothingQuality = 'high';
    for (const piece of [pieces?.coarse, pieces?.sharp]) if (piece) { const { bitmap, cut } = piece; context.drawImage(bitmap, across(cut.x), down(cut.y), cut.width * scale, cut.height * scale); }
    if (!pieces?.coarse) return;
    // A light line on a dark one is seen on every picture.
    context.beginPath(); for (const { x, y } of handlePoints(this.region.geometry!)) context.lineTo(across(x * under.size.width), down(y * under.size.height)); context.closePath();
    for (const [width, colour] of [[3, 'rgba(0, 0, 0, .45)'], [1, 'rgba(255, 255, 255, .9)']] as const) { context.lineWidth = width * ratio; context.strokeStyle = colour; context.stroke(); }
  }
  /** A canvas that is thrown away can keep its memory for a while. One without a size has none. */
  end() { this.canvas.width = this.canvas.height = 0; }
}
