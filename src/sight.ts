import type { Point } from './types';
import type { Size } from './pixels';

/** Where the owner looks: how many times larger than the whole image, and which place of it is in the middle of the view, in fractions of the image. */
export interface Place { zoom: number; x: number; y: number }
export interface Box { x: number; y: number; width: number; height: number }
/** What a jump goes to: the whole image, its own pixels, or a region. */
export type Jump = 'whole' | 'pixels' | 'region';

/** Up to here a step of zoom adds a half; from here on it multiplies, so that the way to a pixel of a scan is short. */
const HALVES = 4;
const FACTOR = 1.5;
/** Pixels of the screen that one pixel of the image has at most. A finger can then still tell two pixels apart. */
const LARGEST = 16;
/** A region that is looked at fills this part of the view, and a pixel of the image gets no more than so many of the screen. */
const FILL = 0.8, NEAR = 2;
/** The viewport's height: it is a size container in styles.css, so the image fits whatever holds the editor. */
const VIEWPORT_HEIGHT = '100cqh';

export interface SightOptions {
  viewport: HTMLElement;
  stage: HTMLElement;
  /** The size of the image now. */
  size: () => Size;
  /** The most pixels of the screen for one of the image that this device can show. */
  most: () => number;
  /** What is shown changed. */
  changed: () => void;
}

/**
 * The part of the image in view. It holds one promise: the place that a person looks at stays. A zoom keeps the point
 * under the pointer or between the fingers, a view of another size keeps its middle, and a jump can be taken back.
 */
export class Sight {
  zoom = 1;
  /** The place in the middle of the view, as the owner left it. A browser moves the image by itself when a size changes, and that is not where the owner looks. */
  private middle: Point = { x: 0.5, y: 0.5 };
  /** The sizes that `middle` was read with. */
  private known = '';
  /** Where the image was scrolled to, to keep the middle. The browser tells of that too, and it is not the owner. Read again from whole pixels, the middle would drift. */
  private kept?: { left: number; top: number };
  /** The editor was put in another window or tab group, where it begins at the corner. */
  private isMoved = false;
  private last?: { to: Jump; region?: string | undefined; ratio: number; from: Place; at: Place };
  /** The point that a wheel holds. A scroll goes by whole pixels, and to read the point again at each turn would let it drift. */
  private wheel?: { client: Point; point: Point; left: number; top: number };

  constructor(private readonly options: SightOptions) { this.setWidth(); }

  // How large ---------------------------------------------------------------

  private get wide() { return this.options.stage.getBoundingClientRect().width; }
  /** Pixels of the screen for one pixel of the image. 0 while the view has no size. */
  get scale(): number { return this.wide * this.ratio / this.options.size().width; }
  private get ratio() { return this.options.viewport.ownerDocument.defaultView?.devicePixelRatio ?? 1; }
  /** The largest zoom: until a pixel can be seen and hit, and never less than four times the whole image. */
  get largest(): number {
    const whole = this.scale / this.zoom;
    return whole ? Math.max(HALVES, Math.min(LARGEST, this.options.most()) / whole) : HALVES;
  }
  private setWidth() {
    const { width, height } = this.options.size();
    this.options.stage.style.width = `calc(${this.zoom} * min(100%, ${VIEWPORT_HEIGHT} * ${width / height}))`;
  }
  /** At 1 the whole image fits the viewport in both directions; zoom multiplies that. Does not hold any place. */
  private set(zoom: number) {
    const wanted = Number.isFinite(zoom) ? zoom : 1, take = () => { this.zoom = Math.max(1, Math.min(this.largest, wanted)); this.setWidth(); };
    // The scroll bars that come with a zoom make the view narrower, and the largest zoom is another one then.
    take(); take();
  }
  /** The zoom after one press of + or −. */
  after(way: 1 | -1): number {
    if (way > 0) return this.zoom < HALVES ? Math.min(HALVES, this.zoom + 0.5) : this.zoom * FACTOR;
    return this.zoom > HALVES ? Math.max(HALVES, this.zoom / FACTOR) : this.zoom - 0.5;
  }

  // Which place -------------------------------------------------------------

