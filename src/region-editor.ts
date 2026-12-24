import { Menu, Platform, setIcon, setTooltip } from 'obsidian';
import type { Geometry, Point, Region, RegionEditorHandle, RegionEditorOptions } from './types';
import { cropBox, dragHandle, geometryArea, geometryContains, geometryIsUsable, geometryToSvgPoints, handlePoints, normalizePoint, normalizePolygon, normalizeRect, translateGeometry } from './geometry';
import { noteName, tidyName } from './region-note';
import { haveOneOrigin, isCopyId, type RegionRef } from './same-region';
import { isTouch, listenForTouch } from './touch-gestures';
import { isHeld, once, onePress, STEPS_ATTRIBUTE } from './one-press';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Screen pixels. A click this close to the first or last polygon point finishes the polygon. */
const CLOSE_REACH = 8;
/** Screen pixels a pointer must travel before a press on a shape becomes a move. */
const DRAG_THRESHOLD = 3;
/** The same two distances for a finger, which covers what it touches and trembles. */
const TOUCH_REACH = 22;
const TOUCH_THRESHOLD = 8;
/** A finger this close to a handle is on the part it can see. */
const HANDLE_EDGE = 12;
/** Milliseconds. A second tap on the last polygon point this soon is a double tap. */
const DOUBLE_TAP = 400;
const MAX_ZOOM = 4;
/** The viewport's height: it is a size container in styles.css, so the image fits whatever holds the editor. */
const VIEWPORT_HEIGHT = '100cqh';

