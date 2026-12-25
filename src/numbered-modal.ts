import { Modal, Platform, setIcon, type App } from 'obsidian';
import { cropBox } from './geometry';
import type { Lack } from './legend-words';
import { inOrder, ORDERS, type NumberOrder } from './numbered-marks';
import { drawnSize, fontOf, isTiny, legendText, MOST, pageOf, paint, START, type Entry, type Measure, type Page, type PageWish, type Pictures } from './numbered-page';
import { onePress } from './one-press';
import { isDrawn } from './page-paths';
import type { Size } from './pixels';
import type { PartCutter } from './region-cutter';
import { counted } from './repairs';

/** An image with its regions, as they are when the window opens. What a sync brings after that is not in the picture: the person sees what is written. */
export interface Numbered { path: string; size: Size; title: string; from: string; entries: Array<Entry & { id: string; lacks?: Lack }>; /** What to know before the picture is given away. */ warnings: string[] }
export interface NumberedOptions {
  /** Reads the regions and their words. */
  read(): Promise<Numbered>;
  /** Opens the image in the cutter, or says why not. */
  open(cutter: PartCutter, path: string): Promise<void>;
  cutter: PartCutter;
  /** Writes the picture as a new file. */
  save(picture: Blob, title: string): Promise<void>;
  closed(modal: Modal): void;
}

const LACKS: Record<Lack, { text: string; why: string }> = {
  unsure: { text: 'Text left out', why: 'The plugin cannot be sure which part of this text is hidden, such as a comment. So none of it is in the legend.' },
  code: { text: 'Code left out', why: 'A code block with a language can be a query, so it is not in the legend.' },
};
const TEXTS = { none: 'Names only', start: 'Start of each text', all: 'All of each text' } as const;
const LETTERS: Record<keyof typeof TEXTS, number> = { none: 0, start: START, all: Infinity };
/** Milliseconds of rest after a letter of the title, before the picture is drawn again. */
const TYPED = 250;
/** Pixels of the parts that are shown large, all together and the longest side of one. */
const CLOSE = 24e6, SIDE = 900;
/** A drawing keeps its sharp edges in PNG. A file larger than this is hard to send, so it becomes JPEG, as a photo does at once. */
const HEAVY = 8e6;
const isPhoto = (path: string) => /\.(jpe?g|webp|avif|heic|heif)$/i.test(path);

const blobOf = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob>((done, failed) => { canvas.toBlob((blob) => { if (blob) done(blob); else failed(new Error('This device could not make the picture.')); }, type, 0.9); });
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Shows the image with numbers and a legend, as it will be written, and lets the owner choose what is in it. */
export class NumberedModal extends Modal {
  private given?: Numbered; private pictures?: Pictures; private readonly bitmaps: ImageBitmap[] = [];
  private readonly without = new Set<string>(); private wish?: PageWish; private page?: Page;
  private isBusy = false; private isEnded = false; private typedAt?: number;
  private canvas!: HTMLCanvasElement; private view!: HTMLElement; private side!: HTMLElement; private list!: HTMLElement; private status!: HTMLElement; private buttons: HTMLButtonElement[] = [];
  private name!: HTMLInputElement; private order!: HTMLSelectElement; private texts!: HTMLSelectElement; private from?: HTMLInputElement;

  constructor(app: App, private readonly options: NumberedOptions) { super(app); onePress(this.containerEl); }

  onOpen() {
    this.setTitle('Numbered picture'); this.modalEl.addClass('ia-numbered');
    this.contentEl.createEl('p', { cls: 'ia-numbered__wait', text: 'Opening the image…', attr: { role: 'status' } });
    void this.load().catch((error: unknown) => { if (this.isEnded) return; this.contentEl.empty(); this.contentEl.createEl('p', { cls: 'ia-error', text: message(error), attr: { role: 'alert' } }); }).finally(() => this.options.cutter.end());
  }
  onClose() {
    this.isEnded = true; window.clearTimeout(this.typedAt); this.options.cutter.end(); this.letGo(); this.contentEl.empty(); this.options.closed(this);
  }
  private letGo() { for (const bitmap of this.bitmaps) bitmap.close(); this.bitmaps.length = 0; this.pictures = undefined; if (this.canvas) this.canvas.width = this.canvas.height = 0; }