  private get view() {
    const { viewport } = this.options, { left, top } = viewport.getBoundingClientRect(), x = left + viewport.clientLeft, y = top + viewport.clientTop;
    return { left: x, top: y, width: viewport.clientWidth, height: viewport.clientHeight };
  }
  private get centre(): Point { const { left, top, width, height } = this.view; return { x: left + width / 2, y: top + height / 2 }; }
  /** The point of the image at a place of the screen, as a fraction; beside the image, the nearest one. */
  at(client: Point): Point {
    const { left, top, width, height } = this.options.stage.getBoundingClientRect(), inside = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0.5));
    return { x: inside((client.x - left) / width), y: inside((client.y - top) / height) };
  }
  /** Scrolls until a point of the image is at a place of the screen, or as near to it as the edges let it. */
  bring(point: Point, client: Point) {
    const { viewport, stage } = this.options, { left, top, width, height } = stage.getBoundingClientRect();
    viewport.scrollTo?.({ left: viewport.scrollLeft + left + point.x * width - client.x, top: viewport.scrollTop + top + point.y * height - client.y, behavior: 'instant' });
  }
  /** Zooms, and keeps the point of the image at `client` where it is. Without `client` it is the middle of the view. */
  zoomTo(zoom: number, client: Point = this.centre) {
    const point = this.at(client), { left, top, width, height } = this.options.stage.getBoundingClientRect();
    // Beside the image nothing can be held; the edge that is nearest stays.
    const held = width ? { x: left + point.x * width, y: top + point.y * height } : client;
    this.set(zoom); this.hold(point, held);
  }
  private hold(point: Point, client: Point) {
    if (this.zoom === 1) this.options.viewport.scrollTo?.({ left: 0, top: 0, behavior: 'instant' }); else this.bring(point, client);
    this.read(); this.options.changed();
  }
  /** A turn of the wheel with Ctrl, or two fingers on a touchpad. A notch of a wheel is a quarter more; a touchpad sends many small ones. */
  turn(event: WheelEvent) {
    const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1, { scrollLeft, scrollTop } = this.options.viewport, { clientX: x, clientY: y } = event;
    const same = this.wheel && this.wheel.client.x === x && this.wheel.client.y === y && this.wheel.left === scrollLeft && this.wheel.top === scrollTop ? this.wheel.point : undefined;
    const point = same ?? this.at({ x, y }), now = this.options.stage.getBoundingClientRect(), client = same ? { x, y } : { x: now.left + point.x * now.width, y: now.top + point.y * now.height };
    this.set(this.zoom * Math.exp(Math.max(-0.2231, Math.min(0.2231, -event.deltaY * lines * 0.01)))); this.hold(point, now.width ? client : { x, y });
    this.wheel = Math.abs(client.x - x) < 1 && Math.abs(client.y - y) < 1 ? { client: { x, y }, point, left: this.options.viewport.scrollLeft, top: this.options.viewport.scrollTop } : undefined;
  }
  /** Two fingers: the point that was between them when they landed is between them again. */
  pinchTo(zoom: number, point: Point, client: Point) { this.set(zoom); this.hold(point, client); }
  /** Moves the middle of the view to a point of the image. */
  centreOn(point: Point) { this.bring(point, this.centre); this.read(); this.options.changed(); }

  /** The part of the image in view, in fractions. Undefined while there is no view, as in a hidden tab. */
  get part(): Box | undefined {
    const { left, top, width, height } = this.view, image = this.options.stage.getBoundingClientRect();
    if (!width || !height || !image.width || !image.height) return undefined;
    const from = this.at({ x: left, y: top }), to = this.at({ x: left + width, y: top + height });
    return { ...from, width: to.x - from.x, height: to.y - from.y };
  }
  /** Whether a part of the image is out of the view. */
  get isPart(): boolean { if (this.zoom <= 1) return false; const { part } = this; return !!part && (part.width < 0.995 || part.height < 0.995); }

  // Keeping it --------------------------------------------------------------

  private keepMiddle() {
    this.bring(this.middle, this.centre);
    const { scrollLeft: left, scrollTop: top } = this.options.viewport; this.kept = { left, top }; this.known = this.sizes;
  }
  private get sizes() { const { viewport, stage } = this.options; return `${viewport.clientWidth} ${viewport.clientHeight} ${stage.clientWidth} ${stage.clientHeight}`; }
  private read() {
    if (!this.options.viewport.clientWidth) return;
    this.kept = undefined; this.middle = this.at(this.centre); this.known = this.sizes;
  }
  /** The owner, or the editor, scrolled. After a change of size the browser reports a scroll of its own, which says nothing about the owner. */
  scrolled() {
    if (this.isMoved || !this.options.viewport.clientWidth || this.sizes !== this.known) return;
    const { scrollLeft, scrollTop } = this.options.viewport;
    if (this.kept?.left === scrollLeft && this.kept.top === scrollTop) return;
    this.read(); this.options.changed();
  }
  /** The view has another size now, or it is seen again. The image keeps the same part of it in the middle. */
  resized() {
    const { viewport } = this.options;
    if (!viewport.clientWidth) return;
    const isOther = this.isMoved || this.sizes !== this.known;
    this.isMoved = false;
    // The largest zoom is counted in pixels of the screen, so a larger view can have a smaller one.
    if (this.zoom > this.largest) this.set(this.zoom);
    if (isOther && this.zoom > 1) this.keepMiddle(); else { this.known = this.sizes; this.scrolled(); }
    this.options.changed();
  }
  /** The editor put the view where it wants it, after a change of size too. */
  settled() { this.isMoved = false; this.read(); this.options.changed(); }
  /** The editor is in another place of the page. Its next size, or `resized`, puts the image back. */
  moved() { this.isMoved = true; }
  /** The image has another size now, or this device can show less of it. */
  refit() { this.set(this.zoom); if (this.zoom > 1) this.keepMiddle(); else this.read(); this.options.changed(); }

  get place(): Place { return { zoom: this.zoom, ...this.middle }; }
  /** Goes to a place. In a tab that has no size yet it is reached when it gets one. */
  put({ zoom, x, y }: Place) {
    const { viewport } = this.options, isSeen = !!viewport.clientWidth;
    if (isSeen) this.set(zoom); else { this.zoom = Math.max(1, zoom); this.setWidth(); }
    this.middle = { x, y };
    if (!isSeen) { this.isMoved = true; this.options.changed(); return; }
    // The middle stays the one that was asked for. A view without its styles, as when the plugin starts, cannot scroll yet; its next size brings it there.
    if (this.zoom > 1) this.keepMiddle(); else { viewport.scrollTo?.({ left: 0, top: 0, behavior: 'instant' }); this.read(); }
    this.options.changed();
  }

  // Jumps -------------------------------------------------------------------

  /**
   * Goes to the whole image, to its own pixels, or to a region. The same jump again, while nothing was moved since, goes
   * back to where the owner was. Another region is another jump. Says which of the two it did, or nothing when there was nothing to do.
   */
  jump(to: Jump, box?: Box, region?: string): 'there' | 'back' | undefined {
    const from = this.place, { last, ratio } = this;
    if (last?.to === to && last.region === region && this.canGoBack) { this.last = undefined; this.put(last.from); return 'back'; }
    if (to === 'whole') this.put({ zoom: 1, x: 0.5, y: 0.5 });
    else if (to === 'pixels') {
      // Twice: the scroll bars that come with the first make the view, and so the image, a little smaller.
      const client = box && this.clientOf(box);
      this.zoomTo(this.zoom / (this.scale || 1), client); this.zoomTo(this.zoom / (this.scale || 1), client);
    }
    else if (box) this.lookAt(box);
    const at = this.place;
    if (this.isAt(from)) return undefined;
    this.last = { to, region, ratio, from, at }; return 'there';
  }
  /** Shows a region that was opened from outside the editor, however often. The next jump does not go back from here. */
  show(box: Box) { this.last = undefined; this.lookAt(box); }
  /** What is in hand stays where it is on the screen, when it is in view. */
  clientOf(box: Box): Point | undefined {
    const { left, top, width, height } = this.options.stage.getBoundingClientRect(), view = this.view, x = left + (box.x + box.width / 2) * width, y = top + (box.y + box.height / 2) * height;
    return x >= view.left && x <= view.left + view.width && y >= view.top && y <= view.top + view.height ? { x, y } : undefined;
  }
  /** A region in the middle, over most of the view, but not so large that only squares are seen. */
  private lookAt(box: Box) {
    const { stage, viewport } = this.options, wide = stage.clientWidth / this.zoom, high = stage.clientHeight / this.zoom;
    const fits = Math.min((viewport.clientWidth * FILL) / Math.max(1e-6, box.width * wide), (viewport.clientHeight * FILL) / Math.max(1e-6, box.height * high)), near = (NEAR * this.zoom) / (this.scale || 1);
    this.put({ zoom: Math.max(1, Math.min(fits, near)), x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }
  /** Whether the last jump, made again, would go back. */
  get canGoBack(): boolean { return !!this.last && this.last.ratio === this.ratio && this.isAt(this.last.at); }
  private isAt({ zoom, x, y }: Place): boolean {
    const { clientWidth, clientHeight } = this.options.stage;
    if (Math.abs(zoom - this.zoom) > 1e-6 * zoom) return false;
    return this.zoom === 1 || (Math.abs(x - this.middle.x) * clientWidth < 3 && Math.abs(y - this.middle.y) * clientHeight < 3);
  }
}
