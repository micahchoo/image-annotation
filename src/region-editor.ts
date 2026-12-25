import { Menu, Platform, setIcon, setTooltip } from 'obsidian';
import type { Draft, Geometry, Origin, Point, Region, RegionEditorHandle, RegionEditorOptions } from './types';
import { cropBox, dragHandle, geometryArea, geometryContains, geometryIsUsable, geometryToSvgPoints, handlePoints, normalizePoint, normalizePolygon, normalizeRect, translateGeometry } from './geometry';
import { formatShape, noteName, tidyName } from './region-note';
import { ARROWS, letterOf, UNDO_KEYS, wayOf, type Way } from './editor-keys';
import { carryTo, exact, longStep, numbersOf, pixelOf, placeInFigures, placeInWords, pointAt, polygonOf, rectBetween, shapeFrom, stepShape, tooSmall } from './pixels';
import { haveOneOrigin, isCopyId, type RegionRef } from './same-region';
import { isTouch, listenForTouch } from './touch-gestures';
import { isHeld, keyOf, once, onePress, spend, STEPS_ATTRIBUTE } from './one-press';
import { Sight, type Jump } from './sight';
import { HEAVY, openerOf, ScanParts } from './scan-parts';
import { Overview } from './overview';
import { sayName } from './page-paths';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Screen pixels. A click this close to the first or last polygon point finishes the polygon. */
const CLOSE_REACH = 8;
/** Screen pixels a pointer must travel before a press on a shape becomes a move. */
const DRAG_THRESHOLD = 3;
/** Pixels of an image that a phone opens at once. 200 MB. */
const PHONE_PIXELS = 50e6;
/** The same two distances for a finger, which covers what it touches and trembles. */
const TOUCH_REACH = 22;
const TOUCH_THRESHOLD = 8;
/** A finger this close to a handle is on the part it can see. */
const HANDLE_EDGE = 12;
/** Milliseconds. A second tap on the last polygon point this soon is a double tap. */
const DOUBLE_TAP = 400;
/** Up to this zoom a pointer writes four decimals, as every version has. Closer than that a person can aim between them, on an image of more than 5,000 pixels. */
const COARSE_ZOOM = 4;
/** A window makes its own observers. The type of a window does not say so. */
type WithObserver = Window & { ResizeObserver: typeof ResizeObserver };
/** From here on, one pixel of the image is drawn as one square. */
const SQUARES = 4;

export { UNDO_KEYS, wayOf, type Way } from './editor-keys';

type Mode = 'select' | 'rect' | 'polygon';
const HINTS: Record<Mode, string> = {
  select: 'Select a region to change it. Drag the region or its handles, or press the arrow keys.',
  rect: 'Drag on the image to draw a rectangle, or press the arrow keys and Space.',
  polygon: 'Click to place points. To finish, click the first point, double-click, or press Enter.',
};
const TOUCH_HINTS: Record<Mode, string> = {
  select: 'Tap a region to change it. Drag the region or its handles to adjust it.',
  rect: 'Drag on the image to draw a rectangle. Use two fingers to zoom and move the image.',
  polygon: 'Tap to place points. To finish, tap the first point.',
};

/** Keys that the editor acts on, those that came with version 0.7 or later, and those that act once however long they are held. */
const NEW_KEYS = new Set(['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'home', 'end', ' ', 'c', 'n', 's', '?', '؟', '1', 'z']);
const EDITOR_KEYS = new Set([...NEW_KEYS, 'v', 'r', 'p', 'enter', 'delete', 'backspace', 'f2', '+', '=', '-', '0']);
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
/**
 * Milliseconds without an arrow key after which the next press is a new movement, and so a new step to undo. People press a
 * key again in 100 to 400 ms while they aim. Who waits a second has looked at the result.
 */
const PAUSE = 1000;
const ONCE = new Set(['v', 'r', 'p', 'n', 's', '?', '؟', '0', '1', 'z', ' ', 'enter', 'escape', 'delete', 'backspace', 'f2']);

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = createEl(tag);
  if (className) node.className = className;
  return node;
}

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return activeDocument.createElementNS(SVG_NS, tag);
}
/**
 * Obsidian shows no tooltip on an SVG element: it throws an error. `--no-tooltip` in the styles stops it, but Obsidian reads that after a
 * wait, and a shape that was drawn again since has no styles any more. So it must not wait.
 */
const askTooltipAtOnce = (node: SVGElement) => node.setAttribute('data-tooltip-delay', '0');

function iconButton(icon: string, label: string, className: string): HTMLButtonElement {
  const button = element('button', `clickable-icon ${className}`);
  button.type = 'button'; button.setAttribute('aria-label', label);
  setIcon(button, icon); setTooltip(button, label);
  return button;
}

function drawShape(shape: SVGElement, geometry: Geometry) {
  if (geometry.type === 'rect') {
    shape.setAttribute('x', String(geometry.x)); shape.setAttribute('y', String(geometry.y));
    shape.setAttribute('width', String(geometry.width)); shape.setAttribute('height', String(geometry.height));
  } else shape.setAttribute('points', geometryToSvgPoints(geometry.points));
}

/** By shape, not by class: in a pop-out window the classes are another window's. */
const isTextField = (target: EventTarget | null) => { const node = target as Partial<HTMLElement> | null; return !!node?.matches?.('input, textarea, select') || !!node?.isContentEditable; };
const failure = (what: string, error: unknown) => (error instanceof Error ? `Could not ${what}: ${error.message}` : `Could not ${what}.`);

/** Goes from page to page of a PDF, and to the PDF itself. */
function pageBar({ page, count, go, step: move, openFile }: NonNullable<RegionEditorOptions['pages']>): { bar: HTMLElement; news: RegionEditorHandle['setPages'] } {
  const bar = element('div', 'region-editor__group region-editor__pages'); bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Pages');
  const step = (icon: string, label: string, by: number) => { const button = iconButton(icon, label, 'region-editor__page-step'); button.setAttribute(STEPS_ATTRIBUTE, label); button.addEventListener('click', () => move(by)); return button; };
  const field = element('input', 'region-editor__page'); field.type = 'number'; field.min = '1'; field.value = String(page); field.inputMode = 'numeric';
  const take = () => { const to = Math.round(Number(field.value)); if (to === page || !(to >= 1 && to <= count)) field.value = String(page); else go(to); };
  // Typed digits take the place of the number. The browser puts the cursor of a click into the field after the click.
  field.addEventListener('focus', () => field.select()); field.addEventListener('click', () => window.setTimeout(() => field.select())); field.addEventListener('change', take);
  const all = element('span', 'region-editor__page-count'), before = step('chevron-left', 'Previous page', -1), after = step('chevron-right', 'Next page', 1);
  /** Lies over the image, so that no button moves from under a second quick press. */
  const says = element('div', 'region-editor__page-news'); says.setAttribute('role', 'status');
  const setCount = (now: number) => { count = now; field.max = String(count); field.setAttribute('aria-label', `Page, 1 to ${count}`); all.textContent = `of ${count}`; before.disabled = page <= 1; after.disabled = page >= count; };
  const file = iconButton('file-text', 'Open the PDF at this page', 'region-editor__page-file'); file.addEventListener('click', openFile);
  setCount(count); bar.append(before, field, all, after, file, says);
  return { bar, news: (news) => { if ('count' in news) { setCount(news.count); return; } says.textContent = news.says ?? ''; says.classList.toggle('is-opening', news.isOpening); if (!news.isOpening) field.value = String(page); } };
}

