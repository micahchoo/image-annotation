import { Sight, type SightOptions } from '../src/sight';

/** A view with a layout of its own, because happy-dom has none: the image is as wide as `stage.style.width` says, and in the middle when it is narrower than the view. */
export class Page {
  left = 0; top = 0; dpr = 1; reports = 0;
  /** What a scroll bar takes from the view, while the image is larger than it. */
  bar = 0;
  constructor(public full: number, public high: number, public size = { width: 20000, height: 14000 }, readonly viewport: HTMLElement = document.createElement('div'), readonly stage: HTMLElement = document.createElement('div')) {}
  get wide() { return this.full - (this.full && this.zoom > 1 ? this.bar : 0); }
  set wide(value: number) { this.full = value; }
  get zoom() { return Number(/calc\(([\d.e+-]+) \*/.exec(this.stage.style.width)?.[1] ?? 1); }
  get image() { const fit = Math.min(this.wide, (this.high * this.size.width) / this.size.height); return { width: this.zoom * fit, height: (this.zoom * fit * this.size.height) / this.size.width }; }
  private clamp() { this.left = Math.round(Math.max(0, Math.min(this.left, this.image.width - this.wide))); this.top = Math.round(Math.max(0, Math.min(this.top, this.image.height - this.high))); }
  /** Gives the two elements this layout. */
  lay() {
    const { viewport, stage } = this;
    const define = (el: HTMLElement, values: Record<string, () => unknown>) => { for (const [name, get] of Object.entries(values)) Object.defineProperty(el, name, { configurable: true, get }); };
    define(viewport, { clientWidth: () => this.wide, clientHeight: () => this.high, clientLeft: () => 0, clientTop: () => 0, scrollLeft: () => { this.clamp(); return this.left; }, scrollTop: () => { this.clamp(); return this.top; } });
    define(stage, { clientWidth: () => Math.round(this.image.width), clientHeight: () => Math.round(this.image.height) });
    viewport.getBoundingClientRect = () => new DOMRect(100, 50, this.wide, this.high);
    stage.getBoundingClientRect = () => { this.clamp(); const { width, height } = this.image; return this.wide ? new DOMRect(100 - this.left + Math.max(0, (this.wide - width) / 2), 50 - this.top, width, height) : new DOMRect(0, 0, 0, 0); };
    viewport.scrollTo = ((to: ScrollToOptions) => { this.left = to.left!; this.top = to.top!; this.clamp(); }) as typeof viewport.scrollTo;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => this.dpr });
    return this;
  }
  open(most = Infinity) {
    const { viewport, stage } = this.lay();
    const options: SightOptions = { viewport, stage, size: () => this.size, most: () => most, changed: () => { this.reports++; } };
    return new Sight(options);
  }
}
