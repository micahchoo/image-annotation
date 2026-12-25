/** Milliseconds. A key whose last event is older was released, though nobody said so. No key is dead for longer. */
const LOST = 2500;
/** Milliseconds and pixels in which a second tap of a finger is the end of a double tap. The browser counts only the clicks of a mouse. */
const DOUBLE = 500, NEAR = 24;
/** What acts on a click or on Enter. */
const ACTS = 'button, a, input, .clickable-icon, .suggestion-item, .modal-bg, .mod-clickable';
/** For a button that is made for many clicks, one after the other: each is a step. When a step draws the button again, its value is the name that the old and the new one share. */
export const STEPS_ATTRIBUTE = 'data-steps';

export type Press = KeyboardEvent | MouseEvent;
const lastDown = new Map<string, number>();
const held = new WeakMap<Event, boolean>(), second = new WeakMap<Event, boolean>();
/** The key that acted last. Its repeats do nothing, wherever the focus went. */
let spent: { key: string; event: Event } | undefined;
let lastClick: { at: number; x: number; y: number; on: Element | null } | undefined;

export const keyOf = (event: KeyboardEvent) => event.code || event.key;
const stop = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
/** By shape, not by class: in a pop-out window the classes are another window's. */
const isKey = (event: Press | undefined): event is KeyboardEvent => !!event && 'repeat' in event;
const actorOf = (event: Event) => (event.target as Partial<Element> | null)?.closest?.(ACTS) ?? null;

/** Whether this is a repeat of a key that is held down. Asked more than once for one event, it says the same. */
export function isHeld(event: Press | undefined): boolean {
  if (!isKey(event)) return false;
  const said = held.get(event);
  if (said !== undefined) return said;
  const key = keyOf(event), now = performance.now(), last = lastDown.get(key), is = event.repeat && (last === undefined || now - last < LOST);
  lastDown.set(key, now); held.set(event, is);
  return is;
}

/** The key acts here, once. */
export function spend(event: Press | undefined): void { if (isKey(event)) spent = { key: keyOf(event), event }; }

/** Runs what a menu's item does, unless the key was held from before the menu opened. */
export function once(event: Press | undefined, act: () => void): void { if (isHeld(event)) return; spend(event); act(); }

/** For each window, before any element: the repeats of a key that acted reach nothing, such as the note that it opened. */
export function followKey(event: KeyboardEvent): void {
  const is = isHeld(event);
  if (spent?.key !== keyOf(event) || spent.event === event) return;
  if (is) stop(event); else spent = undefined;
}

function isSecond(event: MouseEvent): boolean {
  const said = second.get(event);
  if (said !== undefined) return said;
  // A click that a key made has no detail.
  if (!event.detail) return false;
  const now = performance.now(), on = actorOf(event), before = lastClick && now - lastClick.at < DOUBLE ? lastClick : undefined;
  const isTap = (event as Partial<PointerEvent>).pointerType === 'touch' && !!before && Math.hypot(event.clientX - before.x, event.clientY - before.y) < NEAR;
  const is = (event.detail > 1 || isTap) && !(on?.hasAttribute(STEPS_ATTRIBUTE) && (before?.on === on || (!!on.getAttribute(STEPS_ATTRIBUTE) && before?.on?.getAttribute(STEPS_ATTRIBUTE) === on.getAttribute(STEPS_ATTRIBUTE))));
  lastClick = { at: now, x: event.clientX, y: event.clientY, on }; second.set(event, is);
  return is;
}

/**
 * One press is one act on every button, link and field in `root`. What a held key repeats does nothing there, also when the
 * key went down somewhere else, and neither does the second click of a double click, also when the first was on another thing.
 */
export function onePress(root: HTMLElement): void {
  root.addEventListener('keydown', (event) => {
    const on = actorOf(event);
    if (!on || !(event.key === 'Enter' || (event.key === ' ' && !on.matches('input')))) return;
    if (isHeld(event)) stop(event); else spend(event);
  }, { capture: true });
  root.addEventListener('click', (event) => { if (isSecond(event) && actorOf(event)) stop(event); }, { capture: true });
}
