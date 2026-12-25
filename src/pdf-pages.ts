import { fileIn, pageIn, sayName } from './page-paths';
import type { Size } from './pixels';
import type { Cut } from './scan-parts';

/** The parts of PDF.js that are used. Obsidian hands it out without types. */
interface PdfPage { getViewport(how: { scale: number; offsetX?: number; offsetY?: number }): Size; render(how: object): { promise: Promise<void> }; cleanup(): unknown }
interface PdfDocument { numPages: number; getPage(page: number): Promise<PdfPage> }
interface PdfTask { promise: Promise<PdfDocument>; destroy(): Promise<void> }
export interface PdfJs { getDocument(how: object): PdfTask }

/** Pixels of a page for one point of it, which is 1/72 inch: a page is a picture with 300 dots to the inch, as from a good scanner. It is never drawn as a whole at this size. */
const DOTS = 300 / 72;
/** Milliseconds without work after which the PDFs are let go. */
const IDLE = 10_000;
/** Where Obsidian keeps what PDF.js needs for some letters, colours and scans. These are the values of its own PDF view, and nothing is fetched from the network. */
const PARTS = { cMapUrl: '/lib/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/lib/pdfjs/standard_fonts/', wasmUrl: '/lib/pdfjs/wasm/', iccUrl: '/lib/pdfjs/iccs/', isEvalSupported: false, verbosity: 0 };

export type NoPage = 'missing' | 'locked' | 'damaged' | 'large' | 'absent';
/** A page that cannot be drawn, and why, in words for the owner. */
export class PageProblem extends Error { constructor(readonly why: NoPage, message: string) { super(message); } }

export interface PdfFiles {
  /** Undefined when it is not in the vault. The stamp changes when the file does. */
  find(file: string): { stamp: string; url: string; bytes: number } | undefined;
  load(): Promise<PdfJs>;
  /** PDFs that are open at once, and the bytes of the largest that this device opens. */
  open: number; most: number;
}
interface Open { file: string; key: string; task: PdfTask; document: PdfDocument; page?: { number: number; page: PdfPage } }

/**
 * Draws pages of PDFs with the PDF.js of Obsidian. It only reads: the file is never written. One act at a time, so that
 * there is never more than one page in work, and a few PDFs stay open for a moment, because to open one takes longer than to draw a page.
 */
export class PdfPages {
  private readonly held: Open[] = []; private readonly bad = new Map<string, PageProblem>();
  private last: Promise<unknown> = Promise.resolve(); private isEnded = false; private timer?: number;

  constructor(private readonly files: PdfFiles) {}

  /** How many pages a PDF has. */
  count(file: string): Promise<number> { return this.turn(async () => (await this.document(file)).document.numPages); }
  /** The size of a page as a person sees it: turned and cut as the PDF says. */
  size(path: string): Promise<Size> { return this.turn(async () => sizeOf(await this.page(path))); }
  /** Draws a part of a page. `level` is pixels of the canvas for one of the page, and can be more than 1: a page is sharp at any size. Whoever gets the canvas gives its memory back with `letGo`. */
  draw(path: string, { x, y, width, height, level }: Cut, isWanted: () => boolean = () => true): Promise<HTMLCanvasElement> {
    return this.turn(async () => {
      if (!isWanted()) throw new Error('closed');
      const page = await this.page(path), canvas = createEl('canvas');
      try {
        canvas.width = Math.max(1, Math.round(width * level)); canvas.height = Math.max(1, Math.round(height * level));
        const canvasContext = canvas.getContext('2d', { alpha: false });
        if (!canvasContext) throw new Error('This device could not make a drawing area.');
        await page.render({ canvas, canvasContext, viewport: page.getViewport({ scale: DOTS * level, offsetX: -x * level, offsetY: -y * level }) }).promise;
        if (this.isEnded) throw new Error('closed');
        return canvas;
      } catch (error) { letGo(canvas); throw error; }
    });
  }
  end() { this.isEnded = true; window.clearTimeout(this.timer); void this.last.finally(() => this.close(0)); }

  /** After all that was asked before, also when that failed. */
  private turn<T>(act: () => Promise<T>): Promise<T> {
    const mine = this.last.then(async () => {
      if (this.isEnded) throw new Error('closed');
      window.clearTimeout(this.timer);
      // Set after each act, and an act that begins stops it, so nothing is closed under an act.
      try { return await act(); } finally { if (!this.isEnded) this.timer = window.setTimeout(() => this.close(0), IDLE); }
    });
    this.last = mine.catch(() => undefined);
    return mine;
  }
  /** Closes the PDFs that were used longest ago, until so many are left. */
  private close(left: number) { for (const { task } of this.held.splice(0, Math.max(0, this.held.length - left))) void task.destroy().catch(() => undefined); }

  private async document(file: string): Promise<Open> {
    const found = this.files.find(file), name = sayName(file);
    if (!found) throw new PageProblem('missing', `The PDF “${file}” is not in this vault.`);
    const key = `${file} ${found.stamp}`, at = this.held.findIndex((one) => one.key === key), bad = this.bad.get(key);
    if (bad) throw bad;
    if (at >= 0) { const [one] = this.held.splice(at, 1); this.held.push(one); return one; }
    if (found.bytes > this.files.most) throw new PageProblem('large', `“${name}” is too large to open on this device.`);
    const pdf = await this.files.load(), old = this.held.findIndex((one) => one.file === file);
    // The same file as it was before is of no use to anyone.
    if (old >= 0) this.held.unshift(...this.held.splice(old, 1));
    this.close(old >= 0 ? this.held.length - 1 : this.files.open - 1);
    const task = pdf.getDocument({ url: found.url, ...PARTS });
    try { const one: Open = { file, key, task, document: await task.promise }; this.held.push(one); return one; }
    catch (error) {
      void task.destroy().catch(() => undefined);
      const isLocked = (error as Error | undefined)?.name === 'PasswordException';
      const problem = isLocked ? new PageProblem('locked', `“${name}” has a password, so the plugin cannot open it.`) : new PageProblem('damaged', `“${name}” cannot be opened. The file is damaged, or only a part of it is here.`);
      // The file says so itself. Any other failure can be gone at the next try.
      if (isLocked || (error as Error | undefined)?.name === 'InvalidPDFException') this.bad.set(key, problem);
      throw problem;
    }
  }
  private async page(path: string): Promise<PdfPage> {
    const wanted = pageIn(path);
    if (!wanted) throw new Error(`“${path}” is no page of a PDF.`);
    const one = await this.document(wanted.file), { numPages } = one.document;
    if (wanted.page > numPages) throw new PageProblem('absent', `“${sayName(wanted.file)}” has no page ${wanted.page}. Its last page is ${numPages}.`);
    if (one.page?.number === wanted.page) return one.page.page;
    // The images of a page stay in the memory until it is cleaned up.
    one.page?.page.cleanup(); one.page = undefined;
    let page: PdfPage;
    try { page = await one.document.getPage(wanted.page); } catch { throw new PageProblem('damaged', `Page ${wanted.page} of “${sayName(fileIn(path))}” cannot be read. The file can be damaged.`); }
    one.page = { number: wanted.page, page };
    return page;
  }
}

function sizeOf(page: PdfPage): Size { const { width, height } = page.getViewport({ scale: DOTS }); return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }; }
/** A canvas that is thrown away can keep its memory for a while, and a phone has room for few. One without a size has none. */
export function letGo(canvas: HTMLCanvasElement): void { canvas.width = canvas.height = 0; }