export function mountRegionEditor(container: HTMLElement, options: RegionEditorOptions): RegionEditorHandle {
  const root = element('section', 'region-editor');
  root.setAttribute('aria-label', 'Region editor'); root.tabIndex = -1; onePress(root);
  container.append(root);

  // Toolbar: the drawing tools on the left, then the image's own controls.
  const toolbar = element('div', 'region-editor__toolbar');
  const tools = element('div', 'region-editor__group'); tools.setAttribute('role', 'group'); tools.setAttribute('aria-label', 'Tools');
  const toolButtons: Record<Mode, HTMLButtonElement> = {
    select: iconButton('mouse-pointer-2', 'Select (V)', 'region-editor__tool'),
    rect: iconButton('square', 'Draw rectangle (R)', 'region-editor__tool'),
    polygon: iconButton('pentagon', 'Draw polygon (P)', 'region-editor__tool'),
  };
  for (const [name, button] of Object.entries(toolButtons)) { button.dataset.tool = name; tools.append(button); }
  const historyGroup = element('div', 'region-editor__group'); historyGroup.setAttribute('role', 'group'); historyGroup.setAttribute('aria-label', 'History');
  const wayButtons = { undo: iconButton('undo-2', 'Undo', 'region-editor__history'), redo: iconButton('redo-2', 'Redo', 'region-editor__history') };
  for (const [name, button] of Object.entries(wayButtons)) { button.dataset.action = name; button.setAttribute(STEPS_ATTRIBUTE, ''); historyGroup.append(button); }
  historyGroup.hidden = !options.history;
  // Where things are, in pixels. It changes with each repeat of a held key, so a screen reader gets the status line instead.
  const place = element('div', 'region-editor__place'); place.setAttribute('aria-hidden', 'true'); place.dir = 'ltr';
  const sourceButton = iconButton('file-text', 'Open source note', 'region-editor__source');
  sourceButton.dataset.action = 'source'; sourceButton.hidden = !options.onOpenArticle;
  const zoomGroup = element('div', 'region-editor__group'); zoomGroup.setAttribute('role', 'group'); zoomGroup.setAttribute('aria-label', 'Zoom');
  const zoomOutButton = iconButton('zoom-out', 'Zoom out (−)', 'region-editor__zoom'); zoomOutButton.dataset.action = 'zoom-out';
  const zoomLevel = element('span', 'region-editor__zoom-level');
  const zoomInButton = iconButton('zoom-in', 'Zoom in (+)', 'region-editor__zoom'); zoomInButton.dataset.action = 'zoom-in';
  for (const button of [zoomOutButton, zoomInButton]) button.setAttribute(STEPS_ATTRIBUTE, '');
  const fitButton = iconButton('maximize', 'Whole image, and back (0)', 'region-editor__zoom'); fitButton.dataset.action = 'fit';
  zoomGroup.append(zoomOutButton, zoomLevel, zoomInButton, fitButton);
  const pageGroup = options.pages && pageBar(options.pages); toolbar.classList.toggle('has-pages', !!pageGroup);
  toolbar.append(tools, historyGroup, place, ...(pageGroup ? [pageGroup.bar] : []), sourceButton, zoomGroup);

  // The image, the shapes over it, and the handles over those.
  const body = element('div', 'region-editor__body');
  const viewport = element('div', 'region-editor__viewport');
  // The keys for the image work here, so a screen reader must hand them over and must have a name to say.
  viewport.tabIndex = 0; viewport.setAttribute('role', 'application');
  viewport.setAttribute('aria-description', 'Draw and change regions with the arrow keys. Press the question mark for all keys.');
  const nameImage = () => { const { path, width, height } = options.source; viewport.setAttribute('aria-label', `Image ${sayName(path)}, ${width} by ${height} pixels`); };
  nameImage();
  const stage = element('div', 'region-editor__stage');
  // Obsidian opens a sidebar on a sideways swipe unless an element under the finger has this.
  // Only the image has it, so swipes work elsewhere.
  stage.dataset.ignoreSwipe = 'true';
  const image = element('img', 'region-editor__image');
  image.width = options.source.width; image.height = options.source.height;
  image.src = options.imageUrl; image.alt = options.source.path;
  const svg = svgElement('svg');
  svg.classList.add('region-editor__overlay'); svg.setAttribute('viewBox', '0 0 1 1');
  svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Image regions'); askTooltipAtOnce(svg);
  const handleLayer = element('div', 'region-editor__handles');
  const cross = element('div', 'region-editor__cross'), upright = element('div', 'region-editor__cross-line is-upright'), level = element('div', 'region-editor__cross-line is-level'), ring = element('div', 'region-editor__cross-ring');
  cross.hidden = true; cross.append(upright, level, ring);
  stage.append(image, svg, handleLayer, cross); viewport.append(stage);

  // The region list.
  const sidebar = element('div', 'region-editor__sidebar');
  const heading = element('div', 'region-editor__sidebar-heading');
  const headingText = element('span'); headingText.textContent = 'Regions';
  const count = element('span', 'region-editor__count');
  heading.append(headingText, count);
  const numbered = iconButton('list-ordered', 'Make a numbered picture', 'region-editor__numbered'); numbered.hidden = !options.onNumbered; numbered.addEventListener('click', () => options.onNumbered?.()); heading.append(numbered);
  const empty = element('p', 'region-editor__empty');
  empty.textContent = options.pages ? 'No regions on this page yet. Draw one.' : 'No regions yet. Draw one on the image.';
  const list = element('div', 'region-editor__list');
  list.setAttribute('role', 'list'); list.setAttribute('aria-label', 'Regions');
  const notice = element('div', 'region-editor__notice');
  const showEmpty = () => { empty.hidden = regions.length > 0 || !notice.hidden; };
  const showNotice = () => keepingFocus(() => { notice.replaceChildren(); options.renderNotice?.(notice); notice.hidden = !notice.childElementCount; showEmpty(); });
  sidebar.append(heading, notice, empty, list);
  body.append(viewport, sidebar);

  // What to do next, and the keys that do it.
  const footer = element('div', 'region-editor__footer');
  const status = element('div', 'region-editor__status');
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const keys = element('div', 'region-editor__keys');
  for (const [key, label] of [['V', 'select'], ['R', 'rectangle'], ['P', 'polygon'], ['Esc', 'cancel'], ...(options.history ? [[UNDO_KEYS.undo, 'undo']] : [])]) {
    const pair = element('span'), kbd = element('kbd'); kbd.textContent = key; pair.append(kbd, ` ${label}`); keys.append(pair, ' ');
  }
  if (options.onKeys) {
    const all = element('button', 'region-editor__all-keys'); all.type = 'button'; all.textContent = 'All keys (?)';
    all.addEventListener('click', () => options.onKeys?.()); footer.append(status, keys, all);
  } else footer.append(status, keys);
  root.append(toolbar, body, footer);

  const regions = [...options.regions];
  let mode: Mode = regions.length ? 'select' : 'rect';
  let selectedId = options.selectedId;
  /** What the owner selected last. Its note can be away for a moment, while a sync writes it: then nothing is selected, and no copy takes its place. */
  let chosen: RegionRef | undefined;
  /** A part that is drawn again can draw another one with it. Only the outer one gives the focus back. */
  let isRedrawing = false;
  /** Where the list was scrolled to. To ask for it later would make the browser lay out all rows first. */
  let listTop = 0;
  /** Which region each row of the list is. */
  const rows = new WeakMap<Element, RegionRef>();
  /** Until the owner takes a tool or draws, the tool follows whether there are regions. */
  let toolChosen = false;
  let drawingStart: Point | undefined, drawingEnd: Point | undefined;
  let drawingShape: SVGElement | undefined;
  let polygonPoints: Point[] = [];
  let namer: HTMLElement | undefined;
  /** The shape that waits for a name, and the field for it. */
  let finished: { geometry: Geometry; input: HTMLInputElement; isPointed: boolean; look(): boolean } | undefined;
  /** The crosshair of the keyboard, once an arrow key was pressed; the first corner that it placed; the copy of a shape that it carries. */
  let cursor: Point | undefined, corner: Point | undefined, carried: Geometry | undefined;
  /** The mouse button is down, and brings the corner or the copy to its place. */
  let isPlacing = false;
  /** What the arrow keys move: a corner or a point of the selected region, or all of it when undefined. */
  let held: number | undefined;
  /** A step of the selected region that is on the screen and not in its note yet. */
  let nudge: { region: Region; geometry: Geometry; shape?: SVGElement; movement?: object } | undefined;
  /** Presses of arrow keys that are one movement for a person, and so one step to undo; and when the last of them was saved. */
  let movement: object = {}, movedAt = 0;
  /** What was pressed while such a step is saved, in order. */
  let waiting: KeyboardEvent[] = [];
  /** The step whose save is under way, and that save. */
  let sending: { region: Region; geometry: Geometry } | undefined, saved: Promise<void> = Promise.resolve();
  /** A polygon with a point from the keyboard: its places are exact. */
  let isKeyed = false;
  /** While the editor opens, and while it puts a draft back: what it holds then is not news about the draft. */
  let isResuming = true, isOpening = true;
  /** The field of numbers, and the shape it was opened for. */
  let numbers: { box: HTMLElement; input: HTMLInputElement; from?: Origin; opened: string; look(): boolean } | undefined;
  /**
   * The shape to keep in view while the on-screen keyboard comes and goes, and the corner of the
   * image that was at the corner of the viewport, both in fractions, so the view returns to it.
   */
  let follow: { geometry: Geometry; corner: Point } | undefined;
  /** Ends a rename in the list; false restores the old name. A name that came back is only saved by Enter in its field. */
  let endRename: ((keep: boolean) => void) | undefined;
  let renaming: { from: Origin; input: HTMLInputElement; look(): void } | undefined;
  let redrawing: Region | undefined;
  /** The region as it was when its redraw began. A sync can bring another shape or name meanwhile. */
  let redrawnFrom: Origin | undefined;
  /** Names that came back, or that met a newer one, and that nobody saved yet. The rows of their regions show them. */
  let unsavedNames: Array<{ from: Origin; name: string }> = [];
  /** The question which of two shapes or names stands. It goes when it is answered, or when there is nothing to ask any more. */
  let question: { el: HTMLElement; says: string } | undefined;
  /** The save of a drawn shape that is under way. */
  let drawingSave: Promise<void> | undefined;
  /** `grip` is where the handle was when a finger took it from a distance: it moves with the finger, not to it. */
  let drag: { region: Region; handle?: number; grip?: Point; from: Point; screen: Point; geometry: Geometry; moved: boolean; at?: Point } | undefined;
  /** The last pointer was a finger or a pen: reach is larger, and what a keyboard does has a button. */
  let touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  /** The bar that takes the toolbar's place while a finger draws a polygon or names a shape. */
  let dock: HTMLElement | undefined;
  let lastTap = 0;
  let saving = false;
  /** Steps asked for while a save was under way, in order; taken when it ends. */
  let asked: Way[] = [];
  /** Polygon points taken back while the polygon is drawn, for redo. */
  let takenPoints: Point[] = [];
  /** The key that is held down began in a drawing, so its repeats stop there and do not reach saved changes. */
  let heldInDrawing = false;
  /** Regions handed over during a drag, a save or a rename; applied when it ends. A redraw would end the rename half typed. */
  let pending: Region[] | undefined;
  let destroyed = false;
  const cleanups: Array<() => void> = [];

  const listen = (target: EventTarget, event: string, handler: EventListener, opts?: AddEventListenerOptions) => {
    target.addEventListener(event, handler, opts); cleanups.push(() => target.removeEventListener(event, handler, opts));
  };
  listen(sidebar, 'scroll', () => { listTop = sidebar.scrollTop; }, { passive: true });
  /** For nodes rebuilt while the editor is open: they take their listeners with them. */
  const on = (target: EventTarget, event: string, handler: EventListener) => target.addEventListener(event, handler);
  const setStatus = (message: string) => { if (!destroyed) status.textContent = message; };
  const hint = () => { const hints = touch ? TOUCH_HINTS : HINTS; setStatus(redrawing && mode !== 'select' ? `Redraw “${redrawing.title}”. ${hints[mode]}` : hints[mode]); };
  /** In fractions of the image; outside 0 to 1 when the pointer is beside it. */
  const unboundedPoint = (event: MouseEvent): Point => {
    const bounds = svg.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
  };
  const pointFromEvent = (event: MouseEvent): Point => normalizePoint(unboundedPoint(event));
  const screenDistance = (a: Point, b: Point) => {
    const bounds = svg.getBoundingClientRect();
    return Math.hypot((a.x - b.x) * bounds.width, (a.y - b.y) * bounds.height);
  };
  /** From the bottom up: the smallest lies on top, so no region can be hidden under a larger one. */
  const stacked = () => [...regions].sort((a, b) => geometryArea(b.geometry) - geometryArea(a.geometry));
  const regionById = (id: string | undefined) => regions.find((region) => region.id === id);
  /** The region that is meant by one that was seen or taken before. */
  const current = (ref: RegionRef | undefined) => {
    if (!ref || !options.currentOf) return regionById(ref?.id);
    const now = options.currentOf(ref);
    return now && regions.find((region) => region.notePath === now.notePath);
  };
  const isSameShape = (a: Region, b: Region) => JSON.stringify(a.geometry) === JSON.stringify(b.geometry);
  /** Puts a region in the place of the one that was changed. */
  const put = (was: Region, now: Region) => { const index = regions.findIndex((region) => region.id === now.id || region.notePath === was.notePath); if (index >= 0) regions[index] = now; else regions.push(now); };
  const shapeFor = (id: string) => Array.from(svg.querySelectorAll<SVGElement>('.region-editor__region')).find((node) => node.dataset.regionId === id);
  const itemFor = (id: string) => Array.from(list.querySelectorAll<HTMLElement>('.region-editor__item')).find((node) => node.dataset.regionId === id);

  /**
   * Draws a part again and gives the focus back to the same control. Without it the focus is on the page, and a person who
   * works with keys must start at the first button again. The list stays where it was scrolled to, and so does a zoomed image.
   */
  const keepingFocus = (redraw: () => void) => {
    if (isRedrawing) { redraw(); return; }
    const active = root.ownerDocument.activeElement as HTMLElement | null, part = active && !isTextField(active) ? [list, notice].find((one) => one.contains(active)) : undefined;
    const scrollTop = part ? sidebar.scrollTop : listTop;
    const row = active?.closest('.region-editor__item'), ref = row ? rows.get(row) : undefined, text = active?.textContent;
    const kind = active && (Array.from(active.classList).find((one) => one.startsWith('region-editor__')) ?? active.className);
    const view = part && (lostView ?? { left: viewport.scrollLeft, top: viewport.scrollTop });
    isRedrawing = true; try { redraw(); } finally { isRedrawing = false; }
    if (scrollTop && sidebar.scrollTop !== scrollTop) sidebar.scrollTop = scrollTop;
    if (!active || !part || active.isConnected || destroyed) return;
    const region = current(ref), scope = part === notice ? notice : region && itemFor(region.id);
    const alike = Array.from(scope?.querySelectorAll<HTMLElement>('button, a') ?? []).filter((one) => one.classList.contains(kind!) || one.className === kind);
    (alike.find((one) => one.textContent === text) ?? alike[0] ?? scope?.querySelector<HTMLElement>('.region-editor__item-title') ?? viewport).focus({ preventScroll: true });
    if (view && (viewport.scrollTop !== view.top || viewport.scrollLeft !== view.left)) lostView = view;
  };

  // Drawing ---------------------------------------------------------------

  const closeDock = () => { dock?.remove(); dock = undefined; root.classList.remove('is-docked'); };
  const openDock = (...children: HTMLElement[]) => {
    closeDock();
    dock = element('div', 'region-editor__dock'); dock.append(...children);
    toolbar.after(dock); root.classList.add('is-docked');
  };
  const discardButton = () => {
    const discard = iconButton('x', 'Discard', 'region-editor__discard');
    on(discard, 'click', cancelDrawing);
    return discard;
  };
  const dockButton = (label: string, action: () => void) => {
    const button = element('button', 'region-editor__confirm mod-cta');
    button.type = 'button'; button.textContent = label; on(button, 'click', action);
    return button;
  };
  /**
   * A pointer is down, so nothing in the list may move: the press that leaves a field would come up on another row than it
   * went down on, and select nothing. What waits for that is done when the pointer is up.
   */
  let isPressing = false; const afterPress: Array<() => void> = [];
  const whenStill = (act: () => void) => { if (isPressing) afterPress.push(act); else act(); };
  /** How to stop listening for the end of the press. */
  let upHere: AbortController | undefined;
  const endPress = () => {
    upHere?.abort(); upHere = undefined; if (!isPressing) return;
    // The click comes after the pointer is up, for a finger a moment later.
    isPressing = false; window.setTimeout(() => { if (!destroyed && !isPressing) for (const act of afterPress.splice(0)) act(); }, 50);
  };
  const closeQuestion = () => {
    const el = question?.el; question = undefined;
    if (!el) return;
    if (list.contains(el)) { el.classList.add('is-over'); whenStill(() => el.remove()); } else el.remove();
  };
  /**
   * Asks which of two stands, in a box where both can be read, with a button for each. Enter in the field is no answer:
   * it is what a person presses without looking up.
   */
  const ask = (box: HTMLElement, says: string, theirs: [label: string, act: () => void], mine: [label: string, act: () => void]) => {
    if (question?.says === says && question.el.parentElement === box) return;
    closeQuestion();
    const el = element('div', 'region-editor__question'), words = element('div'), answers = element('div', 'region-editor__actions');
    words.textContent = says; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'Which one stands?');
    for (const [label, act] of [theirs, mine]) { const button = element('button', 'region-editor__answer'); button.type = 'button'; button.textContent = label; on(button, 'click', () => { closeQuestion(); act(); }); answers.append(button); }
    el.append(words, answers); const row = box.querySelector('.region-editor__item-row'); if (row) row.after(el); else box.append(el); question = { el, says };
    // The last row of a long list has no room below it. The place is noted now: the event of a scroll comes later than the next redraw.
    if (list.contains(el)) whenStill(() => { if (question?.el === el) { el.scrollIntoView?.({ block: 'nearest' }); listTop = sidebar.scrollTop; } });
    setStatus(`${says} Choose which one stands.`);
  };
  const closeNamer = () => {
    if (finished) closeQuestion();
    if (namer) { closeDock(); follow = undefined; }
    namer?.remove(); namer = undefined; finished = undefined; root.classList.remove('is-naming');
  };
  const closeNumbers = () => { if (!numbers) return; closeQuestion(); if (numbers.box.parentElement === dock) closeDock(); numbers.box.remove(); numbers = undefined; };
  const resetDrawing = () => {
    drawingStart = drawingEnd = undefined; polygonPoints = []; takenPoints = []; corner = carried = undefined; isPlacing = isKeyed = false;
    drawingShape?.remove(); drawingShape = undefined; closeNamer(); closeNumbers(); drawPolygon(); keepDraft();
  };
  /** Something is drawn, or typed for a shape, and is in no note yet. */
  const isUnfinished = () => !!(drawingStart || polygonPoints.length || namer || corner || carried || numbers);
  const setMode = (next: Mode) => {
    const isDropped = isUnfinished();
    if (next === 'select') redrawing = undefined;
    if (next !== mode) cursor = held = undefined;
    mode = next; resetDrawing();
    for (const [name, button] of Object.entries(toolButtons)) {
      button.setAttribute('aria-pressed', String(name === mode)); button.classList.toggle('is-active', name === mode);
    }
    root.classList.toggle('is-drawing', mode !== 'select');
    renderHandles(); showCross(); hint(); if (isDropped) setStatus(`Drawing discarded. ${status.textContent}`);
  };
  /** Discards a drawing in progress. False when there was none, so Escape may close the editor. */
  const cancel = () => { if (!isUnfinished() && !redrawing) return false; cancelDrawing(); return true; };
  const cancelDrawing = () => { const wasRedrawing = redrawing; resetDrawing(); setMode(wasRedrawing || regions.length ? 'select' : mode); setStatus('Drawing discarded.'); keepFocus(); };
  /** A removed field leaves the focus on the page, where keys are not ours. Never takes it from another place. */
  const keepFocus = () => { const active = root.ownerDocument.activeElement; if (!destroyed && (!active || active === root.ownerDocument.body)) focusImage(); };
  const focusImage = () => viewport.focus({ preventScroll: true });

  /**
   * Asks before a typed name is changed to one that works; the same request again is the yes. The
   * field keeps what was typed: text put there by code would break the field's own Ctrl+Z.
   */
  const nameAgreement = (input: HTMLInputElement, current?: string) => {
    let offered: string | undefined;
    on(input, 'input', () => { offered = undefined; });
    return (how: string): { name: string; ask?: string } => {
      const typed = tidyName(input.value), name = noteName(typed);
      if (typed === name || typed === current) return { name: typed };
      if (offered === name) return { name };
      offered = name;
      return { name, ask: `“${typed}” does not work as a note name. ${how} to save “${name}”.` };
    };
  };
  /**
   * Asks for a name beside the finished shape. Enter saves it; Escape discards it. After a mouse (`isPointed`) the
   * field stays at the shape and the image does not move. After keys or numbers the shape can be anywhere, so the field
   * goes to where it is seen.
   */
  const askForName = (geometry: Geometry, { typed, takesFocus = true, isPointed = false }: { typed?: string; takesFocus?: boolean; isPointed?: boolean } = {}) => {
    closeNamer(); closeDock();
    const box = cropBox(geometry);
    namer = element('div', 'region-editor__namer');
    const input = element('input'); input.type = 'text'; input.autocomplete = 'off';
    input.placeholder = 'Name this region'; input.setAttribute('aria-label', 'Region name');
    input.value = typed ?? redrawing?.title ?? '';
    const note = element('div', 'region-editor__namer-note'), agree = nameAgreement(input, redrawing?.title), field = namer, save = () => saveDrawing(geometry, input, note, agree);
    /** Compares the region that is drawn again with what it was at the beginning. True when a person must choose first. */
    const look = (): boolean => {
      const from = redrawnFrom, now = redrawing && current(redrawing);
      if (!from || !now) return false;
      // Nobody typed another name, so the field offers the one that the region has now.
      if (now.title !== from.title && input.value === from.title) { input.value = from.title = now.title; setStatus(`The region is called “${now.title}” now.`); keepDraft(); }
      const has = formatShape(now.geometry), isReshaped = has !== from.shape && has !== formatShape(geometry), isRenamed = now.title !== from.title && now.title !== tidyName(input.value);
      if (!isReshaped && !isRenamed) { if (question) closeQuestion(); return false; }
      const says = [isReshaped ? `“${from.title}” has another shape since you began: ${placeInFigures(now.geometry, options.source)}, the solid line. Yours is the dashed line.` : '', isRenamed ? `${isReshaped ? 'It' : `“${from.title}”`} is called “${now.title}” since then.` : ''].filter(Boolean).join(' ');
      ask(field, says, ['Keep the newer one', () => { cancelDrawing(); setStatus(`“${now.title}” stays as it is. Your shape was not used.`); }], ['Use mine', () => { redrawnFrom = originOf(now); void save(); }]);
      if (!isPointed && !touch) putInView(field);
      return true;
    };
    finished = { geometry, input, isPointed, look };
    namer.append(input, note);
    if (touch) {
      // Beside the shape, the field would be under the on-screen keyboard. The top of the editor never is.
      input.enterKeyHint = 'done'; handleLayer.replaceChildren();
      openDock(discardButton(), namer, dockButton('Save', () => void save()));
      root.classList.add('is-naming');
      keepInView(geometry);
    } else {
      namer.style.left = `${box.x * 100}%`; namer.style.top = `${(box.y + box.height) * 100}%`;
      note.textContent = 'Enter to save · Esc to discard';
      stage.append(namer); if (!isPointed) putInView(namer);
    }
    on(input, 'keydown', ((event: KeyboardEvent) => {
      // While an input method composes a word, Enter takes the word.
      if (event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); void save().then(() => { if (namer && !isPointed) putInView(namer); }); }
    }) as EventListener);
    on(input, 'input', keepDraft); keepDraft(); showCross(); showPlace(geometry);
    if (takesFocus) input.focus({ preventScroll: true });
    setStatus(touch ? 'Name the region.' : 'Name the region, then press Enter.'); look();
  };
  const saveDrawing = async (geometry: Geometry, input: HTMLInputElement, note: HTMLElement, agree: ReturnType<typeof nameAgreement>) => {
    if (saving) return;
    if (finished?.look()) { setStatus(`${question!.says} Choose which one stands.`); return; }
    const { name: title, ask } = agree(touch ? 'Select Save again' : 'Press Enter');
    if (ask) { note.textContent = ask; note.classList.add('is-error'); input.focus(); return; }
    if (!title) { note.textContent = touch ? 'Type a name first.' : 'Type a name, then press Enter.'; note.classList.add('is-error'); input.focus(); return; }
    saving = true; input.disabled = true; setStatus('Saving region…'); let failed = false, isSaved: () => void;
    drawingSave = new Promise((done) => { isSaved = done; });
    try {
      const target = redrawing;
      const saved = target && options.onUpdate ? await options.onUpdate(target, geometry, title) : await options.onCreate(geometry, title);
      // The tab closed meanwhile. Its draft was no other editor's until now, and ends here.
      if (destroyed) { options.onDraft?.(undefined); return; }
      put(target ?? saved, saved);
      const corner = follow?.corner;
      redrawing = undefined; resetDrawing(); renderAll(); setMode('select'); select(saved, 'none'); keepFocus();
      // The keyboard closes after this, and the list comes back: keep following until the next touch.
      if (corner) { keepInView(saved.geometry, corner); showFollowed(); }
      setStatus(target ? `Saved “${saved.title}”.` : `Saved “${saved.title}”. Its note is ${saved.notePath}.`);
    } catch (error) { asked = []; input.disabled = false; note.textContent = failure('save the region', error); note.classList.add('is-error'); failed = true; }
    finally { saving = false; drawingSave = undefined; isSaved!(); if (failed && !destroyed) { const active = root.ownerDocument.activeElement; if (!active || active === root.ownerDocument.body) input.focus({ preventScroll: true }); } settle(); }
  };
  /** A shape from the pointer. Close to an image of more than 5,000 pixels a person aims finer than four decimals can say. */
  const aimed = <G extends Geometry>(geometry: G): G => (sight.zoom > COARSE_ZOOM ? exact(geometry, options.source) : geometry);
  /** Why nothing came of a rectangle that a person did see: close to a scan it can be large on the screen and still too small for a note. A click is no rectangle. */
  const refusalOf = (geometry: Geometry, travelled: number) => (travelled >= TOUCH_THRESHOLD ? tooSmall(geometry, options.source) : undefined);
  const finishPolygon = () => {
    const geometry = aimed(normalizePolygon(polygonPoints));
    if (polygonPoints.length < 3) { setStatus('Place at least three points.'); return; }
    if (!geometryIsUsable(geometry)) { tell(tooSmall(geometry, options.source)!); return; }
    drawingShape?.remove(); drawingShape = svgElement('polygon'); drawingShape.classList.add('region-editor__draft');
    drawShape(drawingShape, geometry); svg.append(drawingShape);
    if (isKeyed) askForName(polygonOf(geometry.points, options.source)); else askForName(geometry, { isPointed: true });
  };

  /** The place of each region that this editor has shown. What is under the pointer stays there when a sync brings an older region: that one goes last until the image is opened again. */
  const places = new Map(regions.map(({ id }, at) => [id, at]));
  const inPlace = (all: readonly Region[]) => { for (const { id } of [...regions, ...all]) if (!places.has(id)) places.set(id, places.size); return [...all].sort((a, b) => places.get(a.id)! - places.get(b.id)!); };
  /** Takes the regions as the plugin now reads them, keeping the selection when it still exists. */
  const applyRegions = (given: Region[]) => {
    const next = inPlace(given);
    if (JSON.stringify(next) === JSON.stringify(regions)) return;
    regions.splice(0, regions.length, ...next);
    renderAll(); finished?.look(); numbers?.look();
    // A tab that Obsidian restores at its start opens before the notes are read.
    if (!toolChosen && regions.length && mode !== 'select' && !isUnfinished()) setMode('select');
  };
  const settle = () => {
    if (pending && !drag && !saving && !endRename && !nudge) { const next = options.currentRegions?.() ?? pending; pending = undefined; applyRegions(next); }
    showHistory();
    if (saving || destroyed) return;
    if (nudge && !pressed.size) { void saveNudge(); return; }
    const way = nudge ? undefined : asked.shift();
    if (way) { void step(way); return; }
    takeTurns();
  };

  // Undo and redo ---------------------------------------------------------

  const showHistory = () => {
    if (destroyed) return;
    for (const [way, button] of Object.entries(wayButtons) as Array<[Way, HTMLButtonElement]>) {
      const verb = way === 'undo' ? 'Undo' : 'Redo', what = options.history?.next(way);
      const label = what ? `${verb} the ${what} (${UNDO_KEYS[way]})` : `Nothing to ${way}`;
      // Not `disabled`: that would drop the focus, and the reason, for a keyboard or a screen reader.
      button.setAttribute('aria-disabled', String(!what)); button.setAttribute('aria-label', label); setTooltip(button, label);
    }
  };
  /** Says something about a change to a region, in a notice where the status line has no room. */
  const tell = (message: string) => { setStatus(message); if (getComputedStyle(footer).display === 'none') options.notify?.(message); };
  /** What a drawing in progress does with a step. True when the step was for the drawing. */
  const stepDrawing = (way: Way) => {
    if (nudge) { if (way === 'undo') cancelNudge(); return true; }
    if (drag || drawingStart || namer || carried || numbers) {
      if (way === 'redo') return true;
      if (!touches.cancel() && drag) cancelDrag();
      if (!cancel()) setStatus('The change was not made.');
      return true;
    }
    if (mode === 'polygon' && way === 'undo' && polygonPoints.length) { takenPoints.push(polygonPoints.pop()!); drawPolygon(); setStatus('Took back the last point.'); return true; }
    if (mode === 'polygon' && way === 'redo' && takenPoints.length) { polygonPoints.push(takenPoints.pop()!); drawPolygon(); setStatus('Placed the point again.'); return true; }
    if (corner) { if (way === 'undo') { corner = undefined; drawingShape?.remove(); drawingShape = undefined; keepDraft(); showCross(); setStatus('Took back the first corner.'); } return true; }
    if (redrawing) { if (way === 'undo') cancelDrawing(); return true; }
    return false;
  };
  const step = async (way: Way, repeated = false) => {
    const { history } = options;
    if (!history || destroyed) return;
    if (!repeated) heldInDrawing = false;
    if (saving) { asked.push(way); return; }
    if (endRename) { endRename(true); if (saving) { asked.push(way); return; } }
    if (stepDrawing(way)) { heldInDrawing = true; return; }
    if (repeated && heldInDrawing) return;
    takenPoints = [];
    saving = true;
    try {
      const taken = await history[way]();
      if (destroyed) return;
      if (options.currentRegions) { pending = undefined; applyRegions(options.currentRegions()); }
      if (!taken) { setStatus(`Nothing to ${way}.`); return; }
      const region = regionById(taken.region?.id);
      select(region, 'none');
      if (region) { itemFor(region.id)?.scrollIntoView?.({ block: 'nearest' }); keepInView(region.geometry); showFollowed(); }
      tell(taken.message);
    } catch (error) { asked = []; tell(error instanceof Error ? error.message : `Could not ${way}.`); }
    finally { saving = false; keepFocus(); settle(); }
  };

  // Selection and the list ------------------------------------------------

  /** Scrolls a region to the middle of the viewport, when the owner has zoomed in. The zoom stays where it is. */
  const reveal = (geometry: Geometry) => {
    lostView = undefined;
    const box = cropBox(geometry);
    viewport.scrollTo?.({ left: (box.x + box.width / 2) * stage.clientWidth - viewport.clientWidth / 2, top: (box.y + box.height / 2) * stage.clientHeight - viewport.clientHeight / 2 });
    sight.scrolled();
  };
  const cornerOfView = (): Point => ({ x: viewport.scrollLeft / (stage.clientWidth || 1), y: viewport.scrollTop / (stage.clientHeight || 1) });
  const keepInView = (geometry: Geometry, corner = cornerOfView()) => { follow = { geometry, corner }; };
  /** Puts the view back where the owner left it, then moves it no further than the shape needs. */
  const showFollowed = () => {
    if (!follow || sight.zoom <= 1) return;
    const box = cropBox(follow.geometry, stage.clientWidth, stage.clientHeight);
    const along = (start: number, from: number, size: number, room: number) => {
      const margin = Math.min(TOUCH_REACH, Math.max(0, (room - size) / 2));
      if (size > room) return from + (size - room) / 2;
      return Math.max(from + size + margin - room, Math.min(from - margin, start));
    };
    viewport.scrollTo?.({ left: along(follow.corner.x * stage.clientWidth, box.x, box.width, viewport.clientWidth), top: along(follow.corner.y * stage.clientHeight, box.y, box.height, viewport.clientHeight) });
  };
  /** Marks a region selected without rebuilding the list, so keyboard focus stays where it is. */
  const select = (region: Region | undefined, show: 'none' | 'scroll') => {
    if (region?.notePath !== chosen?.notePath) held = undefined;
    chosen = region && { id: region.id, notePath: region.notePath }; showSelected(show);
  };
  /** Shows what is selected as it is now. While the keys move a region, it is the one in hand, whatever a sync did to its note. */
  const showSelected = (show: 'none' | 'scroll' = 'none') => keepingFocus(() => {
    // While a name is typed the list is not drawn again, so its rows can be older than the notes.
    const region = (nudge ?? sending)?.region ?? current(chosen) ?? (renaming && regionById(selectedId)), first = regions[0]?.id;
    selectedId = region?.id; if (region) chosen = { id: region.id, notePath: region.notePath };
    if (region && held !== undefined && held >= handlePoints(shownOf(region)).length) held = undefined;
    for (const node of svg.querySelectorAll<SVGElement>('.region-editor__region')) node.classList.toggle('is-selected', node.dataset.regionId === selectedId);
    for (const item of list.querySelectorAll<HTMLElement>('.region-editor__item')) {
      const isSelected = item.dataset.regionId === selectedId;
      // The list is one stop of the Tab key: the selected region, or the first. The arrow keys go on from there.
      const isStop = isSelected || (!region && item.dataset.regionId === first);
      // Hundreds of rows stay as they are.
      if (!isSelected && !item.classList.contains('is-selected') && item.classList.contains('is-stop') === isStop) continue;
      item.classList.toggle('is-selected', isSelected); item.classList.toggle('is-stop', isStop);
      for (const button of item.querySelectorAll<HTMLElement>('.region-editor__item-row > button')) { button.tabIndex = isStop && !(renaming && item.contains(renaming.input)) ? 0 : -1; if (button.classList.contains('region-editor__item-title')) button.setAttribute('aria-current', String(isSelected)); }
      const details = item.querySelector<HTMLElement>('.region-editor__details')!;
      details.replaceChildren(); details.hidden = !isSelected;
      if (isSelected && region) fillDetails(region, details);
    }
    if (region) raise(region);
    renderHandles(); showPlace(); showOverview();
    if (region && show === 'scroll') reveal(region.geometry);
  });
  /** Draws a region over those with the same shape, so that the one that is selected is the one that shows. */
  const raise = (region: Region) => {
    const own = JSON.stringify(region.geometry), same = new Set(regions.filter((other) => other !== region && JSON.stringify(other.geometry) === own).map(({ id }) => id));
    if (!same.size) return;
    const shape = shapeFor(region.id), nodes = Array.from(svg.querySelectorAll<SVGElement>('.region-editor__region'));
    const above = nodes.slice(nodes.indexOf(shape!) + 1).filter((node) => same.has(node.dataset.regionId!)).at(-1);
    if (shape && above) above.after(shape);
  };
  /**
   * Which region a press at a point means, when `top` is drawn on top there. A copy of a region note lies on its region, and so does
   * a duplicate: then it is the one that is selected, not the one that came last. When none of them is selected it is not certain
   * which one is meant, so the press selects the first note and changes nothing.
   */
  const meantBy = (top: Region, point: Point): { region: Region; others: number } => {
    const selected = regionById(selectedId), same = regions.filter((region) => isSameShape(region, top));
    if (selected && (same.includes(selected) || (haveOneOrigin(selected.id, top.id) && geometryContains(selected.geometry, point)))) return { region: selected, others: 0 };
    return { region: same.find(({ id }) => !isCopyId(id)) ?? top, others: same.length - 1 };
  };
  const fillDetails = (region: Region, details: HTMLElement) => {
    const notes = element('div', 'region-editor__notes');
    options.renderDetails?.(region, notes);
    const actions = element('div', 'region-editor__actions');
    const open = element('button', 'region-editor__open-note');
    open.type = 'button'; open.textContent = 'Open note';
    on(open, 'click', () => options.onOpenNote(region));
    actions.append(open);
    const target = options.onInsert && options.insertTarget?.();
    if (target) {
      const insert = element('button', 'region-editor__insert mod-cta');
      insert.type = 'button'; insert.textContent = `Insert in ${target}`;
      on(insert, 'click', () => options.onInsert?.(region));
      actions.append(insert);
    }
    if (options.onInsertElsewhere) {
      const elsewhere = element('button', 'region-editor__insert-elsewhere');
      elsewhere.type = 'button'; elsewhere.textContent = 'Insert in…';
      setTooltip(elsewhere, 'Choose a note, and add the region at its end');
      on(elsewhere, 'click', () => options.onInsertElsewhere?.(region));
      actions.append(elsewhere);
    }
    details.append(notes, actions);
  };
  /**
   * Where a zoomed image was scrolled to, while the list below it is short: what its rows show comes a moment
   * later. The image has more room until then, so the browser scrolls it back.
   */
  let lostView: { left: number; top: number } | undefined;
  const giveViewBack = () => {
    if (!lostView) return;
    viewport.scrollTo?.(lostView);
    if (Math.abs(viewport.scrollTop - lostView.top) < 1.5 && Math.abs(viewport.scrollLeft - lostView.left) < 1.5) lostView = undefined;
  };
  const renderAll = () => keepingFocus(() => {
    showHistory();
    for (const node of svg.querySelectorAll('.region-editor__region')) node.remove();
    list.replaceChildren();
    // Its name can change while its new shape is drawn. The name field offers the one it has now.
    if (redrawing) redrawing = current(redrawing) ?? redrawing;
    for (const region of stacked()) renderShape(region);
    for (const region of regions) renderItem(region);
    count.textContent = regions.length ? String(regions.length) : '';
    showEmpty(); showSelected(); markUnsaved();
  });
  /** Shows a name that waits, in the row of its region. In the same line, so that no row moves under a pointer that left the field with a press. */
  const unsavedNameOf = (region: Region) => unsavedNames.find(({ from }) => current(from) === region);
  const markUnsaved = () => {
    for (const mark of list.querySelectorAll('.region-editor__unsaved')) mark.remove();
    for (const { from, name } of unsavedNames) {
      const region = current(from), title = region && itemFor(region.id)?.querySelector('.region-editor__item-title');
      if (!title) continue;
      const mark = element('span', 'region-editor__unsaved'); mark.textContent = `“${name}” not saved`; title.after(mark);
    }
  };
  const renderShape = (region: Region) => {
    const shape = region.geometry.type === 'rect' ? svgElement('rect') : svgElement('polygon');
    shape.classList.add('region-editor__region'); shape.dataset.regionId = region.id;
    shape.setAttribute('aria-label', region.title || 'Untitled region'); askTooltipAtOnce(shape);
    drawShape(shape, region.geometry);
    on(shape, 'pointerdown', ((event: PointerEvent) => {
      if (mode !== 'select' || saving || event.button !== 0) return;
      event.stopPropagation();
      const { region: meant, others } = meantBy(regionById(region.id)!, pointFromEvent(event));
      if (selectedId !== meant.id) select(meant, 'none');
      if (others) { tell(`${others + 1} regions have this shape. “${meant.title}” is selected now. Drag again to move it, or select another one in the list.`); return; }
      startDrag(event, meant, undefined);
    }) as EventListener);
    on(shape, 'contextmenu', ((event: MouseEvent) => { event.preventDefault(); const top = regionById(region.id); if (top) { const { region: meant } = meantBy(top, pointFromEvent(event)); select(meant, 'none'); showMenu(meant, event); } }) as EventListener);
    svg.insertBefore(shape, drawingShape ?? null);
  };
  const renderItem = (region: Region) => {
    const item = element('div', 'region-editor__item');
    item.dataset.regionId = region.id; item.setAttribute('role', 'listitem'); rows.set(item, region);
    const row = element('div', 'region-editor__item-row');
    const title = element('button', 'region-editor__item-title');
    title.type = 'button'; title.textContent = region.title || 'Untitled region';
    if (options.dragText) {
      title.draggable = true;
      on(title, 'dragstart', ((event: DragEvent) => { event.dataTransfer?.setData('text/plain', options.dragText!(now())); }) as EventListener);
    }
    const more = iconButton('more-horizontal', 'More options', 'region-editor__more');
    title.tabIndex = more.tabIndex = -1; title.setAttribute('aria-current', 'false'); row.append(title, more);
    const details = element('div', 'region-editor__details'); details.hidden = true;
    item.append(row, details); list.append(item);
    const now = () => regionById(region.id)!;
    on(title, 'click', () => { if (selectedId !== region.id) select(now(), 'scroll'); });
    on(title, 'dblclick', () => rename(now()));
    on(more, 'click', ((event: MouseEvent) => { select(now(), 'none'); showMenu(now(), event); }) as EventListener);
    on(item, 'contextmenu', ((event: MouseEvent) => { event.preventDefault(); select(now(), 'none'); showMenu(now(), event); }) as EventListener);
  };

  // Changing a saved region -----------------------------------------------

  const update = async (region: Region, geometry: Geometry, title: string, what: string) => {
    if (!options.onUpdate || saving) return;
    const inList = list.contains(root.ownerDocument.activeElement);
    saving = true; setStatus(`Saving ${what}…`);
    try {
      const saved = await options.onUpdate(region, geometry, title);
      if (destroyed) return;
      put(region, saved);
      setStatus(`Saved “${saved.title}”.`);
    } catch (error) { asked = []; setStatus(failure(`save ${what}`, error)); }
    finally { saving = false; if (!destroyed) { renderAll(); settle(); keepFocus(); if (inList && list.contains(root.ownerDocument.activeElement)) itemFor(region.id)?.scrollIntoView?.({ block: 'nearest' }); } }
  };
  /** Renames in place, as the file explorer does: Enter or leaving the field saves, Escape restores. */
  const rename = (region: Region, back?: { from: Origin; name: string }, takesFocus = true) => {
    if (!options.onUpdate) return;
    back ??= unsavedNameOf(region);
    const from = back ? { ...back.from } : originOf(region), typed = back?.name;
    const item = itemFor(region.id); const title = item?.querySelector<HTMLElement>('.region-editor__item-title');
    if (!item || !title) return;
    // The keyboard goes back to where it was: to the image after F2 there, so that the next arrow key moves the region.
    const isFromImage = isOnImage(root.ownerDocument.activeElement);
    const input = element('input', 'region-editor__rename');
    input.type = 'text'; input.value = typed ?? region.title; input.setAttribute('aria-label', 'Region name');
    unsavedNames = unsavedNames.filter((one) => one !== back && current(one.from) !== region); markUnsaved();
    /** The list is not drawn again while the field is open, so the region is asked for. */
    const latest = () => options.currentOf?.(from) ?? region;
    /** True when the region got another name meanwhile, and a person must choose first. */
    const look = (): boolean => {
      const now = latest();
      if (now.title !== from.title && input.value === from.title) { input.value = from.title = title.textContent = now.title; if (root.ownerDocument.activeElement === input) input.select(); setStatus(`The region is called “${now.title}” now.`); }
      if (now.title === from.title || now.title === tidyName(input.value)) { closeQuestion(); return false; }
      ask(item, `“${from.title}” is called “${now.title}” since you began. The name that you typed is in the field.`, ['Keep the newer one', () => finish(false)], ['Use mine', () => { from.title = now.title; submit(); }]);
      return true;
    };
    // Tab goes on from the field to the question, when there is one.
    const more = item.querySelector<HTMLElement>('.region-editor__more'); if (more) more.tabIndex = -1;
    title.replaceWith(input); renaming = { from, input, look }; if (takesFocus) { input.focus(); if (typed === undefined) input.select(); }
    on(input, 'input', keepDraft);
    const agree = nameAgreement(input, region.title);
    let done = false;
    const finish = (keep: boolean, agreed?: string) => {
      if (done) return;
      // Only Enter saves a name that came back, or one that met a newer name. What was typed stays, and its row shows it.
      const isLeft = keep && agreed === undefined && (look() || !!back) && !!tidyName(input.value) && tidyName(input.value) !== latest().title;
      done = true; endRename = renaming = undefined; if (isLeft) unsavedNames.push({ from, name: input.value });
      closeQuestion(); keepDraft();
      const typed = tidyName(input.value), next = agreed ?? typed, region = latest();
      if (more) more.tabIndex = title.tabIndex;
      input.replaceWith(title); if (isFromImage) focusImage(); else title.focus();
      if (isLeft) { markUnsaved(); setStatus(`The name “${typed}” is not saved. Rename the region to go on with it.`); }
      else if (keep && next && next !== region.title) {
        if (agreed === undefined && noteName(next) !== next) {
          const why = `The name was not changed: “${typed}” does not work as a note name. You can use “${noteName(typed)}”.`; setStatus(why);
          // The tab closed with the name in it: nobody sees the line, and the words would be gone.
          window.setTimeout(() => { if (destroyed) options.notify?.(why); }, 0);
        }
        else { title.textContent = next; void update(region, region.geometry, next, 'the name'); return; }
      } else setStatus('');
      whenStill(settle);
    };
    const submit = () => {
      if (look()) { setStatus(`${question!.says} Choose which one stands.`); return; }
      const answer = agree('Press Enter');
      if (answer.ask) { setStatus(answer.ask); input.focus(); } else finish(true, answer.name);
    };
    on(input, 'keydown', ((event: KeyboardEvent) => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault(); submit();
    }) as EventListener);
    const leave = ((event: FocusEvent) => {
      if (event.relatedTarget === input || (question && item.contains(event.relatedTarget as Node | null))) return;
      // The window lost the keyboard, not the field. For a name that is being typed this has always been its end.
      if (back && !event.relatedTarget && item.contains(root.ownerDocument.activeElement)) return;
      finish(true);
    }) as EventListener;
    on(input, 'blur', leave); on(item, 'focusout', ((event: FocusEvent) => { if (!done && question && event.target !== input) leave(event); }) as EventListener);
    endRename = finish; look();
  };
  const duplicate = async (region: Region) => {
    if (!options.onDuplicate || saving) return;
    saving = true; setStatus('Duplicating region…');
    try {
      const copy = await options.onDuplicate(region);
      if (destroyed) return;
      if (!regionById(copy.id)) regions.push(copy);
      renderAll(); select(copy, 'scroll'); setStatus(`Made “${copy.title}”, with the same shape and nothing written yet.`);
    } catch (error) { asked = []; setStatus(failure('duplicate the region', error)); }
    finally { saving = false; settle(); }
  };
  const redraw = (region: Region) => {
    if (!options.onUpdate) return;
    // A person chose this tool. News about other regions does not take it away.
    toolChosen = true; redrawing = region; redrawnFrom = originOf(region); setMode(region.geometry.type); focusImage();
  };
  const remove = async (region: Region) => {
    if (!options.onDelete || saving) return;
    saving = true;
    try {
      const says = await options.onDelete(region);
      if (!says || destroyed) return;
      const at = regions.findIndex(({ notePath }) => notePath === region.notePath), inList = !!itemFor(region.id)?.contains(root.ownerDocument.activeElement);
      if (at >= 0) regions.splice(at, 1);
      if (chosen?.notePath === region.notePath) chosen = undefined;
      renderAll(); tell(says);
      // The next region has the focus and is not selected: another Delete needs a choice first.
      if (inList) { const next = regions[Math.min(Math.max(at, 0), regions.length - 1)]; if (next) itemFor(next.id)!.querySelector<HTMLElement>('.region-editor__item-title')!.focus(); }
      keepFocus();
    } catch (error) { asked = []; setStatus(failure('delete the region', error)); }
    finally { saving = false; settle(); }
  };
  const showMenu = (shown: Region, event: MouseEvent) => {
    const menu = new Menu();
    /** The note can get another name while the menu is open. */
    const act = (work: (region: Region) => void) => (event?: MouseEvent | KeyboardEvent) => once(event, () => work(current(shown) ?? shown));
    if (options.onUpdate) menu.addItem((item) => item.setTitle('Rename').setIcon('pencil').onClick(act(rename)));
    if (options.onDuplicate) menu.addItem((item) => item.setTitle('Duplicate').setIcon('copy').onClick(act((region) => void duplicate(region))));
    menu.addItem((item) => item.setTitle('Zoom to region').setIcon('zoom-in').onClick(act((region) => { select(region, 'none'); sight.jump('region', cropBox(shownOf(region)), region.id); })));
    menu.addItem((item) => item.setTitle('Open region note').setIcon('file-text').onClick(act((region) => options.onOpenNote(region))));
    if (options.onInsertElsewhere) menu.addItem((item) => item.setTitle('Insert in note…').setIcon('file-input').onClick(act((region) => options.onInsertElsewhere?.(region))));
    if (options.onCompare) menu.addItem((item) => item.setTitle('Compare with…').setIcon('columns-2').onClick(act((region) => options.onCompare?.(region))));
    if (options.onUpdate) menu.addItem((item) => item.setTitle('Set position and size…').setIcon('ruler').onClick(act((region) => { select(region, 'none'); if (mode !== 'select') { toolChosen = true; setMode('select'); } askForNumbers(); })));
    if (options.onUpdate) menu.addItem((item) => item.setTitle('Redraw shape').setIcon('square-dashed').onClick(act(redraw)));
    menu.addItem((item) => item.setTitle('Draw same shape again').setIcon('copy-plus').onClick(act((region) => { select(region, 'none'); drawAgain(); })));
    if (options.onOpenArticle) menu.addItem((item) => item.setTitle('Open source note').setIcon('file-text').onClick(act(() => options.onOpenArticle?.())));
    if (options.onDelete) {
      menu.addSeparator();
      menu.addItem((item) => item.setTitle('Delete region').setIcon('trash-2').setWarning(true).onClick(act((region) => void remove(region))));
    }
    menu.showAtMouseEvent(event);
  };

  // Handles: drag a corner or vertex, or the whole shape, and save on release.

  /** Numbers, an undo or a sync can leave a shape with fewer points than before. Then the arrow keys hold all of it. */
  const checkHeld = (region: Region | undefined) => { if (held !== undefined && region && held >= handlePoints(shownOf(region)).length) held = undefined; };
  const renderHandles = () => {
    handleLayer.replaceChildren(); checkHeld(regionById(selectedId));
    if (polygonPoints.length && !namer) drawPolygon();
    const region = regionById(selectedId);
    if (!region || mode !== 'select' || !options.onUpdate) return;
    // What is on the screen can be ahead of what is saved.
    handlePoints(shownOf(region)).forEach((point, index) => {
      const grip = element('div', 'region-editor__handle'); grip.classList.toggle('is-held', index === held);
      grip.style.left = `${point.x * 100}%`; grip.style.top = `${point.y * 100}%`;
      on(grip, 'pointerdown', ((event: PointerEvent) => {
        if (saving || event.button !== 0) return;
        event.stopPropagation(); startDrag(event, regionById(region.id)!, index);
      }) as EventListener);
      handleLayer.append(grip);
    });
  };
  const placeHandles = (geometry: Geometry) => {
    const grips = handleLayer.querySelectorAll<HTMLElement>('.region-editor__handle'), points = handlePoints(geometry);
    if (grips.length !== points.length) { renderHandles(); return; }
    points.forEach((point, index) => { const grip = grips[index]; if (grip) { grip.style.left = `${point.x * 100}%`; grip.style.top = `${point.y * 100}%`; } });
  };
  const startDrag = (event: PointerEvent, region: Region, handle: number | undefined, grip?: Point) => {
    if (!options.onUpdate) return;
    options.onBegin?.();
    // For the arrow keys. A finger has none, and the mark would be in its way.
    held = touch ? undefined : handle; markHeld();
    drag = { region, handle, grip, from: grip ? unboundedPoint(event) : pointFromEvent(event), screen: { x: event.clientX, y: event.clientY }, geometry: region.geometry, moved: false };
    (event.target as Element).setPointerCapture?.(event.pointerId);
  };
  const moveDrag = (event: PointerEvent) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.screen.x, event.clientY - drag.screen.y) < (touch ? TOUCH_THRESHOLD : DRAG_THRESHOLD)) return;
    drag.moved = true;
    const at = drag.grip ? unboundedPoint(event) : pointFromEvent(event);
    const point = drag.grip ? { x: drag.grip.x + at.x - drag.from.x, y: drag.grip.y + at.y - drag.from.y } : at;
    drag.geometry = drag.handle === undefined
      ? translateGeometry(drag.region.geometry, point.x - drag.from.x, point.y - drag.from.y)
      : dragHandle(drag.region.geometry, drag.handle, point);
    const shape = shapeFor(drag.region.id); if (shape) drawShape(shape, drag.geometry);
    drag.at = point; placeHandles(drag.geometry); showPlace(drag.geometry);
  };
  const cancelDrag = () => { if (!drag) return; drag = undefined; renderAll(); settle(); };
  const endDrag = () => {
    if (!drag) return;
    const { region, moved, at } = drag, geometry = moved ? aimed(drag.geometry) : drag.geometry; drag = undefined;
    if (!moved) { settle(); return; }
    // A corner that was dragged past the opposite one is another corner now.
    if (held !== undefined && at && geometry.type === 'rect') held = nearestHandle(geometry, at);
    if (!geometryIsUsable(geometry)) { setStatus('The region is too small. It was not changed.'); renderAll(); settle(); return; }
    void update(region, geometry, region.title, 'the shape');
  };

  // The keyboard --------------------------------------------------------------
  //
  // Places are fractions of the image, as in a note; steps are whole pixels of it. A held arrow key is
  // one act: it draws at each repeat, and it is saved, kept and said once, when the key comes up.

  /** The keys that are down, of those that act or wait here. */
  const down = new Set<string>();
  /** The arrow keys that are down and belong to one act. */
  const pressed = new Set<string>();
  /** How to stop listening for the end of keys, and the window that is listened to. */
  let letGo: { stop: AbortController; view: Window } | undefined;
  /** The key whose turn has come after a save. It can be up by now. */
  let late: KeyboardEvent | undefined;
  const isOnImage = (target: EventTarget | null) => { const node = target as Node | null; return !node || node === root || node.nodeName === 'BODY' || (viewport.contains(node) && !isTextField(node) && node.nodeName !== 'BUTTON'); };
  /** Where a region is on the screen: under the pointer, a step ahead of its note, or as saved. */
  const shownOf = (region: Region): Geometry => (drag?.region.id === region.id ? drag.geometry : nudge?.region.notePath === region.notePath ? nudge.geometry : sending?.region.notePath === region.notePath ? sending.geometry : region.geometry);
  /** What the keyboard has drawn so far of a shape that is not finished. */
  const begun = (): Geometry | undefined => carried ?? (corner && cursor ? rectBetween(corner, cursor, options.source) : undefined);

  /** Pixels of the image from one side of the view to the other. Kept until a size changes: to ask at each move of a drag would cost a layout each time. */
  let inViewNow: number | undefined;
  const inView = () => inViewNow ??= measureView();
  const measureView = () => {
    const { width, height } = options.source, part = (view: number, all: number) => (view && all ? Math.min(1, view / all) : 1);
    return Math.max(width * part(viewport.clientWidth, stage.clientWidth), height * part(viewport.clientHeight, stage.clientHeight));
  };
  const showPlace = (geometry?: Geometry) => {
    // It needs the size of the view. To ask while hundreds of regions are being put on the page would cost a layout each time.
    if (isOpening) return;
    const region = regionById(selectedId), size = options.source, shape = geometry ?? finished?.geometry ?? begun();
    const isChosen = mode === 'select' && !!region && !!options.onUpdate, at = cursor && pixelOf(cursor, size);
    const text = shape ? placeInFigures(shape, size, isChosen ? held : undefined) : isChosen ? placeInFigures(shownOf(region), size, held) : at && mode !== 'select' ? `${at.x}, ${at.y} px` : '';
    const long = longStep(inView()), steps = text && !touch && !finished && (isChosen || cursor || carried) ? ` · arrows 1 px${long > 1 ? `, Shift ${long} px` : ''}` : '';
    place.textContent = text + steps;
  };
  const showCross = () => {
    cross.hidden = !cursor || mode === 'select' || !!finished || !!carried;
    if (!cursor || cross.hidden) return;
    upright.style.left = ring.style.left = `${cursor.x * 100}%`; level.style.top = ring.style.top = `${cursor.y * 100}%`;
  };
  /** Scrolls no further than it must, so that a place, or as much of a shape as fits, is in the view. */
  const putInSight = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => {
    if (stage.clientWidth <= viewport.clientWidth && stage.clientHeight <= viewport.clientHeight) return;
    if (!namer) follow = undefined;
    lostView = undefined;
    const picture = svg.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    const along = (start: number, length: number, low: number, high: number) => {
      const margin = Math.min(TOUCH_REACH, Math.max(0, (high - low - length) / 2));
      if (length > high - low) return start + length / 2 - (low + high) / 2;
      return start - margin < low ? start - margin - low : start + length + margin > high ? start + length + margin - high : 0;
    };
    const left = along(picture.left + x * picture.width, width * picture.width, view.left, view.left + viewport.clientWidth), top = along(picture.top + y * picture.height, height * picture.height, view.top, view.top + viewport.clientHeight);
    if (left || top) viewport.scrollBy?.({ left, top, behavior: 'instant' });
  };
  const pointInSight = ({ x, y }: Point) => putInSight({ x, y, width: 0, height: 0 });
  /** What the keys work on now. */
  const inHands = () => {
    const region = regionById(selectedId), shape = finished?.geometry ?? carried, at = (point: Point) => ({ ...point, width: 0, height: 0 });
    if (shape) return cropBox(shape);
    if (mode !== 'select') return cursor && at(cursor);
    if (!region) return undefined;
    const geometry = shownOf(region); return held === undefined ? cropBox(geometry) : at(handlePoints(geometry)[held]);
  };
  const keepSight = () => { const box = inHands(); if (box) putInSight(box); };
  /** A step of zoom. What the keys work on stays where it is on the screen, and without it the middle of the view does. */
  const zoomBy = (way: 1 | -1) => {
    const box = inHands(), at = box && sight.clientOf(box);
    lostView = undefined; sight.zoomTo(sight.after(way), at); if (at) keepSight();
  };
  /** Goes to the whole image, to its own pixels or to the region in hand; and back, when the same key comes again. */
  let offer: string | undefined;
  /** Why the zoom of a very large image ends before its pixels can be seen. */
  const limitWords = () => `This image is very large. This device shows it up to ${Math.round(sight.largest / sight.zoom * sight.scale * 100)}% of its size`;
  const jump = (to: Jump) => {
    const region = regionById(selectedId), box = inHands() ?? (region && cropBox(region.geometry)), shape = finished?.geometry ?? begun() ?? (region && shownOf(region));
    if (to === 'region' && !shape) { setStatus('Select a region first. Z shows it close up.'); return; }
    if (namer && !finished?.isPointed) follow = undefined;
    lostView = undefined; const went = sight.jump(to, to === 'region' ? cropBox(shape!) : box, to === 'region' && !finished && !begun() ? region?.id : undefined), again = touch && to === 'whole' ? 'Select the button again' : `Press ${{ whole: '0', pixels: '1', region: 'Z' }[to]} again`;
    offer = undefined; if (went === 'back') setStatus('Back where you were.');
    else if (went) setStatus(`${{ whole: 'The whole image', pixels: sight.scale > 1.01 ? 'The whole image. It has fewer pixels than the view' : sight.scale < 0.99 ? limitWords() : 'One pixel of the image is one pixel of the screen', region: region && !finished ? `“${region.title}”, close up` : 'Your shape, close up' }[to]}. ${again} to go back.`);
    // It is true only as long as the owner stays there.
    if (went === 'there') offer = status.textContent ?? undefined;
  };
  /** Moves a field that opened beside a shape to where all of it can be seen. */
  const putInView = (field: HTMLElement) => {
    if (field.parentElement !== stage || !stage.clientWidth) return;
    const now = field.getBoundingClientRect(), view = viewport.getBoundingClientRect(), at = stage.getBoundingClientRect(), gap = 8;
    const left = Math.max(view.left + gap, Math.min(now.left, view.left + viewport.clientWidth - now.width - gap)), top = Math.max(view.top + gap, Math.min(now.top, view.top + viewport.clientHeight - now.height - gap));
    if (left !== now.left) field.style.left = `${((left - at.left) / at.width) * 100}%`;
    if (top !== now.top) field.style.top = `calc(${((top - at.top) / at.height) * 100}% - ${getComputedStyle(field).marginTop})`;
  };
  const markHeld = () => handleLayer.querySelectorAll('.region-editor__handle').forEach((grip, index) => grip.classList.toggle('is-held', index === held));
  const nearestHandle = (geometry: Geometry, at: Point) => handlePoints(geometry).map((point, index) => ({ index, distance: screenDistance(point, at) })).sort((a, b) => a.distance - b.distance)[0].index;
  const drawDraft = (geometry: Geometry) => {
    const tag = geometry.type === 'rect' ? 'rect' : 'polygon';
    if (drawingShape?.localName !== tag) { drawingShape?.remove(); drawingShape = svgElement(tag); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
    drawShape(drawingShape, geometry);
  };
  /** Draws what the keyboard has begun, and the crosshair. */
  const drawBegun = () => {
    const geometry = begun();
    if (geometry) drawDraft(geometry); else if (polygonPoints.length) drawPolygon();
    showCross(); showPlace();
  };

  /** A region as it is now, for a draft: its note and id together, because a copy can have either of them later, and what it holds, to see later if that changed. */
  const originOf = (region: Region): Origin => ({ id: region.id, notePath: region.notePath, title: region.title, shape: formatShape(shownOf(region)) });
  /** The same beginning, with the note where it is now. */
  const asBegun = (from: Origin): Origin => { const now = options.currentOf?.(from) ?? current(from); return now ? { ...from, id: now.id, notePath: now.notePath } : { ...from }; };
  /** What is begun here and in no note yet. */
  const inHand = (): Draft | undefined => {
    const draft: Draft = { tool: mode, ...(redrawing && redrawnFrom ? { region: asBegun(redrawnFrom) } : {}) };
    if (finished) Object.assign(draft, { shape: finished.geometry, name: finished.input.value });
    else if (carried) draft.carried = carried;
    else if (corner) Object.assign(draft, { corner, cursor });
    else if (polygonPoints.length) Object.assign(draft, { points: polygonPoints, ...(cursor ? { cursor, isKeyed } : { isKeyed }) });
    else if (drawingStart && drawingEnd) Object.assign(draft, { corner: drawingStart, cursor: drawingEnd });
    if (numbers && numbers.input.value !== numbers.opened) { draft.numbers = numbers.input.value; if (numbers.from) draft.region = asBegun(numbers.from); }
    if (renaming && renaming.input.value !== renaming.from.title) draft.rename = { ...asBegun(renaming.from), name: renaming.input.value };
    const names = unsavedNames.map(({ from, name }) => ({ ...asBegun(from), name }));
    // The last one gets the field when it comes back.
    if (!draft.rename && names.length) draft.rename = names.pop();
    if (names.length) draft.names = names;
    return draft.shape || draft.carried || draft.corner || draft.points || draft.numbers !== undefined || draft.rename ? draft : undefined;
  };
  const keepDraft = () => { if (!destroyed && !isResuming) options.onDraft?.(inHand()); };

  /** Shows the crosshair at the last point, or in the middle of what is in view. */
  const startCross = () => {
    const last = polygonPoints[polygonPoints.length - 1], picture = svg.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    const middle = (low: number, length: number, from: number, room: number) => (length ? ((Math.max(low, from) + Math.min(low + length, from + (room || length))) / 2 - low) / length : 0.5);
    cursor = pointAt(pixelOf(last ?? { x: middle(picture.left, picture.width, view.left, viewport.clientWidth), y: middle(picture.top, picture.height, view.top, viewport.clientHeight) }, options.source), options.source);
  };
  const nextAct = () => {
    if (carried) return 'Press Space to put it here.';
    if (mode === 'rect') return corner ? 'Space finishes the rectangle.' : 'Space places the first corner.';
    return `Space places point ${polygonPoints.length + 1}${polygonPoints.length >= 3 ? ', Enter finishes' : ''}.`;
  };
  const sayPlace = () => {
    const shape = begun(), at = cursor && pixelOf(cursor, options.source), words = shape ? placeInWords(shape, options.source) : `at ${at!.x}, ${at!.y}`;
    setStatus(`${words[0].toUpperCase()}${words.slice(1)}. ${nextAct()}`);
  };

  /** Every arrow key is up, or the editor lost the keyboard: the act is over. */
  const release = () => {
    pressed.clear();
    if (destroyed) return;
    if (nudge) { if (!saving) void saveNudge(); } else if (mode !== 'select' && (cursor || carried)) { keepDraft(); sayPlace(); }
  };
  const stopKeys = () => { letGo?.stop.abort(); letGo = undefined; down.clear(); };
  /** The end of a key does not always come here: not after a switch to another window, or when a dialog opens. */
  const loseKeys = () => { stopKeys(); if (pressed.size) release(); };
  /** Listens for the end of a key, in the window where the editor is now. */
  const followEnd = (event: KeyboardEvent) => {
    const view = root.ownerDocument.defaultView!;
    if (letGo?.view !== view) {
      loseKeys(); const stop = new AbortController(), { signal } = stop; letGo = { stop, view };
      view.addEventListener('keyup', (up) => { down.delete(keyOf(up)); if (pressed.delete(keyOf(up)) && !pressed.size) release(); if (!down.size) stopKeys(); }, { capture: true, signal });
      view.addEventListener('blur', loseKeys, { signal });
      root.addEventListener('focusout', (out) => { if (!root.contains(out.relatedTarget as Node | null)) loseKeys(); }, { signal });
    }
    down.add(keyOf(event));
  };
  const press = (event: KeyboardEvent) => { if (event !== late) followEnd(event); if (down.has(keyOf(event))) pressed.add(keyOf(event)); };
  const isStep = (event: KeyboardEvent) => !!ARROWS[event.key] && !list.contains(event.target as Node | null);
  /** A key that waits for a save. Its end can come before its turn. */
  const wait = (event: KeyboardEvent) => { followEnd(event); waiting.push(event); };
  /** Gives the keys that waited their turn. Arrows that follow each other are one act; it ends here when none of them is down. */
  const takeTurns = () => {
    let isLast = false;
    while (waiting.length && !saving && !destroyed) {
      // The act before this key ends first. After its save, the turns go on.
      if (nudge && !isStep(waiting[0])) { release(); return; }
      late = waiting.shift()!; isLast = isStep(late);
      try { pressKey(late); } finally { late = undefined; }
    }
    if (isLast && !pressed.size && !saving) release();
  };

  /** An arrow key: goes through the list, or moves what is held, the region, the crosshair or the copy. */
  const pressArrow = (event: KeyboardEvent): boolean => {
    const way = ARROWS[event.key]!, target = event.target as Node | null;
    if (list.contains(target)) return !!way.y && !event.shiftKey && goInList(way.y);
    if (!isOnImage(target) && !toolbar.contains(target)) return false;
    const field = finished?.input ?? numbers?.input;
    if (field) { field.focus({ preventScroll: true }); return true; }
    if (drag || drawingStart || isPlacing) return true;
    const region = nudge?.region ?? regionById(selectedId);
    // With nothing selected the arrows scroll a zoomed image, as in any page.
    if (mode === 'select' && (!region || !options.onUpdate)) return false;
    // The repeats of a key whose act was ended or taken back.
    if (event.repeat && !pressed.size) return true;
    if (root.ownerDocument.activeElement !== viewport) focusImage();
    const long = event.shiftKey ? longStep(inView()) : 1, by = { x: way.x * long, y: way.y * long };
    press(event);
    if (mode === 'select') stepRegion(region!, by); else stepCross(by);
    return true;
  };
  const stepRegion = (region: Region, by: Point) => {
    if (nudge?.region.notePath !== region.notePath) {
      if (performance.now() - movedAt > PAUSE) movement = {};
      options.onBegin?.(); nudge = { region, geometry: shownOf(region), movement };
    }
    nudge.geometry = stepShape(nudge.geometry, held, by, options.source);
    if (!nudge.shape?.isConnected) nudge.shape = shapeFor(region.id);
    if (nudge.shape) drawShape(nudge.shape, nudge.geometry);
    placeHandles(nudge.geometry); showPlace(); keepSight();
  };
  const stepCross = (by: Point) => {
    const { source } = options;
    if (carried) carried = stepShape(carried, undefined, by, source);
    else {
      if (!cursor) startCross();
      const now = cursor!, next = pixelOf(now, source), to = pointAt({ x: next.x + by.x, y: next.y + by.y }, source);
      cursor = { x: by.x ? to.x : now.x, y: by.y ? to.y : now.y };
    }
    drawBegun(); keepSight();
  };

  /** Draws one region as it is now, and puts it in its place among the others: the smallest on top. */
  const drawRegion = (region: Region) => {
    const shape = shapeFor(region.id); if (!shape) return;
    if (region.id === selectedId) checkHeld(region);
    const geometry = shownOf(region); drawShape(shape, geometry);
    const order = stacked(), above = order[order.indexOf(region) + 1];
    svg.insertBefore(shape, (above && shapeFor(above.id)) ?? drawingShape ?? null);
    if (region.id === selectedId) { placeHandles(geometry); showPlace(); }
  };
  /** Writes a step of a region to its note: once for a held key. What is pressed meanwhile waits, or goes on from here. */
  const saveNudge = async () => {
    if (!nudge || saving) return;
    const { region, geometry, movement } = nudge; nudge = undefined; movedAt = performance.now();
    if (formatShape(geometry) === formatShape(region.geometry)) { drawRegion(region); setStatus(`Nothing changed: ${placeInWords(region.geometry, options.source, held)}.`); settle(); return; }
    if (held !== undefined && !geometryIsUsable(geometry)) { drawRegion(region); setStatus('The region is too small. It was not changed.'); settle(); return; }
    saving = true; sending = { region, geometry };
    const work = async () => {
      try {
        // The store finds the note by its path and its id together, so a copy that a sync put beside it is never written.
        const result = await options.onUpdate!(region, geometry, region.title, movement);
        put(region, result); sending = undefined; if (nudge?.region.notePath === region.notePath) nudge.region = result;
        if (destroyed) return;
        if (result.id !== region.id || result.notePath !== region.notePath) { if (chosen?.notePath === region.notePath) chosen = { id: result.id, notePath: result.notePath }; renderAll(); }
        if (!nudge) { drawRegion(result); setStatus(`Saved: ${placeInWords(result.geometry, options.source, selectedId === result.id ? held : undefined)}.`); }
      } catch (error) {
        sending = nudge = undefined; asked = []; waiting = [];
        if (!destroyed) { drawRegion(region); setStatus(failure('save the shape', error)); }
      } finally { saving = false; movedAt = performance.now(); if (!destroyed) settle(); }
    };
    await (saved = work());
  };
  const cancelNudge = () => {
    const region = nudge?.region; nudge = undefined; pressed.clear();
    if (region) drawRegion(region);
    setStatus('The change was not made.'); settle();
  };

  const goInList = (way: number): boolean => {
    const from = (root.ownerDocument.activeElement as HTMLElement).closest<HTMLElement>('.region-editor__item')?.dataset.regionId, at = regions.findIndex((region) => region.id === from);
    const next = regions[Math.max(0, Math.min(regions.length - 1, at + way))];
    if (!next) return true;
    if (next.id !== selectedId) { movement = {}; select(next, 'scroll'); }
    const item = itemFor(next.id); item?.querySelector<HTMLElement>('.region-editor__item-title')?.focus({ preventScroll: true }); item?.scrollIntoView?.({ block: 'nearest' });
    return true;
  };

  /** Space: places a corner, a point or the copy where the crosshair or the pointer has brought it. */
  const putDown = () => {
    if (carried) { const geometry = carried; drawDraft(geometry); askForName(geometry); return; }
    if (!cursor) { startCross(); drawBegun(); pointInSight(cursor!); sayPlace(); return; }
    if (mode === 'polygon') {
      const same = (point: Point | undefined) => { const a = point && pixelOf(point, options.source), b = pixelOf(cursor!, options.source); return !!a && a.x === b.x && a.y === b.y; };
      if (polygonPoints.length >= 3 && same(polygonPoints[0])) { finishPolygon(); return; }
      if (same(polygonPoints[polygonPoints.length - 1])) { setStatus(`Point ${polygonPoints.length} is here already. Move to the next place, then press Space.`); return; }
      takenPoints = []; if (!polygonPoints.length) options.onBegin?.();
      isKeyed = true; polygonPoints.push(cursor); drawBegun(); keepDraft();
      const at = pixelOf(cursor, options.source); setStatus(`Point ${polygonPoints.length} is at ${at.x}, ${at.y}. ${polygonPoints.length < 3 ? 'Move to the next place, then press Space.' : 'Enter finishes the polygon.'}`);
      return;
    }
    if (!corner) {
      options.onBegin?.(); corner = cursor; drawBegun(); keepDraft();
      const at = pixelOf(corner, options.source); setStatus(`The first corner is at ${at.x}, ${at.y}. Move to the opposite corner, then press Space.`); return;
    }
    const geometry = rectBetween(corner, cursor, options.source), problem = tooSmall(geometry, options.source);
    if (problem) { setStatus(problem); return; }
    drawDraft(geometry); askForName(geometry);
  };
  /** Brings the second corner, or the middle of the copy, to a place that the pointer shows. */
  const bringTo = (point: Point) => {
    if (carried) carried = carryTo(carried, point, options.source); else cursor = pointAt(pixelOf(point, options.source), options.source);
    drawBegun();
  };
  /** S: a copy of the shape of the selected region, for the keys, a click or a finger to bring to its place. */
  const drawAgain = () => {
    const region = regionById(selectedId);
    if (!region) { setStatus('Select a region first. S draws its shape again.'); return; }
    const geometry = shownOf(region); toolChosen = true; redrawing = undefined; setMode(geometry.type);
    options.onBegin?.(); carried = geometry; focusImage(); drawBegun(); keepSight(); keepDraft();
    setStatus(touch ? 'Tap where the middle of the shape goes.' : `The shape of “${region.title}” again. Press the arrow keys or click to bring it to its place, then press Space.`);
  };
  /** C: the arrows hold the next corner or point, and after the last one the whole region again. */
  const holdNext = (way: 1 | -1) => {
    const region = regionById(selectedId);
    if (mode !== 'select' || !region || !options.onUpdate) { setStatus('Select a region first. C then holds one corner or point of it.'); return; }
    const geometry = shownOf(region), all = handlePoints(geometry).length + 1, next = ((held === undefined ? 0 : held + 1) + way + all) % all;
    held = next ? next - 1 : undefined; focusImage(); markHeld(); showPlace(); keepSight();
    setStatus(held === undefined ? `The arrow keys move all of “${region.title}”: ${placeInWords(geometry, options.source)}.` : `The arrow keys move the ${placeInWords(geometry, options.source, held)}.`);
  };

  /** N: the shape as numbers, to read, copy or type. Enter uses them, Escape goes back to what was there. */
  const askForNumbers = ({ typed, back, takesFocus = true }: { typed?: string; back?: Origin; takesFocus?: boolean } = {}) => {
    if (finished || numbers) { (finished?.input ?? numbers!.input).focus({ preventScroll: true }); return; }
    const region = mode === 'select' ? regionById(selectedId) : undefined;
    if (mode === 'select' && (!region || !options.onUpdate)) { setStatus('Select a region first, or press R or P to draw one from numbers.'); return; }
    const { source } = options, now = region ? shownOf(region) : begun() ?? (polygonPoints.length ? polygonOf(polygonPoints, source) : undefined), type = region ? region.geometry.type : mode === 'polygon' ? 'polygon' : 'rect';
    if (typed === undefined) options.onBegin?.();
    const field = element('div', 'region-editor__namer is-numbers'), input = element('input'), note = element('div', 'region-editor__namer-note'), opened = now ? numbersOf(now, source) : '';
    const asks = type === 'rect' ? 'Left, top, width and height' : 'Left and top of each point';
    input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false; input.dir = 'ltr'; input.value = typed ?? opened;
    input.placeholder = type === 'rect' ? 'Left top width height' : 'Left,top left,top left,top';
    input.setAttribute('aria-label', `${asks}${region ? ` of “${region.title}”` : ''}, in pixels. The image is ${source.width} by ${source.height}`);
    note.setAttribute('role', 'alert');
    const help = element('div', 'region-editor__namer-note'); help.textContent = `${asks}, in pixels. The image is ${source.width} × ${source.height}.${touch ? '' : ' Enter to use · Esc to go back'}`;
    field.append(input, help, note);
    const from = region && (back ? { ...back } : originOf(region));
    /** Compares the region with what it was when the numbers were opened. True when a person must choose first. */
    const look = (): boolean => {
      const now = region && current(region), has = now && formatShape(shownOf(now));
      if (!from || !now || !has) return false;
      const answer = shapeFrom(input.value, type, source, shownOf(now)), isSame = !('problem' in answer) && formatShape(answer.geometry) === has;
      if (has === from.shape || isSame) { closeQuestion(); return false; }
      const figures = numbersOf(shownOf(now), source);
      if (numbers && input.value === numbers.opened) { from.shape = has; input.value = numbers.opened = figures; closeQuestion(); if (root.ownerDocument.activeElement === input) input.select(); setStatus(`“${now.title}” has another shape now. These are its numbers.`); return false; }
      ask(field, `“${now.title}” has another shape since you began: ${figures}. The numbers that you typed are in the field.`, ['Keep the newer one', () => { leaveNumbers(); setStatus(`“${now.title}” stays as it is. Your numbers were not used.`); }], ['Use mine', () => { from.shape = has; use(); }]);
      if (!touch) putInView(field);
      return true;
    };
    const use = () => {
      if (look()) { setStatus(`${question!.says} Choose which one stands.`); return; }
      const found = region && current(region);
      const answer = region && !found ? { problem: `“${region.title}” is not here any more.` } : shapeFrom(input.value, type, source, found ? shownOf(found) : now);
      if ('problem' in answer) { note.textContent = answer.problem; note.classList.add('is-error'); putInView(field); input.focus({ preventScroll: true }); return; }
      closeNumbers();
      if (found) { nudge = { region: found, geometry: answer.geometry }; keepDraft(); focusImage(); putInSight(cropBox(answer.geometry)); if (!saving) void saveNudge(); return; }
      polygonPoints = []; corner = carried = undefined; drawPolygon(); drawDraft(answer.geometry); putInSight(cropBox(answer.geometry)); askForName(answer.geometry);
    };
    numbers = { box: field, input, from, opened, look };
    if (touch) { const back = iconButton('x', 'Go back', 'region-editor__discard'); on(back, 'click', leaveNumbers); openDock(back, field, dockButton('Use', use)); }
    else {
      const at = now ? cropBox(now) : cursor ? { ...cursor, width: 0, height: 0 } : { x: 0, y: 0, width: 0, height: 0 };
      field.dir = getComputedStyle(root).direction; field.style.left = `${at.x * 100}%`; field.style.top = `${(at.y + at.height) * 100}%`; stage.append(field); putInView(field);
    }
    on(input, 'keydown', ((event: KeyboardEvent) => { if (event.isComposing || event.key !== 'Enter') return; event.preventDefault(); use(); }) as EventListener);
    on(input, 'input', () => { note.textContent = ''; note.classList.remove('is-error'); keepDraft(); });
    if (takesFocus) { input.focus({ preventScroll: true }); if (typed === undefined) input.select(); }
    setStatus(`Type the numbers, then ${touch ? 'select Use' : 'press Enter'}.`); look();
  };
  const leaveNumbers = () => { closeNumbers(); keepDraft(); if (touch && polygonPoints.length) drawPolygon(); setStatus('The numbers were not used.'); focusImage(); };

  /** Puts back what was begun here, or in a tab that was closed, before Obsidian ended. */
  const resume = (draft: Draft, isChanged: boolean): boolean => {
    isOpening = false;
    if (destroyed || isUnfinished() || endRename || drag || nudge || saving) return false;
    const takesFocus = options.isInFront?.() ?? true, target = current(draft.rename ?? draft.region), own = current(draft.region);
    const without = (names: NonNullable<Draft['names']>) => names.map(({ title, name }) => `The region “${title}” is gone. Its new name was to be “${name}”.`);
    const names = (draft.names ?? []).filter((one) => current(one)?.title !== one.name), gone = without(names.filter((one) => !current(one)));
    unsavedNames = names.filter((one) => current(one)).map(({ name, ...from }) => ({ from, name })); markUnsaved();
    // Obsidian ended after the note was written and before that was known here.
    if (draft.shape && (draft.region ? own ? [own] : [] : regions).some((region) => region.title === draft.name && formatShape(region.geometry) === formatShape(draft.shape!))) {
      if (!draft.rename) { if (gone.length) tell(gone.join(' ')); keepDraft(); return true; }
      draft = { tool: 'select', rename: draft.rename };
    }
    if (draft.rename && target?.title === draft.rename.name && !draft.shape && !draft.numbers && !draft.points && !draft.corner && !draft.carried) { if (gone.length) tell(gone.join(' ')); keepDraft(); return true; }
    isResuming = true;
    try {
      toolChosen = true; setMode(draft.tool); if (draft.tool !== 'select') { redrawing = own; redrawnFrom = own && { ...draft.region! }; } else if (own) select(own, 'scroll');
      cursor = draft.cursor; corner = draft.corner; carried = draft.carried; isKeyed = !!draft.isKeyed;
      if (draft.points) { polygonPoints = draft.points; drawPolygon(); }
      drawBegun();
      if (draft.shape) { drawDraft(draft.shape); putInSight(cropBox(draft.shape)); askForName(draft.shape, { typed: draft.name, takesFocus }); }
      else if (draft.numbers !== undefined && (draft.tool !== 'select' || own)) askForNumbers({ typed: draft.numbers, back: draft.region, takesFocus });
      const name = draft.rename && target ? draft.rename : undefined;
      const back = name && { from: { id: name.id, notePath: name.notePath, title: name.title, shape: name.shape }, name: name.name };
      // One field at a time: beside a shape, the name waits in the row of its region.
      if (back && target) { if (finished || numbers || begun() || polygonPoints.length) { unsavedNames.push(back); markUnsaved(); } else { select(target, 'scroll'); rename(target, back, takesFocus); } }
      const lost = draft.rename && !target ? without([draft.rename])[0] : draft.region && !own ? (draft.tool === 'select' ? `The region “${draft.region.title}” is gone. The numbers typed for it were ${draft.numbers}.` : `The region “${draft.region.title}” is gone, so this becomes a new one.`) : '';
      const what = finished ? `Your unfinished shape is back.${question ? '' : touch ? ' Name the region.' : ' Name the region, then press Enter. Esc discards the shape.'}` : numbers ? 'The numbers that you typed are back.' : name ? (renaming ? 'The name that you typed is back. Press Enter to save it.' : '') : begun() || polygonPoints.length ? `Your unfinished shape is back.${touch ? '' : ` ${nextAct()}`}` : '';
      const message = [what, lost, ...gone, isChanged && (finished || begun() || polygonPoints.length) ? 'The image file was written again since. Look at your shape before you save it.' : '', question ? `${question.says} Choose which one stands.` : ''].filter(Boolean).join(' ');
      if (message) tell(message);
    } finally { isResuming = false; }
    keepDraft();
    return true;
  };

  // Zoom ------------------------------------------------------------------

  /** What this device shows of the image by itself, and in parts when it is too large for that. */
  let scan: ScanParts | undefined, most = Infinity;
  /** Shows how large the image is drawn: at 100% each of its pixels is one of the screen. */
  const showZoom = () => {
    inViewNow = undefined; const { scale, zoom, largest } = sight, percent = (scale || zoom) * 100;
    zoomLevel.textContent = `${percent < 9.95 ? Number(percent.toFixed(1)) : Math.round(percent)}%`;
    zoomOutButton.disabled = zoom <= 1; zoomInButton.disabled = zoom >= largest * (1 - 1e-9);
    root.classList.toggle('is-zoomed', zoom > 1); stage.classList.toggle('is-squares', !options.drawn && zoom > 1 && scale >= SQUARES);
    showOverview(); scan?.follow(); showPlace();
  };
  const showOverview = () => {
    if (!sight.isPart) { overview.show(undefined); return; }
    const region = regionById(selectedId), { width, height } = options.source;
    overview.show(sight.part, region && cropBox(shownOf(region)), width / height);
  };
  let isLimitTold = false;
  const sight = new Sight({ viewport, stage, size: () => options.source, most: () => most, changed: () => { showZoom(); if (sight.zoom < sight.largest * 0.999) isLimitTold = false; else if (most < 1 && !isLimitTold) { isLimitTold = true; tell(`${limitWords()}.`); }
    if (offer && !sight.canGoBack) { if (status.textContent === offer) hint(); offer = undefined; } if (!isOpening) options.onView?.(); } });
  const overview = new Overview({ body, viewport, url: () => image.src, go: (point) => { lostView = follow = undefined; sight.centreOn(point); } });
  cleanups.push(() => { overview.destroy(); scan?.end(); });
  /**
   * An image of very many pixels is opened in parts. A phone is left with the browser's way: that one opens a file smaller
   * when the memory is short, and nobody could test parts on a real phone. But the zoom ends where all of it would have to be opened at once.
   */
  const showImage = () => {
    scan?.end(); scan = undefined; most = Infinity; overview.reset();
    const { width, height, path } = options.source, pixels = width * height, { drawn } = options;
    if (!drawn && /\.svg$/i.test(path)) return;
    if (!drawn && Platform.isMobile) { if (pixels > PHONE_PIXELS) most = 0.5 ** Math.ceil(Math.log2(pixels / PHONE_PIXELS) / 2); return; }
    if (!drawn && (pixels <= HEAVY || /\.gif$/i.test(path) || !options.imageUrl)) return;
    const mine: ScanParts = scan = new ScanParts({
      stage, image, size: { width, height }, opener: drawn ? drawn.opener() : openerOf(image.src), ...(drawn ? { amount: drawn.amount } : {}), view: () => { const { part } = sight; return part && { part, scale: sight.scale }; },
      ready: (coarse, problem) => {
        if (scan !== mine) return;
        overview.reset(coarse); if (!coarse) { scan = undefined; most = 0; sight.refit(); if (drawn) tell(failure('draw the page', problem)); } showZoom();
      },
      failed: () => tell('The sharp copy of this part could not be made, perhaps because the memory is full. You see a coarser one.'),
    });
  };

  // Fingers and pens --------------------------------------------------------
  //
  // One finger works with the current tool; two fingers zoom and move the image. The mouse keeps
  // its own listeners below, which never see these events.

  /** Shows a polygon in progress to a finger: its points, and the buttons that finish or discard it. */
  const drawPolygon = () => {
    for (const mark of handleLayer.querySelectorAll('.region-editor__vertex')) mark.remove();
    if (!polygonPoints.length) { if (!namer) closeDock(); drawingShape?.remove(); drawingShape = undefined; return; }
    if (!drawingShape) { drawingShape = svgElement('polyline'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
    drawingShape.setAttribute('points', geometryToSvgPoints(cursor ? [...polygonPoints, cursor] : polygonPoints));
    if (!touch) closeDock();
    if (!touch && !cursor) return;
    for (const point of polygonPoints) {
      const mark = element('div', 'region-editor__vertex');
      mark.style.left = `${point.x * 100}%`; mark.style.top = `${point.y * 100}%`; handleLayer.append(mark);
    }
    if (!touch || numbers) return;
    const label = element('span', 'region-editor__dock-label');
    label.textContent = polygonPoints.length === 1 ? '1 point' : `${polygonPoints.length} points`;
    const finish = dockButton('Finish', finishPolygon); finish.disabled = polygonPoints.length < 3;
    openDock(discardButton(), label, finish);
  };
  /** The handle a finger means: the nearest one it can reach. Inside a small shape the reach shrinks, so the middle still moves it. */
  const handleNear = (geometry: Geometry, point: Point) => {
    const box = cropBox(geometry), bounds = svg.getBoundingClientRect();
    const reach = geometryContains(geometry, point) ? Math.min(TOUCH_REACH, Math.min(box.width * bounds.width, box.height * bounds.height) / 4) : TOUCH_REACH;
    const [nearest] = handlePoints(geometry).map((grip, index) => ({ grip, index, distance: screenDistance(grip, point) })).sort((a, b) => a.distance - b.distance);
    return nearest.distance <= reach ? nearest : undefined;
  };
  /** The region drawn on top at a point: the one the owner sees there. */
  const topmostAt = (point: Point) => { const top = stacked().reverse().find((region) => geometryContains(region.geometry, point)); return top && meantBy(top, point).region; };
  /** What the finger that is down does. `undo` takes it back when a second finger lands. */
  let stroke: { move(event: PointerEvent): void; end(event: PointerEvent): void; undo(): void; /** It moves the image itself. */ isPan?: true } | undefined;
  /** Where that finger is. When the view moves and the finger rests, another part of the image is under it. */
  let fingerAt: PointerEvent | undefined;
  /** Moves the zoomed image under the finger. `tap` runs when the finger did not travel. */
  const panStroke = (event: PointerEvent, tap?: () => void) => {
    const start = { x: event.clientX, y: event.clientY }, scroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
    let moved = false;
    return {
      move: (now: PointerEvent) => {
        moved ||= Math.hypot(now.clientX - start.x, now.clientY - start.y) >= TOUCH_THRESHOLD;
        if (!moved || sight.zoom <= 1) return;
        viewport.scrollTo?.({ left: scroll.left + start.x - now.clientX, top: scroll.top + start.y - now.clientY });
        sight.scrolled(); if (follow) follow.corner = cornerOfView();
      },
      end: () => { if (!moved) tap?.(); },
      undo: () => undefined,
      isPan: true as const,
    };
  };
  /** A finger on the image while the keyboard has begun a rectangle, or while a copy waits for its place: it shows the place. */
  const placeStroke = (event: PointerEvent) => {
    const before = { cursor, carried }; bringTo(pointFromEvent(event));
    return { move: (now: PointerEvent) => bringTo(pointFromEvent(now)), end: putDown, undo: () => { ({ cursor, carried } = before); drawBegun(); } };
  };
  const rectStroke = (event: PointerEvent) => {
    const start = { x: event.clientX, y: event.clientY }; options.onBegin?.(); drawingStart = pointFromEvent(event); cursor = undefined; showCross();
    const travelled = (now: PointerEvent) => Math.hypot(now.clientX - start.x, now.clientY - start.y) >= TOUCH_THRESHOLD;
    return {
      move: (now: PointerEvent) => {
        if (!drawingStart || (!drawingShape && !travelled(now))) return;
        if (!drawingShape) { drawingShape = svgElement('rect'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
        drawingEnd = pointFromEvent(now); const geometry = normalizeRect(drawingStart, drawingEnd); drawShape(drawingShape, geometry); showPlace(geometry);
      },
      end: (now: PointerEvent) => {
        if (!drawingStart) return;
        const geometry = aimed(normalizeRect(drawingStart, pointFromEvent(now))); drawingStart = undefined;
        if (!travelled(now) || !geometryIsUsable(geometry)) { const why = travelled(now) && refusalOf(geometry, TOUCH_THRESHOLD); resetDrawing(); hint(); if (why) tell(why); return; }
        if (!drawingShape) { drawingShape = svgElement('rect'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
        drawShape(drawingShape, geometry); askForName(geometry, { isPointed: true });
      },
      undo: resetDrawing,
    };
  };
  /** A tap places a point; the point follows the finger until it is lifted. */
  const polygonStroke = (event: PointerEvent) => {
    const point = pointFromEvent(event), again = event.timeStamp - lastTap < DOUBLE_TAP; lastTap = event.timeStamp;
    const reaches = (target: Point) => screenDistance(point, target) <= TOUCH_REACH;
    if (polygonPoints.length >= 3 && (reaches(polygonPoints[0]) || (again && reaches(polygonPoints[polygonPoints.length - 1])))) {
      return { move: () => undefined, end: finishPolygon, undo: () => undefined };
    }
    takenPoints = []; if (!polygonPoints.length) options.onBegin?.();
    cursor = undefined; showCross(); const index = polygonPoints.push(point) - 1; drawPolygon();
    return {
      move: (now: PointerEvent) => { if (index >= polygonPoints.length) return; polygonPoints[index] = pointFromEvent(now); drawPolygon(); },
      end: () => { keepDraft(); setStatus(TOUCH_HINTS.polygon); },
      undo: () => { polygonPoints.splice(index, 1); lastTap = 0; drawPolygon(); keepDraft(); },
    };
  };
  /**
   * What a finger means with the select tool. A tap selects the region drawn on top under it. A drag
   * changes only the selected region, and only when that is what the finger is on:
   * 1. On a handle that can be seen, the handle wins, whatever lies under it.
   * 2. In the unseen reach around a handle, a region drawn over the selected one wins.
   * 3. On the selected region, with nothing drawn over it there, the region moves.
   * Anything else moves the zoomed image, so a region that is not selected is never changed by accident.
   */
  const selectStroke = (event: PointerEvent) => {
    const selected = regionById(selectedId), point = unboundedPoint(event), top = topmostAt(point);
    const tap = () => { if (top?.id !== selectedId) select(top, 'none'); };
    if (!selected || !options.onUpdate) return panStroke(event, tap);
    const order = stacked(), isOver = !!top && order.indexOf(top) > order.indexOf(selected);
    let near = handleNear(selected.geometry, point);
    // It fills the view: to move it would show nothing, and there is no other place to put a finger on.
    if (!near && top === selected && fillsView(selected.geometry)) return panStroke(event, tap);
    if (near && near.distance > HANDLE_EDGE && isOver) near = undefined;
    if (!near && top !== selected) return panStroke(event, tap);
    startDrag(event, selected, near?.index, near?.grip);
    return {
      move: moveDrag,
      end: () => { const moved = drag?.moved; endDrag(); if (!moved && top) tap(); },
      undo: cancelDrag,
    };
  };
  const fillsView = (geometry: Geometry) => {
    const { part } = sight;
    return sight.isPart && !!part && [0, 1].every((x) => [0, 1].every((y) => geometryContains(geometry, { x: part.x + x * part.width, y: part.y + y * part.height })));
  };
  /** The point of the image that was between the fingers when the pinch began, and the zoom then. */
  let pinch: { point: Point; zoom: number } | undefined;
  const touches = listenForTouch({ root, surface: viewport, ignores: (target) => !!target.closest('.region-editor__namer') }, {
    start(event) {
      if (question?.el.contains(event.target as Node)) return;
      endRename?.(true);
      if (saving) return;
      fingerAt = event;
      if (namer || numbers) stroke = panStroke(event);
      else if (corner || carried) stroke = placeStroke(event);
      else if (mode === 'select') stroke = selectStroke(event);
      else if (stage.contains(event.target as Node)) stroke = mode === 'rect' ? rectStroke(event) : polygonStroke(event);
    },
    move(event) { fingerAt = event; stroke?.move(event); },
    end(event) { const ended = stroke; stroke = undefined; ended?.end(event); },
    cancel() { const undone = stroke; stroke = undefined; undone?.undo(); },
    pinchStart(centre) { pinch = { point: unboundedPoint(new MouseEvent('pinch', { clientX: centre.x, clientY: centre.y })), zoom: sight.zoom }; },
    pinchMove(scale, centre) {
      if (!pinch) return;
      lostView = undefined; sight.pinchTo(pinch.zoom * scale, pinch.point, centre);
      if (follow) follow.corner = cornerOfView();
    },
  });
  /** What waits until the editor has a size. */
  let whenSeen: (() => void) | undefined;
  const whenResized = () => {
    // Without a size there is no place on the image: what is under way would be saved in its corner.
    if (!stage.clientWidth || !stage.clientHeight) { touches.cancel(); dropPointer(); }
    inViewNow = undefined; const isOwn = !!(lostView || (follow && sight.zoom > 1)); if (!isOwn) sight.resized(); giveViewBack(); showFollowed(); if (isOwn && !lostView) sight.settled(); else showZoom(); followPointer();
    if (viewport.clientWidth) { const act = whenSeen; whenSeen = undefined; act?.(); }
    // A tab gets its size after it opens, and what was put back in it has a field by then.
    const field = namer ?? numbers?.box; if (field && !touch && !finished?.isPointed) { keepSight(); putInView(field); }
  };
  let resized: ResizeObserver | undefined;
  /** An observer works in step with the window that made it, so it must be the window where the editor is. */
  const watchSize = () => { resized?.disconnect(); resized = new (root.ownerDocument.defaultView as WithObserver).ResizeObserver(whenResized); resized.observe(viewport); };
  watchSize();
  /** The same view has more or fewer pixels: another screen, or Obsidian's own zoom. No size need change with it. */
  let ratio: MediaQueryList | undefined;
  const whenRatio = () => { watchRatio(); whenResized(); };
  const watchRatio = () => { ratio?.removeEventListener('change', whenRatio); const view = root.ownerDocument.defaultView; ratio = view?.matchMedia?.(`(resolution: ${view.devicePixelRatio}dppx)`); ratio?.addEventListener('change', whenRatio); };
  watchRatio();
  const dropPointer = () => { isPlacing = false; dropHand(); if (drag) cancelDrag(); else if (drawingStart) resetDrawing(); };
  // The end of a key or a pointer that is down now comes in the window that the tab left, or nowhere. A key has moved
  // the region in whole steps, so they are saved. A pointer was still on its way, so its drag is taken back.
  const stopMoves = root.onWindowMigrated?.(() => { sight.moved(); loseKeys(); touches.forget(); dropPointer(); endPress(); watchSize(); watchRatio(); });
  cleanups.push(() => { stopMoves?.(); touches.destroy(); resized?.disconnect(); ratio?.removeEventListener('change', whenRatio); upHere?.abort(); });
  // Once a shape is saved, the owner's next touch, click or wheel takes the view back.
  listen(root, 'pointerdown', () => {
    upHere?.abort(); upHere = new AbortController(); isPressing = true;
    // The window of this press: the tab can be in another one by the next.
    for (const type of ['pointerup', 'pointercancel']) root.ownerDocument.addEventListener(type, endPress, { capture: true, signal: upHere.signal });
  }, { capture: true });
  for (const type of ['pointerdown', 'wheel']) listen(root, type, () => { if (type === 'pointerdown') { movement = {}; if (nudge) release(); } lostView = undefined; if (!namer) follow = undefined; }, { capture: true, passive: true });

  // Events ----------------------------------------------------------------

  // The menu key, or Shift+F10, on the image. A right-click has a button and goes to the shape under it.
  listen(viewport, 'contextmenu', ((event: MouseEvent) => {
    const region = regionById(selectedId);
    if (event.target !== viewport || event.button === 2 || mode !== 'select' || !region) return;
    event.preventDefault(); showMenu(region, new MouseEvent('contextmenu', middleOf(region)));
  }) as EventListener);
  const middleOf = (region: Region) => { const box = cropBox(shownOf(region)), bounds = svg.getBoundingClientRect(); return { clientX: bounds.left + (box.x + box.width / 2) * bounds.width, clientY: bounds.top + (box.y + box.height / 2) * bounds.height }; };

  const noteInput = (event: PointerEvent) => {
    // A browser reports a mouse that did not move when the page changes under it.
    if (event.type === 'pointermove' && !event.movementX && !event.movementY) return;
    const next = isTouch(event); if (next !== touch) { touch = next; root.classList.toggle('is-touch', touch); }
  };
  root.classList.toggle('is-touch', touch);
  for (const type of ['pointerdown', 'pointermove']) listen(root, type, noteInput as EventListener, { capture: true });
  // A held finger opens the menu of the region under it. The menu wins, and the finger changes nothing.
  // A tool in use has no menu, so a finger that waits before it draws keeps its stroke.
  listen(stage, 'contextmenu', ((event: MouseEvent) => {
    if (!stroke) return;
    event.preventDefault(); event.stopPropagation();
    // By place, not by target: the reach of the handles covers a small region.
    const region = mode === 'select' && !namer ? topmostAt(unboundedPoint(event)) : undefined;
    if (region) { touches.cancel(); select(region, 'none'); showMenu(region, event); }
  }) as EventListener, { capture: true });

  listen(root, 'click', ((event: Event) => { if (saving && !historyGroup.contains(event.target as Node)) { event.preventDefault(); event.stopImmediatePropagation(); } }), { capture: true });
  for (const [name, button] of Object.entries(toolButtons)) listen(button, 'click', () => { toolChosen = true; redrawing = undefined; setMode(name as Mode); });
  for (const [way, button] of Object.entries(wayButtons)) listen(button, 'click', () => void step(way as Way));
  listen(sourceButton, 'click', () => options.onOpenArticle?.());
  listen(zoomOutButton, 'click', () => zoomBy(-1));
  listen(zoomInButton, 'click', () => zoomBy(1));
  listen(fitButton, 'click', () => jump('whole'));
  listen(viewport, 'scroll', () => { sight.scrolled(); followPointer(); }, { passive: true });
  listen(viewport, 'wheel', ((event: WheelEvent) => { if (!event.ctrlKey && !event.metaKey) return; event.preventDefault(); lostView = undefined; sight.turn(event); followPointer(); }) as EventListener, { passive: false });

  // A press beside an open field of numbers would throw away what is typed in it.
  listen(stage, 'pointerdown', ((event: PointerEvent) => {
    if (!numbers || numbers.box.contains(event.target as Node)) return;
    event.preventDefault(); event.stopPropagation(); numbers.input.focus({ preventScroll: true }); setStatus('Press Enter to use the numbers, or Esc to go back.');
  }) as EventListener, { capture: true });
  listen(svg, 'pointerdown', ((event: PointerEvent) => {
    if (saving || event.button !== 0) return;
    if (mode === 'select') { select(undefined, 'none'); takeHand(event); return; }
    if (namer) resetDrawing();
    const point = pointFromEvent(event);
    if (corner || carried) { isPlacing = true; svg.setPointerCapture?.(event.pointerId); bringTo(point); return; }
    cursor = undefined; showCross();
    if (mode === 'polygon') {
      const first = polygonPoints[0], last = polygonPoints[polygonPoints.length - 1];
      if (polygonPoints.length >= 3 && (screenDistance(point, first) <= CLOSE_REACH || screenDistance(point, last) <= CLOSE_REACH)) { finishPolygon(); return; }
      takenPoints = []; if (!polygonPoints.length) options.onBegin?.();
      polygonPoints.push(point); drawPolygon(); keepDraft();
      setStatus(polygonPoints.length < 3 ? HINTS.polygon : 'To finish, click the first point, double-click, or press Enter.');
      return;
    }
    options.onBegin?.(); drawingStart = point; svg.setPointerCapture?.(event.pointerId);
  }) as EventListener);
  /** The mouse has hold of the image: with the middle button, or beside the regions with the select tool. */
  let hand: { id: number; from: Point; left: number; top: number } | undefined;
  const takeHand = (event: PointerEvent) => {
    if (sight.zoom <= 1 || isTouch(event)) return;
    follow = undefined; hand = { id: event.pointerId, from: { x: event.clientX, y: event.clientY }, left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture?.(event.pointerId); root.classList.add('is-moving');
  };
  const dropHand = () => { hand = undefined; root.classList.remove('is-moving'); };
  listen(viewport, 'pointermove', ((event: PointerEvent) => {
    if (hand?.id !== event.pointerId) return;
    // The button came up where nobody told us.
    if (!event.buttons) { dropHand(); return; }
    viewport.scrollTo?.({ left: hand.left + hand.from.x - event.clientX, top: hand.top + hand.from.y - event.clientY, behavior: 'instant' });
  }) as EventListener);
  for (const type of ['pointerup', 'pointercancel']) listen(viewport, type, dropHand);
  listen(viewport, 'pointerdown', ((event: PointerEvent) => { if (event.button === 1 && !drag && !drawingStart && !isPlacing) { event.stopPropagation(); takeHand(event); } }) as EventListener, { capture: true });
  // Without this a middle press begins the browser's own scrolling.
  listen(viewport, 'mousedown', ((event: MouseEvent) => { if (event.button === 1 && sight.zoom > 1) event.preventDefault(); }) as EventListener);
  // The press that finishes a polygon opens the name field; the browser would then move the focus to the image.
  listen(stage, 'mousedown', (event) => { const field = namer ?? numbers?.box; if (field && !field.contains(event.target as Node)) event.preventDefault(); });
  /** Where the mouse is. The image can move under it, by a wheel, while a shape is drawn or dragged. A finger or a pen has a stroke and a place of its own, and a mouse that rests has no part in it. */
  let pointed: PointerEvent | undefined;
  listen(viewport, 'pointerdown', ((event: PointerEvent) => { if (isTouch(event)) pointed = undefined; }) as EventListener, { capture: true });
  const followPointer = () => {
    if (stroke) { if (fingerAt && !stroke.isPan) stroke.move(fingerAt); return; }
    if (pointed && (drag?.moved || drawingStart || isPlacing)) pointerMoved(pointed);
  };
  const pointerMoved = (event: PointerEvent) => {
    pointed = event;
    if (drag) { moveDrag(event); return; }
    if (isPlacing) { bringTo(pointFromEvent(event)); return; }
    if (mode !== 'rect' || !drawingStart) return;
    drawingEnd = pointFromEvent(event); const geometry = normalizeRect(drawingStart, drawingEnd); showPlace(geometry);
    if (!drawingShape) { drawingShape = svgElement('rect'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
    drawShape(drawingShape, geometry);
  };
  listen(stage, 'pointermove', pointerMoved as EventListener);
  listen(stage, 'pointerup', ((event: PointerEvent) => {
    pointed = undefined;
    if (drag) { endDrag(); return; }
    if (isPlacing) { isPlacing = false; putDown(); return; }
    if (mode !== 'rect' || !drawingStart) return;
    const began = drawingStart, end = pointFromEvent(event), geometry = aimed(normalizeRect(began, end)); drawingStart = undefined;
    if (!geometryIsUsable(geometry)) { const why = refusalOf(geometry, screenDistance(began, end)); resetDrawing(); hint(); if (why) setStatus(why); return; }
    askForName(geometry, { isPointed: true });
  }) as EventListener);
  listen(stage, 'pointercancel', dropPointer);
  // Obsidian takes the tab out of the page and puts it back when it splits it the other way. The pointer is still down, but
  // from then on its events go to what is under it: the drag stood still, and went on later with no button down.
  listen(root, 'lostpointercapture', ((event: PointerEvent) => {
    if (!drag && !drawingStart && !isPlacing && !stroke && !hand) return;
    try { (hand ? viewport : svg).setPointerCapture?.(event.pointerId); } catch { touches.forget(); dropPointer(); }
  }) as EventListener);

  /**
   * Does what a key means here. True when the key is the editor's, and Obsidian must not act on it:
   * its own F2 renames the last open note, and its Escape moves the focus into that note, where the
   * next Delete removes text.
   */
  const pressKey = (event: KeyboardEvent): boolean => {
    // An input method has the keys until its word is done.
    if (event.isComposing) return false;
    if (!ARROWS[event.key] && !MODIFIERS.has(event.key)) movement = {};
    const way = options.history && wayOf(event), isField = isTextField(event.target);
    // In a text field these keys undo typing, which the browser does.
    if (way && !isField) { if (!event.repeat || !saving) void step(way, event.repeat); return true; }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    // One press, one act. The repeats would answer a question that nobody read, discard the drawing under a field that
    // Escape closed, delete the next region, or be typed in the field or note that the key opened.
    if (isField ? ['Enter', 'Escape', 'F2'].includes(event.key) : ONCE.has(letterOf(event)) && !(NEW_KEYS.has(letterOf(event)) && options.isTaken?.(event))) { if (isHeld(event)) return true; spend(event); }
    if (event.key === 'Escape') {
      if (nudge) { cancelNudge(); return true; }
      if (saving) return true;
      if (endRename) endRename(false); else if (numbers) leaveNumbers(); else cancel();
      keepFocus(); return true;
    }
    const letter = letterOf(event), isOnButton = (letter === 'enter' || letter === ' ') && !isOnImage(event.target);
    if (!isField && !isOnButton && (nudge || sending) && EDITOR_KEYS.has(letter)) {
      // Another key ends a step. What it does waits for the save, and then comes in the order it was pressed.
      if (!isStep(event) && pressed.size) release();
      if (sending && (waiting.length || !isStep(event))) { if (!isHeld(event)) wait(event); return true; }
    }
    const selected = regionById(selectedId);
    if (event.key === 'F2') {
      if (saving || isField) return true;
      if (selected) rename(selected); else setStatus('Select a region first. F2 renames it.');
      return true;
    }
    if (isField || (saving && !nudge && !sending && !ARROWS[event.key])) return false;
    if (NEW_KEYS.has(letter) && options.isTaken?.(event)) return false;
    if (ARROWS[event.key]) return pressArrow(event);
    switch (letter) {
      case 'v': toolChosen = true; redrawing = undefined; setMode('select'); return true;
      case 'r': toolChosen = true; setMode('rect'); focusImage(); return true;
      case 'p': toolChosen = true; setMode('polygon'); focusImage(); return true;
      case 'c': holdNext(event.shiftKey ? -1 : 1); return true;
      case 'n': askForNumbers(); return true;
      case 's': drawAgain(); return true;
      case '?': case '؟': if (!options.onKeys) return false; options.onKeys(); return true;
      case 'enter': case ' ': {
        const field = finished?.input ?? numbers?.input;
        if (field && !isOnButton) { field.focus({ preventScroll: true }); return true; }
        if (letter === 'enter' && mode === 'polygon' && polygonPoints.length && !field) { finishPolygon(); return true; }
        if (!isOnButton && (mode === 'rect' || carried || (letter === ' ' && mode === 'polygon'))) { focusImage(); putDown(); return true; }
        // On the name of the selected region: on to the region itself.
        if (letter === 'enter' && selected && (event.target as HTMLElement | null)?.closest?.('.region-editor__item-title') && itemFor(selected.id)?.contains(event.target as Node)) {
          if (!isUnfinished()) { toolChosen = true; setMode('select'); }
          focusImage(); keepSight(); if (mode === 'select') setStatus(`“${selected.title}”: ${placeInWords(shownOf(selected), options.source)}. The arrow keys move it, and C holds a corner or point.`);
          return true;
        }
        return false;
      }
      case 'home': case 'end': return list.contains(event.target as Node | null) && goInList(letter === 'home' ? -regions.length : regions.length);
      // While a part is in view, these keys scroll it as in any other place.
      case 'pageup': case 'pagedown': { const { pages } = options, by = letter === 'pageup' ? -1 : 1; if (!pages || sight.zoom > 1) return false; pages.step(by); return true; }
      case 'delete': case 'backspace': if (selected && mode === 'select') void remove(selected); return true;
      case '+': case '=': zoomBy(1); return true;
      case '-': zoomBy(-1); return true;
      case '0': jump('whole'); return true;
      case '1': jump('pixels'); return true;
      case 'z': jump('region'); return true;
      default: return false;
    }
  };
  listen(root, 'keydown', ((event: KeyboardEvent) => { if (pressKey(event)) { event.preventDefault(); event.stopPropagation(); } }) as EventListener);
  listen(image, 'error', () => setStatus('The image could not be loaded.'));

  const first = regionById(options.selectedId); chosen = first && { id: first.id, notePath: first.notePath };
  renderAll(); showNotice(); showImage(); setMode(mode); isResuming = false;
  // Last, because it reads the layout: with many regions each such reading takes time, when something was drawn before it.
  if (options.view) sight.put(options.view); else showZoom();
  if (image.complete && image.naturalWidth === 0 && options.imageUrl) setStatus('The image could not be loaded.');
  // The modal takes focus after it opens; take it back so the tool keys work at once.
  window.setTimeout(() => { isOpening = false; if (!destroyed) showPlace(); if (!destroyed && (options.isInFront?.() ?? true) && !root.contains(root.ownerDocument.activeElement)) focusField(); }, 0);

  /** The field that is open, or the image. */
  const focusField = () => { const field = finished?.input ?? numbers?.input ?? renaming?.input; if (field) field.focus({ preventScroll: true }); else focusImage(); };

  return {
    destroy() {
      if (destroyed) return;
      keepDraft();
      if (waiting.some(isStep)) options.notify?.('The tab closed before the last steps of the arrow keys were saved.');
      // A key is still down, or its last step waits for the save before it.
      if (nudge) { const last = nudge; void saved.then(() => options.onUpdate?.(last.region, last.geometry, last.region.title)).catch((error: unknown) => options.notify?.(failure('save the shape', error))); }
      destroyed = true; stopKeys(); endRename?.(false); cleanups.splice(0).forEach((cleanup) => cleanup()); root.remove();
      return drawingSave;
    },
    cancel,
    pressKey,
    get view() { return sight.zoom > 1 ? sight.place : undefined; },
    resized() { if (!destroyed) whenResized(); },
    lookAt(id: string) {
      if (!viewport.clientWidth) { whenSeen = () => this.lookAt(id); return; }
      const region = regionById(id); if (!region || isUnfinished() || renaming || destroyed) return;
      sight.show(cropBox(shownOf(region))); setStatus(sight.isPart ? `“${region.title}”. ${touch ? 'Select the button for the whole image' : 'Press 0'} to see where it is in the whole image.` : status.textContent);
    },
    resume,
    async flush() { for (let turns = 0; (nudge || sending) && turns < 200; turns++) { release(); await saved; await new Promise((done) => window.setTimeout(done, 5)); } },
    focus() { if (!destroyed && !root.contains(root.ownerDocument.activeElement)) focusField(); },
    setImage(url: string, path: string, size?: { width: number; height: number }) {
      const isOther = image.src !== url; options.source.path = path; image.src = url; image.alt = path; nameImage();
      if (!size && isOther && !destroyed) showImage();
      if (!size || destroyed) return;
      Object.assign(options.source, size); image.width = size.width; image.height = size.height; showImage(); sight.refit(); nameImage(); showCross();
      // Only that it was written is known here: it can be the same picture.
      if (drag || nudge || isUnfinished()) tell('The image file was written again. Look at your shape before you save it.');
      else setStatus('The image file was written again.');
    },
    setPages(news) { if (!destroyed) pageGroup?.news(news); },
    setRegions(next: Region[]) { if (destroyed) return; showNotice(); if (drag || saving || endRename || nudge) { pending = next; renaming?.look(); } else applyRegions(next); },
    refresh() { if (!destroyed) showSelected(); },
    select(id: string) { const region = regionById(id); if (!region) return; movement = {}; select(region, 'scroll'); focusField(); },
  };
}
