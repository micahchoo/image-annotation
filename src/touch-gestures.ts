import type { Point } from './types';

/** What the surface does with a finger or a pen. A mouse never gets here. */
export interface TouchHandlers {
  /** One finger or a pen went down. It is one stroke until `end` or `cancel`. */
  start(event: PointerEvent): void;
  move(event: PointerEvent): void;
  end(event: PointerEvent): void;
  /** The stroke was not one: a second finger, a pen, a long press or the system took it. Undo what it began. */
  cancel(): void;
  /** Two fingers are down, `centre` between them. */
  pinchStart(centre: Point): void;
  /** `scale` is the distance between the fingers now, over the distance at `pinchStart`. */
  pinchMove(scale: number, centre: Point): void;
}

export const isTouch = (event: PointerEvent) => event.pointerType === 'touch' || event.pointerType === 'pen';

/** Where to listen. */
export interface TouchArea {
  /** The whole editor, controls included: while a pen is down, a hand anywhere in it does nothing. */
  root: HTMLElement;
  /** The part of it that takes strokes and pinches. */
  surface: HTMLElement;
  /** Things on the surface that keep their own touches. */
  ignores: (target: Element) => boolean;
}

/**
 * Tells one-finger strokes from two-finger pinches on `surface`, and keeps both from the mouse
 * listeners under it. A second finger always ends the stroke of the first, and that finger starts
 * nothing more until it is lifted. A pen outranks the hand that rests beside it.
 * Returns how to end the current stroke, how to forget all fingers when the surface goes to another window, and how to stop listening.
 */
export function listenForTouch({ root, surface, ignores }: TouchArea, handlers: TouchHandlers): { cancel(): boolean; forget(): void; destroy(): void } {
  const fingers = new Map<number, Point>();
  let stroke: number | undefined;
  let pen: number | undefined;
  /** The distance between the fingers when the pinch began. */
  let spread: number | undefined;

  const cancel = () => { if (stroke === undefined) return false; stroke = undefined; handlers.cancel(); return true; };
  const twoFingers = () => {
    const [a, b] = [...fingers.values()];
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  const startPinch = () => { const { distance, centre } = twoFingers(); spread = distance; handlers.pinchStart(centre); };

  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    // The same listener again is no second one. The document is the one of this touch: the tab can be in another window by the next.
    for (const type of ['pointerup', 'pointercancel'] as const) root.ownerDocument.addEventListener(type, liftBeside, { capture: true, signal: abort.signal });
    // The first finger of a new touch: any finger still recorded was lifted where nobody told us.
    if (event.pointerType === 'touch' && event.isPrimary) { fingers.clear(); spread = undefined; if (stroke !== pen) cancel(); }
    if (event.pointerType === 'pen') { cancel(); fingers.clear(); spread = undefined; pen = stroke = event.pointerId; }
    else {
      if (pen !== undefined) return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (fingers.size === 2) { cancel(); startPinch(); return; }
      if (fingers.size > 2) return;
      stroke = event.pointerId;
    }
    handlers.start(event);
  };
  const move = (event: PointerEvent) => {
    // A pen that moves without touching was lifted where nobody told us.
    if (event.pointerId === pen && !event.buttons) { pen = undefined; cancel(); return; }
    if (fingers.has(event.pointerId)) fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (event.pointerId === stroke) { handlers.move(event); return; }
    if (!fingers.has(event.pointerId)) return;
    if (spread !== undefined) { const { distance, centre } = twoFingers(); handlers.pinchMove(distance / spread, centre); }
  };
  const lift = (event: PointerEvent) => {
    fingers.delete(event.pointerId);
    if (event.pointerId === pen) pen = undefined;
    if (spread !== undefined) { spread = undefined; if (fingers.size >= 2) startPinch(); }
    if (event.pointerId !== stroke) return;
    if (event.type === 'pointercancel') cancel(); else { stroke = undefined; handlers.end(event); }
  };

  /**
   * When Obsidian takes the tab out of the page and puts it back, as at a split, the browser forgets which element had the finger. If
   * the finger then lifts without another movement, that is told to what is under it now, and that can be anything on the page.
   */
  const liftBeside = (event: PointerEvent) => { if ((fingers.has(event.pointerId) || event.pointerId === pen) && !surface.contains(event.target as Node)) lift(event); };
  const abort = new AbortController();
  // The hand that holds a pen. Its touches are taken at the root, before the controls or the
  // surface see them, and so are the touches it had made before the pen came down.
  const touching = new Set<number>(), hand = new Set<number>();
  /** The next touch event of this type is the hand's: a prevented one makes no click. */
  let handTouch: 'touchstart' | 'touchend' | undefined;
  const guard = (event: PointerEvent) => {
    if (event.pointerType === 'pen') { if (event.type === 'pointerdown') for (const id of touching) hand.add(id); return; }
    if (event.pointerType !== 'touch') return;
    if (event.type === 'pointerdown') { touching.add(event.pointerId); if (pen !== undefined) hand.add(event.pointerId); }
    const isHand = hand.has(event.pointerId), lifted = event.type === 'pointerup' || event.type === 'pointercancel';
    if (lifted) { touching.delete(event.pointerId); hand.delete(event.pointerId); }
    if (!isHand) return;
    event.stopImmediatePropagation();
    if (event.type === 'pointerdown') handTouch = 'touchstart'; else if (lifted) handTouch = 'touchend';
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) root.addEventListener(type, guard, { capture: true, signal: abort.signal });
  // A second finger beside the surface, on a button or the list, ends the stroke as one on it does.
  root.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' && pen === undefined && event.pointerId !== stroke && !surface.contains(event.target as Node)) cancel();
  }, { capture: true, signal: abort.signal });
  for (const type of ['touchstart', 'touchend'] as const) {
    root.addEventListener(type, (event) => { if (handTouch !== type) return; handTouch = undefined; if (event.cancelable) event.preventDefault(); }, { capture: true, passive: false, signal: abort.signal });
  }
  for (const [type, handle] of [['pointerdown', down], ['pointermove', move], ['pointerup', lift], ['pointercancel', lift]] as const) {
    surface.addEventListener(type, (event) => {
      if (!isTouch(event) || ignores(event.target as Element)) return;
      event.stopPropagation(); handle(event);
    }, { capture: true, signal: abort.signal });
  }
  // After a tap, a browser adds a click and moves the focus, which would take it from the name field.
  // After a quick stroke, it sees a fling, and swallows the next tap anywhere to stop it.
  for (const type of ['touchmove', 'touchend'] as const) {
    surface.addEventListener(type, (event) => { if (event.cancelable && !ignores(event.target as Element)) event.preventDefault(); }, { passive: false, signal: abort.signal });
  }
  // Where the fingers go up now, nobody here is told.
  const forget = () => { cancel(); fingers.clear(); touching.clear(); hand.clear(); pen = spread = handTouch = undefined; };
  return { cancel, forget, destroy: () => abort.abort() };
}