export type Way = 'undo' | 'redo';
export const UNDO_KEYS: Record<Way, string> = Platform.isMacOS ? { undo: '⌘Z', redo: '⇧⌘Z' } : { undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z' };
/** The step a key asks for. By its place when the layout has no Latin letters. */
export const wayOf = (event: KeyboardEvent): Way | undefined => {
  if (event.altKey || event.ctrlKey === event.metaKey) return undefined;
  const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace(/^Key/, '').toLowerCase();
  if (letter === 'z') return event.shiftKey ? 'redo' : 'undo';
  return letter === 'y' && !event.shiftKey ? 'redo' : undefined;
};

type Mode = 'select' | 'rect' | 'polygon';
const HINTS: Record<Mode, string> = {
  select: 'Select a region to change it. Drag the region or its handles to adjust it.',
  rect: 'Drag on the image to draw a rectangle.',
  polygon: 'Click to place points. To finish, click the first point, double-click, or press Enter.',
};
const TOUCH_HINTS: Record<Mode, string> = {
  select: 'Tap a region to change it. Drag the region or its handles to adjust it.',
  rect: 'Drag on the image to draw a rectangle. Use two fingers to zoom and move the image.',
  polygon: 'Tap to place points. To finish, tap the first point.',
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = createEl(tag);
  if (className) node.className = className;
  return node;
}

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return activeDocument.createElementNS(SVG_NS, tag);
}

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
  const spacer = element('div', 'region-editor__spacer');
  const sourceButton = iconButton('file-text', 'Open source note', 'region-editor__source');
  sourceButton.dataset.action = 'source'; sourceButton.hidden = !options.onOpenArticle;
  const zoomGroup = element('div', 'region-editor__group'); zoomGroup.setAttribute('role', 'group'); zoomGroup.setAttribute('aria-label', 'Zoom');
  const zoomOutButton = iconButton('zoom-out', 'Zoom out (−)', 'region-editor__zoom'); zoomOutButton.dataset.action = 'zoom-out';
  const zoomLevel = element('span', 'region-editor__zoom-level');
  const zoomInButton = iconButton('zoom-in', 'Zoom in (+)', 'region-editor__zoom'); zoomInButton.dataset.action = 'zoom-in';
  for (const button of [zoomOutButton, zoomInButton]) button.setAttribute(STEPS_ATTRIBUTE, '');
  const fitButton = iconButton('maximize', 'Fit image (0)', 'region-editor__zoom'); fitButton.dataset.action = 'fit';
  zoomGroup.append(zoomOutButton, zoomLevel, zoomInButton, fitButton);
  toolbar.append(tools, historyGroup, spacer, sourceButton, zoomGroup);

  // The image, the shapes over it, and the handles over those.
  const body = element('div', 'region-editor__body');
  const viewport = element('div', 'region-editor__viewport');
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
  svg.setAttribute('aria-label', 'Image regions');
  const handleLayer = element('div', 'region-editor__handles');
  stage.append(image, svg, handleLayer); viewport.append(stage);

  // The region list.
  const sidebar = element('div', 'region-editor__sidebar');
  const heading = element('div', 'region-editor__sidebar-heading');
  const headingText = element('span'); headingText.textContent = 'Regions';
  const count = element('span', 'region-editor__count');
  heading.append(headingText, count);
  const empty = element('p', 'region-editor__empty');
  empty.textContent = 'No regions yet. Draw one on the image.';
  const list = element('div', 'region-editor__list');
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Regions');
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
    const kbd = element('kbd'); kbd.textContent = key; keys.append(kbd, ` ${label} `);
  }
  footer.append(status, keys);
  root.append(toolbar, body, footer);

  const regions = [...options.regions];
  let mode: Mode = regions.length ? 'select' : 'rect';
  let selectedId = options.selectedId;
  /** What the owner selected last. Its note can be away for a moment, while a sync writes it: then nothing is selected, and no copy takes its place. */
  let chosen: RegionRef | undefined;
  /** Which region each row of the list is. */
  const rows = new WeakMap<Element, RegionRef>();
  /** Until the owner takes a tool or draws, the tool follows whether there are regions. */
  let toolChosen = false;
  let drawingStart: Point | undefined;
  let drawingShape: SVGElement | undefined;
  let polygonPoints: Point[] = [];
  let namer: HTMLElement | undefined;
  /**
   * The shape to keep in view while the on-screen keyboard comes and goes, and the corner of the
   * image that was at the corner of the viewport, both in fractions, so the view returns to it.
   */
  let follow: { geometry: Geometry; corner: Point } | undefined;
  /** Ends a rename in the list; false restores the old name. */
  let endRename: ((keep: boolean) => void) | undefined;
  let redrawing: Region | undefined;
  /** `grip` is where the handle was when a finger took it from a distance: it moves with the finger, not to it. */
  let drag: { region: Region; handle?: number; grip?: Point; from: Point; screen: Point; geometry: Geometry; moved: boolean } | undefined;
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
  let zoom = 1;
  let destroyed = false;
  const cleanups: Array<() => void> = [];

  const listen = (target: EventTarget, event: string, handler: EventListener, opts?: AddEventListenerOptions) => {
    target.addEventListener(event, handler, opts); cleanups.push(() => target.removeEventListener(event, handler, opts));
  };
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
   * works with keys must start at the first button again. Scrolling stays too.
   */
  const keepingFocus = (redraw: () => void) => {
    const active = root.ownerDocument.activeElement as HTMLElement | null, part = active && [list, notice].find((one) => one.contains(active)), { scrollTop } = sidebar;
    const row = active?.closest('.region-editor__item'), ref = row ? rows.get(row) : undefined, name = active?.className, text = active?.textContent;
    redraw();
    if (sidebar.scrollTop !== scrollTop) sidebar.scrollTop = scrollTop;
    if (!active || !part || active.isConnected || destroyed) return;
    const region = current(ref), scope = part === notice ? notice : region && itemFor(region.id);
    const alike = Array.from(scope?.querySelectorAll<HTMLElement>('button, a') ?? []).filter((one) => one.className === name);
    (alike.find((one) => one.textContent === text) ?? alike[0] ?? scope?.querySelector<HTMLElement>('.region-editor__item-title') ?? root).focus({ preventScroll: true });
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
  const closeNamer = () => {
    if (namer) { closeDock(); follow = undefined; }
    namer?.remove(); namer = undefined; root.classList.remove('is-naming');
  };
  const resetDrawing = () => {
    drawingStart = undefined; polygonPoints = []; takenPoints = [];
    drawingShape?.remove(); drawingShape = undefined; closeNamer(); drawPolygon();
  };
  const setMode = (next: Mode) => {
    if (next === 'select') redrawing = undefined;
    mode = next; resetDrawing();
    for (const [name, button] of Object.entries(toolButtons)) {
      button.setAttribute('aria-pressed', String(name === mode)); button.classList.toggle('is-active', name === mode);
    }
    root.classList.toggle('is-drawing', mode !== 'select');
    renderHandles(); hint();
  };
  /** Discards a drawing in progress. False when there was none, so Escape may close the editor. */
  const cancel = () => { if (!drawingStart && !polygonPoints.length && !namer && !redrawing) return false; cancelDrawing(); return true; };
  const cancelDrawing = () => { const wasRedrawing = redrawing; resetDrawing(); setMode(wasRedrawing || regions.length ? 'select' : mode); setStatus('Drawing discarded.'); keepFocus(); };
  /** A removed field leaves the focus on the page, where keys are not ours. Never takes it from another place. */
  const keepFocus = () => { const active = root.ownerDocument.activeElement; if (!destroyed && (!active || active === root.ownerDocument.body)) root.focus({ preventScroll: true }); };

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
  /** Asks for a name beside the finished shape. Enter saves it; Escape discards it. */
  const askForName = (geometry: Geometry) => {
    closeNamer(); closeDock();
    const box = cropBox(geometry);
    namer = element('div', 'region-editor__namer');
    const input = element('input'); input.type = 'text'; input.autocomplete = 'off';
    input.placeholder = 'Name this region'; input.setAttribute('aria-label', 'Region name');
    input.value = redrawing?.title ?? '';
    const note = element('div', 'region-editor__namer-note'), agree = nameAgreement(input, redrawing?.title);
    namer.append(input, note);
    if (touch) {
      // Beside the shape, the field would be under the on-screen keyboard. The top of the editor never is.
      input.enterKeyHint = 'done'; handleLayer.replaceChildren();
      openDock(discardButton(), namer, dockButton('Save', () => void saveDrawing(geometry, input, note, agree)));
      root.classList.add('is-naming');
      keepInView(geometry);
    } else {
      namer.style.left = `${box.x * 100}%`; namer.style.top = `${(box.y + box.height) * 100}%`;
      note.textContent = 'Enter to save · Esc to discard';
      stage.append(namer);
    }
    on(input, 'keydown', ((event: KeyboardEvent) => {
      if (event.key === 'Enter') { event.preventDefault(); void saveDrawing(geometry, input, note, agree); }
    }) as EventListener);
    input.focus({ preventScroll: true });
    setStatus(touch ? 'Name the region.' : 'Name the region, then press Enter.');
  };
  const saveDrawing = async (geometry: Geometry, input: HTMLInputElement, note: HTMLElement, agree: ReturnType<typeof nameAgreement>) => {
    if (saving) return;
    const { name: title, ask } = agree(touch ? 'Select Save again' : 'Press Enter');
    if (ask) { note.textContent = ask; note.classList.add('is-error'); input.focus(); return; }
    if (!title) { note.textContent = touch ? 'Type a name first.' : 'Type a name, then press Enter.'; note.classList.add('is-error'); input.focus(); return; }
    saving = true; input.disabled = true; setStatus('Saving region…');
    try {
      const target = redrawing;
      const saved = target && options.onUpdate ? await options.onUpdate(target, geometry, title) : await options.onCreate(geometry, title);
      if (destroyed) return;
      put(target ?? saved, saved);
      const corner = follow?.corner;
      redrawing = undefined; resetDrawing(); renderAll(); setMode('select'); select(saved, 'none'); keepFocus();
      // The keyboard closes after this, and the list comes back: keep following until the next touch.
      if (corner) { keepInView(saved.geometry, corner); showFollowed(); }
      setStatus(target ? `Saved “${saved.title}”.` : `Saved “${saved.title}”. Its note is ${saved.notePath}.`);
    } catch (error) { asked = []; input.disabled = false; note.textContent = failure('save the region', error); note.classList.add('is-error'); }
    finally { saving = false; settle(); }
  };
  const finishPolygon = () => {
    const geometry = normalizePolygon(polygonPoints);
    if (polygonPoints.length < 3 || !geometryIsUsable(geometry)) { setStatus('Place at least three points.'); return; }
    drawingShape?.remove(); drawingShape = svgElement('polygon'); drawingShape.classList.add('region-editor__draft');
    drawShape(drawingShape, geometry); svg.append(drawingShape);
    askForName(geometry);
  };

  /** Takes the regions as the plugin now reads them, keeping the selection when it still exists. */
  const applyRegions = (next: Region[]) => {
    if (JSON.stringify(next) === JSON.stringify(regions)) return;
    regions.splice(0, regions.length, ...next);
    renderAll();
    // A tab that Obsidian restores at its start opens before the notes are read.
    if (!toolChosen && regions.length && mode !== 'select' && !drawingStart && !namer && !polygonPoints.length) setMode('select');
  };
  const settle = () => {
    if (pending && !drag && !saving && !endRename) { const next = pending; pending = undefined; applyRegions(next); }
    showHistory();
    const way = saving || destroyed ? undefined : asked.shift();
    if (way) void step(way);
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
    if (drag || drawingStart || namer) {
      if (way === 'redo') return true;
      if (!touches.cancel() && drag) cancelDrag();
      if (!cancel()) setStatus('The change was not made.');
      return true;
    }
    if (mode === 'polygon' && way === 'undo' && polygonPoints.length) { takenPoints.push(polygonPoints.pop()!); drawPolygon(); setStatus('Took back the last point.'); return true; }
    if (mode === 'polygon' && way === 'redo' && takenPoints.length) { polygonPoints.push(takenPoints.pop()!); drawPolygon(); setStatus('Placed the point again.'); return true; }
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
    const box = cropBox(geometry);
    viewport.scrollTo?.({ left: (box.x + box.width / 2) * stage.clientWidth - viewport.clientWidth / 2, top: (box.y + box.height / 2) * stage.clientHeight - viewport.clientHeight / 2 });
  };
  const cornerOfView = (): Point => ({ x: viewport.scrollLeft / (stage.clientWidth || 1), y: viewport.scrollTop / (stage.clientHeight || 1) });
  const keepInView = (geometry: Geometry, corner = cornerOfView()) => { follow = { geometry, corner }; };
  /** Puts the view back where the owner left it, then moves it no further than the shape needs. */
  const showFollowed = () => {
    if (!follow || zoom <= 1) return;
    const box = cropBox(follow.geometry, stage.clientWidth, stage.clientHeight);
    const along = (start: number, from: number, size: number, room: number) => {
      const margin = Math.min(TOUCH_REACH, Math.max(0, (room - size) / 2));
      if (size > room) return from + (size - room) / 2;
      return Math.max(from + size + margin - room, Math.min(from - margin, start));
    };
    viewport.scrollTo?.({ left: along(follow.corner.x * stage.clientWidth, box.x, box.width, viewport.clientWidth), top: along(follow.corner.y * stage.clientHeight, box.y, box.height, viewport.clientHeight) });
  };
  /** Marks a region selected without rebuilding the list, so keyboard focus stays where it is. */
  const select = (region: Region | undefined, show: 'none' | 'scroll') => { chosen = region && { id: region.id, notePath: region.notePath }; showSelected(show); };
  /** Shows what is selected as it is now. */
  const showSelected = (show: 'none' | 'scroll' = 'none') => keepingFocus(() => {
    const region = current(chosen);
    selectedId = region?.id; if (region) chosen = { id: region.id, notePath: region.notePath };
    for (const node of svg.querySelectorAll<SVGElement>('.region-editor__region')) node.classList.toggle('is-selected', node.dataset.regionId === selectedId);
    for (const item of list.querySelectorAll<HTMLElement>('.region-editor__item')) {
      const isSelected = item.dataset.regionId === selectedId;
      item.classList.toggle('is-selected', isSelected); item.setAttribute('aria-selected', String(isSelected));
      const details = item.querySelector<HTMLElement>('.region-editor__details')!;
      details.replaceChildren(); details.hidden = !isSelected;
      if (isSelected && region) fillDetails(region, details);
    }
    if (region) raise(region);
    renderHandles();
    if (region && show === 'scroll') reveal(region.geometry);
  });
  /** Draws a region over those with the same shape, so that the one that is selected is the one that shows. */
  const raise = (region: Region) => {
    const shape = shapeFor(region.id), nodes = Array.from(svg.querySelectorAll<SVGElement>('.region-editor__region'));
    const above = nodes.slice(nodes.indexOf(shape!) + 1).filter((node) => { const other = regionById(node.dataset.regionId); return other && isSameShape(other, region); }).at(-1);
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
  const renderAll = () => keepingFocus(() => {
    showHistory();
    for (const node of svg.querySelectorAll('.region-editor__region')) node.remove();
    list.replaceChildren();
    for (const region of stacked()) renderShape(region);
    for (const region of regions) renderItem(region);
    count.textContent = regions.length ? String(regions.length) : '';
    showEmpty(); showSelected();
  });
  const renderShape = (region: Region) => {
    const shape = region.geometry.type === 'rect' ? svgElement('rect') : svgElement('polygon');
    shape.classList.add('region-editor__region'); shape.dataset.regionId = region.id;
    shape.setAttribute('aria-label', region.title || 'Untitled region');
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
    item.dataset.regionId = region.id; item.setAttribute('role', 'option'); rows.set(item, region);
    const row = element('div', 'region-editor__item-row');
    const title = element('button', 'region-editor__item-title');
    title.type = 'button'; title.textContent = region.title || 'Untitled region';
    if (options.dragText) {
      title.draggable = true;
      on(title, 'dragstart', ((event: DragEvent) => { event.dataTransfer?.setData('text/plain', options.dragText!(now())); }) as EventListener);
    }
    const more = iconButton('more-horizontal', 'More options', 'region-editor__more');
    row.append(title, more);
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
    saving = true; setStatus(`Saving ${what}…`);
    try {
      const saved = await options.onUpdate(region, geometry, title);
      if (destroyed) return;
      put(region, saved);
      setStatus(`Saved “${saved.title}”.`);
    } catch (error) { asked = []; setStatus(failure(`save ${what}`, error)); }
    finally { saving = false; if (!destroyed) { renderAll(); settle(); keepFocus(); } }
  };
  /** Renames in place, as the file explorer does: Enter or leaving the field saves, Escape restores. */
  const rename = (region: Region) => {
    if (!options.onUpdate) return;
    const item = itemFor(region.id); const title = item?.querySelector<HTMLElement>('.region-editor__item-title');
    if (!item || !title) return;
    const input = element('input', 'region-editor__rename');
    input.type = 'text'; input.value = region.title; input.setAttribute('aria-label', 'Region name');
    title.replaceWith(input); input.focus(); input.select();
    const agree = nameAgreement(input, region.title);
    let done = false;
    const finish = (keep: boolean, agreed?: string) => {
      if (done) return; done = true; endRename = undefined;
      const typed = tidyName(input.value), next = agreed ?? typed;
      input.replaceWith(title); title.focus();
      if (keep && next && next !== region.title) {
        if (agreed === undefined && noteName(next) !== next) setStatus(`The name was not changed: “${typed}” does not work as a note name. You can use “${noteName(typed)}”.`);
        else { title.textContent = next; void update(region, region.geometry, next, 'the name'); return; }
      } else setStatus('');
      settle();
    };
    on(input, 'keydown', ((event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const answer = agree('Press Enter');
      if (answer.ask) setStatus(answer.ask); else finish(true, answer.name);
    }) as EventListener);
    on(input, 'blur', () => finish(true));
    endRename = finish;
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
    redrawing = region; setMode(region.geometry.type);
  };
  const remove = async (region: Region) => {
    if (!options.onDelete || saving) return;
    saving = true;
    try {
      const says = await options.onDelete(region);
      if (!says || destroyed) return;
      const index = regions.findIndex(({ notePath }) => notePath === region.notePath);
      if (index >= 0) regions.splice(index, 1);
      if (chosen?.notePath === region.notePath) chosen = undefined;
      renderAll(); tell(says); keepFocus();
    } catch (error) { asked = []; setStatus(failure('delete the region', error)); }
    finally { saving = false; settle(); }
  };
  const showMenu = (shown: Region, event: MouseEvent) => {
    const menu = new Menu();
    /** The note can get another name while the menu is open. */
    const act = (work: (region: Region) => void) => (event?: MouseEvent | KeyboardEvent) => once(event, () => work(current(shown) ?? shown));
    if (options.onUpdate) menu.addItem((item) => item.setTitle('Rename').setIcon('pencil').onClick(act(rename)));
    if (options.onDuplicate) menu.addItem((item) => item.setTitle('Duplicate').setIcon('copy').onClick(act((region) => void duplicate(region))));
    menu.addItem((item) => item.setTitle('Open region note').setIcon('file-text').onClick(act((region) => options.onOpenNote(region))));
    if (options.onInsertElsewhere) menu.addItem((item) => item.setTitle('Insert in note…').setIcon('file-input').onClick(act((region) => options.onInsertElsewhere?.(region))));
    if (options.onUpdate) menu.addItem((item) => item.setTitle('Redraw shape').setIcon('square-dashed').onClick(act(redraw)));
    if (options.onOpenArticle) menu.addItem((item) => item.setTitle('Open source note').setIcon('file-text').onClick(act(() => options.onOpenArticle?.())));
    if (options.onDelete) {
      menu.addSeparator();
      menu.addItem((item) => item.setTitle('Delete region').setIcon('trash-2').setWarning(true).onClick(act((region) => void remove(region))));
    }
    menu.showAtMouseEvent(event);
  };

  // Handles: drag a corner or vertex, or the whole shape, and save on release.

  const renderHandles = () => {
    handleLayer.replaceChildren();
    if (polygonPoints.length && !namer) drawPolygon();
    const region = regionById(selectedId);
    if (!region || mode !== 'select' || !options.onUpdate) return;
    handlePoints(region.geometry).forEach((point, index) => {
      const grip = element('div', 'region-editor__handle');
      grip.style.left = `${point.x * 100}%`; grip.style.top = `${point.y * 100}%`;
      on(grip, 'pointerdown', ((event: PointerEvent) => {
        if (saving || event.button !== 0) return;
        event.stopPropagation(); startDrag(event, regionById(region.id)!, index);
      }) as EventListener);
      handleLayer.append(grip);
    });
  };
  const placeHandles = (geometry: Geometry) => {
    const grips = handleLayer.querySelectorAll<HTMLElement>('.region-editor__handle');
    handlePoints(geometry).forEach((point, index) => { const grip = grips[index]; if (grip) { grip.style.left = `${point.x * 100}%`; grip.style.top = `${point.y * 100}%`; } });
  };
  const startDrag = (event: PointerEvent, region: Region, handle: number | undefined, grip?: Point) => {
    if (!options.onUpdate) return;
    options.onBegin?.();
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
    placeHandles(drag.geometry);
  };
  const cancelDrag = () => { if (!drag) return; drag = undefined; renderAll(); settle(); };
  const endDrag = () => {
    if (!drag) return;
    const { region, geometry, moved } = drag; drag = undefined;
    if (!moved) { settle(); return; }
    if (!geometryIsUsable(geometry)) { setStatus('The region is too small. It was not changed.'); renderAll(); settle(); return; }
    void update(region, geometry, region.title, 'the shape');
  };

  // Zoom ------------------------------------------------------------------

  /** At 100% the whole image fits the viewport in both directions; zoom multiplies that. */
  const setZoom = (next: number) => {
    zoom = Math.max(1, Math.min(MAX_ZOOM, next));
    const ratio = options.source.width / options.source.height;
    stage.style.width = `calc(${zoom} * min(100%, ${VIEWPORT_HEIGHT} * ${ratio}))`;
    zoomLevel.textContent = `${Math.round(zoom * 100)}%`;
    zoomOutButton.disabled = zoom <= 1; zoomInButton.disabled = zoom >= MAX_ZOOM;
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
    drawingShape.setAttribute('points', geometryToSvgPoints(polygonPoints));
    if (!touch) { closeDock(); return; }
    for (const point of polygonPoints) {
      const mark = element('div', 'region-editor__vertex');
      mark.style.left = `${point.x * 100}%`; mark.style.top = `${point.y * 100}%`; handleLayer.append(mark);
    }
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
  let stroke: { move(event: PointerEvent): void; end(event: PointerEvent): void; undo(): void } | undefined;
  /** Moves the zoomed image under the finger. `tap` runs when the finger did not travel. */
  const panStroke = (event: PointerEvent, tap?: () => void) => {
    const start = { x: event.clientX, y: event.clientY }, scroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
    let moved = false;
    return {
      move: (now: PointerEvent) => {
        moved ||= Math.hypot(now.clientX - start.x, now.clientY - start.y) >= TOUCH_THRESHOLD;
        if (!moved || zoom <= 1) return;
        viewport.scrollTo?.({ left: scroll.left + start.x - now.clientX, top: scroll.top + start.y - now.clientY });
        if (follow) follow.corner = cornerOfView();
      },
      end: () => { if (!moved) tap?.(); },
      undo: () => undefined,
    };
  };
  const rectStroke = (event: PointerEvent) => {
    const start = { x: event.clientX, y: event.clientY }; options.onBegin?.(); drawingStart = pointFromEvent(event);
    const travelled = (now: PointerEvent) => Math.hypot(now.clientX - start.x, now.clientY - start.y) >= TOUCH_THRESHOLD;
    return {
      move: (now: PointerEvent) => {
        if (!drawingStart || (!drawingShape && !travelled(now))) return;
        if (!drawingShape) { drawingShape = svgElement('rect'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
        drawShape(drawingShape, normalizeRect(drawingStart, pointFromEvent(now)));
      },
      end: (now: PointerEvent) => {
        if (!drawingStart) return;
        const geometry = normalizeRect(drawingStart, pointFromEvent(now)); drawingStart = undefined;
        if (!travelled(now) || !geometryIsUsable(geometry)) { resetDrawing(); hint(); return; }
        if (!drawingShape) { drawingShape = svgElement('rect'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
        drawShape(drawingShape, geometry); askForName(geometry);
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
    const index = polygonPoints.push(point) - 1; drawPolygon();
    return {
      move: (now: PointerEvent) => { if (index >= polygonPoints.length) return; polygonPoints[index] = pointFromEvent(now); drawPolygon(); },
      end: () => setStatus(TOUCH_HINTS.polygon),
      undo: () => { polygonPoints.splice(index, 1); lastTap = 0; drawPolygon(); },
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
    if (near && near.distance > HANDLE_EDGE && isOver) near = undefined;
    if (!near && top !== selected) return panStroke(event, tap);
    startDrag(event, selected, near?.index, near?.grip);
    return {
      move: moveDrag,
      end: () => { const moved = drag?.moved; endDrag(); if (!moved && top) tap(); },
      undo: cancelDrag,
    };
  };
  /** The point of the image that was between the fingers when the pinch began, and the zoom then. */
  let pinch: { point: Point; zoom: number } | undefined;
  const touches = listenForTouch({ root, surface: viewport, ignores: (target) => !!target.closest('.region-editor__namer') }, {
    start(event) {
      endRename?.(true);
      if (saving) return;
      if (namer) stroke = panStroke(event);
      else if (mode === 'select') stroke = selectStroke(event);
      else if (stage.contains(event.target as Node)) stroke = mode === 'rect' ? rectStroke(event) : polygonStroke(event);
    },
    move(event) { stroke?.move(event); },
    end(event) { const ended = stroke; stroke = undefined; ended?.end(event); },
    cancel() { const undone = stroke; stroke = undefined; undone?.undo(); },
    pinchStart(centre) { pinch = { point: unboundedPoint(new MouseEvent('pinch', { clientX: centre.x, clientY: centre.y })), zoom }; },
    pinchMove(scale, centre) {
      if (!pinch) return;
      setZoom(pinch.zoom * scale);
      if (zoom === 1) { viewport.scrollTo?.({ left: 0, top: 0 }); return; }
      // Scroll until the same part of the image is between the fingers again.
      const bounds = svg.getBoundingClientRect();
      viewport.scrollTo?.({ left: viewport.scrollLeft + bounds.left + pinch.point.x * bounds.width - centre.x, top: viewport.scrollTop + bounds.top + pinch.point.y * bounds.height - centre.y });
      if (follow) follow.corner = cornerOfView();
    },
  });
  const resized = new ResizeObserver(showFollowed); resized.observe(viewport);
  cleanups.push(() => { touches.destroy(); resized.disconnect(); });
  // Once a shape is saved, the owner's next touch, click or wheel takes the view back.
  for (const type of ['pointerdown', 'wheel']) listen(root, type, () => { if (!namer) follow = undefined; }, { capture: true, passive: true });

  // Events ----------------------------------------------------------------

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
  listen(zoomOutButton, 'click', () => setZoom(zoom - 0.5));
  listen(zoomInButton, 'click', () => setZoom(zoom + 0.5));
  listen(fitButton, 'click', () => setZoom(1));
  listen(viewport, 'wheel', ((event: WheelEvent) => { if (!event.ctrlKey && !event.metaKey) return; event.preventDefault(); setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1)); }) as EventListener, { passive: false });

  listen(svg, 'pointerdown', ((event: PointerEvent) => {
    if (saving || event.button !== 0) return;
    if (mode === 'select') { select(undefined, 'none'); return; }
    if (namer) resetDrawing();
    const point = pointFromEvent(event);
    if (mode === 'polygon') {
      const first = polygonPoints[0], last = polygonPoints[polygonPoints.length - 1];
      if (polygonPoints.length >= 3 && (screenDistance(point, first) <= CLOSE_REACH || screenDistance(point, last) <= CLOSE_REACH)) { finishPolygon(); return; }
      takenPoints = []; if (!polygonPoints.length) options.onBegin?.();
      polygonPoints.push(point); drawPolygon();
      setStatus(polygonPoints.length < 3 ? HINTS.polygon : 'To finish, click the first point, double-click, or press Enter.');
      return;
    }
    options.onBegin?.(); drawingStart = point; svg.setPointerCapture?.(event.pointerId);
  }) as EventListener);
  // The press that finishes a polygon opens the name field; the browser would then move the focus to the image.
  listen(stage, 'mousedown', (event) => { if (namer && !namer.contains(event.target as Node)) event.preventDefault(); });
  listen(stage, 'pointermove', ((event: PointerEvent) => {
    if (drag) { moveDrag(event); return; }
    if (mode !== 'rect' || !drawingStart) return;
    const geometry = normalizeRect(drawingStart, pointFromEvent(event));
    if (!drawingShape) { drawingShape = svgElement('rect'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
    drawShape(drawingShape, geometry);
  }) as EventListener);
  listen(stage, 'pointerup', ((event: PointerEvent) => {
    if (drag) { endDrag(); return; }
    if (mode !== 'rect' || !drawingStart) return;
    const geometry = normalizeRect(drawingStart, pointFromEvent(event)); drawingStart = undefined;
    if (!geometryIsUsable(geometry)) { resetDrawing(); hint(); return; }
    askForName(geometry);
  }) as EventListener);
  listen(stage, 'pointercancel', () => { if (drag) cancelDrag(); else if (drawingStart) resetDrawing(); });

  /**
   * Does what a key means here. True when the key is the editor's, and Obsidian must not act on it:
   * its own F2 renames the last open note, and its Escape moves the focus into that note, where the
   * next Delete removes text.
   */
  const pressKey = (event: KeyboardEvent): boolean => {
    const way = options.history && wayOf(event);
    // In a text field these keys undo typing, which the browser does.
    if (way && !isTextField(event.target)) { if (!event.repeat || !saving) void step(way, event.repeat); return true; }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === 'Escape') {
      if (saving) return true;
      if (endRename) endRename(false); else cancel();
      keepFocus(); return true;
    }
    const selected = regionById(selectedId);
    if (event.key === 'F2') {
      if (saving || isTextField(event.target)) return true;
      if (selected) rename(selected); else setStatus('Select a region first. F2 renames it.');
      return true;
    }
    if (isTextField(event.target) || saving) return false;
    switch (event.key) {
      case 'v': case 'V': toolChosen = true; redrawing = undefined; setMode('select'); return true;
      case 'r': case 'R': toolChosen = true; setMode('rect'); return true;
      case 'p': case 'P': toolChosen = true; setMode('polygon'); return true;
      case 'Enter': if (mode === 'polygon' && polygonPoints.length) { if (!isHeld(event)) finishPolygon(); return true; } return false;
      case 'Delete': case 'Backspace': if (selected && mode === 'select') void remove(selected); return true;
      case '+': case '=': setZoom(zoom + 0.5); return true;
      case '-': setZoom(zoom - 0.5); return true;
      case '0': setZoom(1); return true;
      default: return false;
    }
  };
  listen(root, 'keydown', ((event: KeyboardEvent) => { if (pressKey(event)) { event.preventDefault(); event.stopPropagation(); } }) as EventListener);
  listen(image, 'error', () => setStatus('The image could not be loaded.'));

  const first = regionById(options.selectedId); chosen = first && { id: first.id, notePath: first.notePath };
  renderAll(); showNotice(); setZoom(1); setMode(mode);
  if (image.complete && image.naturalWidth === 0 && options.imageUrl) setStatus('The image could not be loaded.');
  // The modal takes focus after it opens; take it back so the tool keys work at once.
  window.setTimeout(() => { if (!destroyed && !root.contains(root.ownerDocument.activeElement)) root.focus({ preventScroll: true }); }, 0);

  return {
    destroy() { if (destroyed) return; endRename?.(false); destroyed = true; cleanups.splice(0).forEach((cleanup) => cleanup()); root.remove(); },
    cancel,
    pressKey,
    setImage(url: string, path: string, size?: { width: number; height: number }) {
      options.source.path = path; image.src = url; image.alt = path;
      if (!size || destroyed) return;
      Object.assign(options.source, size); image.width = size.width; image.height = size.height; setZoom(zoom);
      // Only that it was written is known here: it can be the same picture.
      if (drag || namer || drawingStart || polygonPoints.length) tell('The image file was written again. Look at your shape before you save it.');
      else setStatus('The image file was written again.');
    },
    setRegions(next: Region[]) { if (destroyed) return; showNotice(); if (drag || saving || endRename) pending = next; else applyRegions(next); },
    refresh() { if (!destroyed) showSelected(); },
    select(id: string) { const region = regionById(id); if (!region) return; select(region, 'scroll'); itemFor(id)?.querySelector<HTMLElement>('.region-editor__item-title')?.focus(); },
  };
}