  private async load() {
    const given = await this.options.read(), { cutter } = this.options, { size, path, entries } = given;
    if (this.isEnded) return;
    await this.options.open(cutter, path);
    const cut = async (x: number, y: number, width: number, height: number, level: number) => { const bitmap = await cutter.part({ x, y, width, height, level }); this.bitmaps.push(bitmap); if (this.isEnded) this.letGo(); return bitmap; };
    // What has no pixels of its own can be drawn larger.
    const top = isDrawn(path) ? 16 : 1, whole = await cut(0, 0, size.width, size.height, Math.min(top, drawnSize(size).width / size.width)), close = new Map<string, ImageBitmap>();
    const tiny = entries.filter(({ geometry }) => isTiny(geometry, size)), side = Math.min(SIDE, Math.sqrt(CLOSE / Math.max(1, tiny.length)));
    for (const { key, geometry } of tiny) { if (this.isEnded) return; const { x, y, width, height } = cropBox(geometry, size.width, size.height); close.set(key, await cut(x, y, Math.max(1, width), Math.max(1, height), Math.min(top, side / Math.max(width, height, 1)))); }
    if (this.isEnded) return;
    this.given = given; this.pictures = { whole, close }; this.build(given); this.draw();
  }

  private build({ title, from, entries, warnings }: Numbered) {
    const { contentEl } = this; contentEl.empty();
    const body = contentEl.createDiv({ cls: 'ia-numbered__body' }), shown = body.createDiv({ cls: 'ia-numbered__shown' });
    // Only what is drawn here is written. A person who cannot see it reads the list beside it.
    this.view = shown.createDiv({ cls: 'ia-numbered__view', attr: { tabindex: '0', role: 'img', 'aria-label': 'The picture as it will be saved' } }); this.canvas = this.view.createEl('canvas');
    const larger = shown.createEl('button', { cls: 'clickable-icon ia-numbered__larger', attr: { 'aria-label': 'Show the picture larger', 'aria-pressed': 'false' } }); setIcon(larger, 'zoom-in');
    const turn = (event?: MouseEvent) => {
      const { view, canvas } = this, box = canvas.getBoundingClientRect(), x = event ? (event.clientX - box.x) / box.width : 0.5, y = event ? (event.clientY - box.y) / box.height : (view.scrollTop + view.clientHeight / 2) / Math.max(1, box.height), is = view.classList.toggle('is-close');
      larger.setAttribute('aria-pressed', String(is)); view.scrollTo({ left: x * view.scrollWidth - view.clientWidth / 2, top: y * canvas.clientHeight - view.clientHeight / 2 });
    };
    larger.addEventListener('click', () => turn()); this.canvas.addEventListener('click', turn);
    this.side = body.createDiv({ cls: 'ia-numbered__side' });
    const field = (label: string) => { const row = this.side.createEl('label', { cls: 'ia-numbered__field' }); row.createSpan({ text: label }); return row; };
    this.name = field('Title').createEl('input', { type: 'text', value: title, attr: { dir: 'auto', spellcheck: 'false' } });
    this.texts = field('Text').createEl('select', { cls: 'dropdown' }); for (const [value, text] of Object.entries(TEXTS)) this.texts.createEl('option', { value, text }); this.texts.value = 'start';
    this.order = field('Order').createEl('select', { cls: 'dropdown' }); for (const [value, text] of Object.entries(ORDERS)) this.order.createEl('option', { value, text });
    if (from) { this.from = field('Web address').createEl('input', { type: 'text', value: from, attr: { dir: 'ltr', spellcheck: 'false' } }); }
    for (const input of [this.name, this.from]) input?.addEventListener('input', () => { window.clearTimeout(this.typedAt); this.typedAt = window.setTimeout(() => this.draw(), TYPED); });
    for (const input of [this.texts, this.order]) input.addEventListener('change', () => this.draw());
    const unsure = entries.filter(({ lacks }) => lacks === 'unsure').length;
    if (unsure) warnings = [...warnings, `The text of ${counted(unsure, 'region')} is not in the legend, because the plugin cannot be sure what is hidden in it. Look at “${LACKS.unsure.text}” below.`];
    for (const text of warnings) this.side.createEl('p', { cls: 'ia-numbered__warning', text });
    this.side.createEl('p', { cls: 'ia-numbered__hint', text: `${counted(entries.length, 'region')}. Clear a box to leave a region out.` });
    this.list = this.side.createDiv({ cls: 'ia-numbered__list', attr: { role: 'group', 'aria-label': 'Regions in the picture' } });
    const bar = contentEl.createDiv({ cls: 'ia-numbered__bar' }); this.status = bar.createDiv({ cls: 'ia-numbered__status', attr: { role: 'status', 'aria-live': 'polite' } });
    const button = (text: string, act: () => Promise<void>, cls = '') => { const made = bar.createEl('button', { text, cls }); made.addEventListener('click', () => void this.act(act)); this.buttons.push(made); };
    button('Copy text', async () => { await activeWindow.navigator.clipboard.writeText(legendText(this.wish!)); this.say('The text of the legend is copied.'); });
    // The browser of a phone gives a picture to no other app this way.
    if (!Platform.isMobile) button('Copy picture', async () => { await activeWindow.navigator.clipboard.write([new ClipboardItem({ 'image/png': await blobOf(this.canvas, 'image/png') })]); this.say('The picture is copied. Paste it in a mail or a document.'); });
    button('Save picture', async () => { const { path } = this.given!, title = this.name.value, picture = await this.file(path); if (this.isEnded) return; await this.options.save(picture, title); if (!this.isEnded) this.close(); }, 'mod-cta');
  }
  private async file(path: string): Promise<Blob> {
    const png = isPhoto(path) ? undefined : await blobOf(this.canvas, 'image/png');
    return png && png.size <= HEAVY ? png : blobOf(this.canvas, 'image/jpeg');
  }
  /** One act at a time, on what is seen: what was typed just now is drawn first. */
  private async act(work: () => Promise<void>) {
    if (this.isBusy || this.isEnded) return;
    if (this.typedAt !== undefined) this.draw();
    if (!this.page) return;
    this.isBusy = true; this.contentEl.toggleClass('is-busy', true); this.say('Making the picture…'); for (const field of this.fields) field.disabled = true;
    try { await work(); } catch (error) { if (!this.isEnded) this.say(message(error)); }
    finally { this.isBusy = false; if (!this.isEnded) { this.contentEl.toggleClass('is-busy', false); for (const field of this.fields) field.disabled = false; } }
  }
  /** What a person could change while the picture is made. A button keeps the focus, so it is not among them. */
  private get fields() { return Array.from(this.side.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')); }
  private say(text: string) { this.status.setText(text); }

  private draw() {
    window.clearTimeout(this.typedAt); this.typedAt = undefined;
    const { given, pictures, canvas, without } = this;
    if (!given || !pictures) return;
    const context = canvas.getContext('2d')!, ordered = inOrder(given.entries, this.order.value as NumberOrder), entries = ordered.filter(({ id }) => !without.has(id));
    const measure: Measure = (text, size, isBold) => { context.font = fontOf(size, isBold); return context.measureText(text).width; };
    this.wish = { image: given.size, title: this.name.value, from: this.from?.value.trim() ? `Source: ${this.from.value.trim()}` : '', entries, words: LETTERS[this.texts.value as keyof typeof TEXTS] };
    this.page = entries.length ? pageOf(this.wish, measure) : undefined; this.showList(ordered);
    for (const button of this.buttons) button.disabled = !this.page;
    this.view.toggleClass('is-empty', !this.page);
    if (!this.page) { this.say(entries.length ? `One picture can have ${MOST} regions at most. Leave some of them out.` : 'Choose one region or more.'); return; }
    paint(canvas, this.page, pictures);
    const { cut, hasNoTexts } = this.page;
    this.say(`${canvas.width} × ${canvas.height} pixels.${hasNoTexts ? ' There is room for the names only: no text is in the picture.' : cut.length ? this.wish.words === Infinity ? ` All of the text is too long for one picture, so ${counted(cut.length, 'text')} ${cut.length === 1 ? 'is' : 'are'} cut.` : ` ${counted(cut.length, 'text')} ${cut.length === 1 ? 'is' : 'are'} cut.` : ''}`);
  }
  /** The rows are made once, and only change their places and numbers: a box that is pressed keeps the focus. */
  private showList(ordered: Numbered['entries']) {
    const rows = new Map(Array.from(this.list.children, (row) => [(row as HTMLElement).dataset.region!, row as HTMLElement])); let number = 0;
    ordered.forEach(({ id, title, lacks }, at) => {
      let row = rows.get(id);
      if (!row) {
        row = createEl('label', { cls: 'ia-numbered__row', attr: { 'data-region': id } }); const box = row.createEl('input', { type: 'checkbox' }); box.checked = true;
        row.createSpan({ cls: 'ia-numbered__number' }); row.createSpan({ cls: 'ia-numbered__title', text: title, attr: { dir: 'auto' } });
        if (lacks) row.createSpan({ cls: 'ia-numbered__lacks', text: LACKS[lacks].text, attr: { title: LACKS[lacks].why } });
        box.addEventListener('change', () => { if (box.checked) this.without.delete(id); else this.without.add(id); this.draw(); });
      }
      const isIn = !this.without.has(id), says = row.querySelector('.ia-numbered__number')!; says.textContent = isIn ? String(++number) : ''; row.toggleClass('is-out', !isIn);
      if (this.list.children[at] !== row) this.list.insertBefore(row, this.list.children[at] ?? null);
    });
  }
}
