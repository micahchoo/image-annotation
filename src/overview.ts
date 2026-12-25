import type { Box } from './sight';
import type { Point } from './types';

export interface OverviewOptions {
  /** Where the small copy stands: beside the view, or over its corner in a narrow window. */
  body: HTMLElement;
  viewport: HTMLElement;
  /** The address of the image, for its small copy. */
  url: () => string;
  /** The owner pointed at a place in it. */
  go: (point: Point) => void;
}

/**
 * The whole image, small, with a frame around the part in view. It is there only while a part of the image is out of view.
 * In a narrow window it lies over the corner that is farthest from the part in view, so it never hides an edge of the image, and no finger can hit it.
 */
export class Overview {
  private readonly el = make('region-editor__overview'); private readonly frame = make('region-editor__overview-frame'); private readonly mark = make('region-editor__overview-region');
  private picture?: HTMLElement; private made?: string; private copy?: HTMLCanvasElement;
  private isDown = false;

  constructor(private readonly options: OverviewOptions) {
    const { el } = this;
    el.hidden = true; el.dir = 'ltr'; el.dataset.ignoreSwipe = 'true'; el.setAttribute('role', 'img');
    el.append(this.mark, this.frame); options.viewport.after(el);
    const go = (event: PointerEvent) => { const { left, top, width, height } = el.getBoundingClientRect(); if (width && height) options.go({ x: share((event.clientX - left) / width), y: share((event.clientY - top) / height) }); };
    // The keyboard stays with the image.
    el.addEventListener('mousedown', (event) => event.preventDefault());
    el.addEventListener('pointerdown', (event) => { if (event.button !== 0) return; this.isDown = true; el.setPointerCapture?.(event.pointerId); go(event); });
    el.addEventListener('pointermove', (event) => { if (this.isDown) go(event); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(type, () => { this.isDown = false; });
  }

  /** Shows which part is in view, and the selected region. Without a part, the whole image is in view and this is not needed. */
  show(part: Box | undefined, region?: Box, ratio = 1) {
    const { el, frame, mark } = this;
    if (!part) { if (!this.isDown) el.hidden = true; return; }
    this.draw(); el.style.setProperty('--ia-ratio', String(ratio)); el.hidden = false;
    el.classList.toggle('is-left', part.x + part.width / 2 > 0.5); el.classList.toggle('is-top', part.y + part.height / 2 > 0.5);
    lay(frame, part); mark.hidden = !region; if (region) lay(mark, region);
    el.setAttribute('aria-label', `The whole image. In view: ${percent(part.x)} to ${percent(part.x + part.width)} from the left, ${percent(part.y)} to ${percent(part.y + part.height)} from the top`);
  }
  /** The image is another one, or its coarse copy is there now. That one is used, so that a large file is not opened again. */
  reset(copy?: HTMLCanvasElement) { this.copy = copy; this.made = undefined; this.picture?.remove(); this.picture = undefined; }
  private draw() {
    const url = this.options.url();
    if (this.made === url) return;
    this.made = url; this.picture?.remove();
    if (this.copy) {
      const small = createEl('canvas'), most = 640 / Math.max(this.copy.width, this.copy.height); small.width = Math.max(1, Math.round(this.copy.width * most)); small.height = Math.max(1, Math.round(this.copy.height * most));
      const context = small.getContext('2d'); if (context) { context.imageSmoothingQuality = 'high'; context.drawImage(this.copy, 0, 0, small.width, small.height); }
      this.picture = small;
    } else { const image = createEl('img'); image.decoding = 'async'; image.draggable = false; image.alt = ''; image.src = url; this.picture = image; }
    this.picture.className = 'region-editor__overview-image'; this.el.prepend(this.picture);
  }
  destroy() { this.el.remove(); }
}

const share = (value: number) => Math.max(0, Math.min(1, value));
const percent = (value: number) => `${Math.round(value * 100)}%`;
function make(name: string) { const made = createDiv(); made.className = name; return made; }
/** By its middle: however small it is, it is drawn large enough to see. */
function lay(el: HTMLElement, { x, y, width, height }: Box) {
  Object.assign(el.style, { left: `${(x + width / 2) * 100}%`, top: `${(y + height / 2) * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` });
}
