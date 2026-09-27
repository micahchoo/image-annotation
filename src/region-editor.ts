import { Menu, setIcon, setTooltip } from 'obsidian';
import type { Geometry, Point, Region, RegionEditorHandle, RegionEditorOptions } from './types';
import { cropBox, dragHandle, geometryIsUsable, geometryToSvgPoints, handlePoints, normalizePoint, normalizePolygon, normalizeRect, translateGeometry } from './geometry';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Screen pixels. A click this close to the first or last polygon point finishes the polygon. */
const CLOSE_REACH = 8;
/** Screen pixels a pointer must travel before a press on a shape becomes a move. */
const DRAG_THRESHOLD = 3;
/** The viewport's height: it is a size container in styles.css, so the image fits whatever holds the editor. */
const VIEWPORT_HEIGHT = '100cqh';

type Mode = 'select' | 'rect' | 'polygon';
const HINTS: Record<Mode, string> = {
  select: 'Select a region to change it. Drag the region or its handles to adjust it.',
  rect: 'Drag on the image to draw a rectangle.',
  polygon: 'Click to place points. To finish, click the first point, double-click, or press Enter.',
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = createEl(tag);
  if (className) node.className = className;
  return node;
}

function svgElement<K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, tag);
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

const isTextField = (target: EventTarget | null) => target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable);
const failure = (what: string, error: unknown) => (error instanceof Error ? `Could not ${what}: ${error.message}` : `Could not ${what}.`);

export function mountRegionEditor(container: HTMLElement, options: RegionEditorOptions): RegionEditorHandle {
  const root = element('section', 'region-editor');
  root.setAttribute('aria-label', 'Region editor'); root.tabIndex = -1;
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
  const spacer = element('div', 'region-editor__spacer');
  const sourceButton = iconButton('file-text', 'Open source note', 'region-editor__source');
  sourceButton.dataset.action = 'source'; sourceButton.hidden = !options.onOpenArticle;
  const zoomGroup = element('div', 'region-editor__group'); zoomGroup.setAttribute('role', 'group'); zoomGroup.setAttribute('aria-label', 'Zoom');
  const zoomOutButton = iconButton('zoom-out', 'Zoom out (−)', 'region-editor__zoom'); zoomOutButton.dataset.action = 'zoom-out';
  const zoomLevel = element('span', 'region-editor__zoom-level');
  const zoomInButton = iconButton('zoom-in', 'Zoom in (+)', 'region-editor__zoom'); zoomInButton.dataset.action = 'zoom-in';
  const fitButton = iconButton('maximize', 'Fit image (0)', 'region-editor__zoom'); fitButton.dataset.action = 'fit';
  zoomGroup.append(zoomOutButton, zoomLevel, zoomInButton, fitButton);
  toolbar.append(tools, spacer, sourceButton, zoomGroup);

  // The image, the shapes over it, and the handles over those.
  const body = element('div', 'region-editor__body');
  const viewport = element('div', 'region-editor__viewport');
  const stage = element('div', 'region-editor__stage');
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
  sidebar.append(heading, empty, list);
  body.append(viewport, sidebar);

  // What to do next, and the keys that do it.
  const footer = element('div', 'region-editor__footer');
  const status = element('div', 'region-editor__status');
  status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const keys = element('div', 'region-editor__keys');
  for (const [key, label] of [['V', 'select'], ['R', 'rectangle'], ['P', 'polygon'], ['Esc', 'cancel']]) {
    const kbd = element('kbd'); kbd.textContent = key; keys.append(kbd, ` ${label} `);
  }
  footer.append(status, keys);
  root.append(toolbar, body, footer);

  const regions = [...options.regions];
  let mode: Mode = regions.length ? 'select' : 'rect';
  let selectedId = options.selectedId;
  let drawingStart: Point | undefined;
  let drawingShape: SVGElement | undefined;
  let polygonPoints: Point[] = [];
  let namer: HTMLElement | undefined;
  let redrawing: Region | undefined;
  let drag: { region: Region; handle?: number; from: Point; screen: Point; geometry: Geometry; moved: boolean } | undefined;
  let saving = false;
  /** Regions handed over while a drag or a save was under way; applied when it ends. */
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
  const hint = () => setStatus(redrawing && mode !== 'select' ? `Redraw “${redrawing.title}”. ${HINTS[mode]}` : HINTS[mode]);
  const pointFromEvent = (event: MouseEvent): Point => {
    const bounds = svg.getBoundingClientRect();
    return normalizePoint({ x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height });
  };
  const screenDistance = (a: Point, b: Point) => {
    const bounds = svg.getBoundingClientRect();
    return Math.hypot((a.x - b.x) * bounds.width, (a.y - b.y) * bounds.height);
  };
  const regionById = (id: string | undefined) => regions.find((region) => region.id === id);
  const shapeFor = (id: string) => Array.from(svg.querySelectorAll<SVGElement>('.region-editor__region')).find((node) => node.dataset.regionId === id);
  const itemFor = (id: string) => Array.from(list.querySelectorAll<HTMLElement>('.region-editor__item')).find((node) => node.dataset.regionId === id);

  // Drawing ---------------------------------------------------------------

  const closeNamer = () => { namer?.remove(); namer = undefined; };
  const resetDrawing = () => {
    drawingStart = undefined; polygonPoints = [];
    drawingShape?.remove(); drawingShape = undefined; closeNamer();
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
  const cancelDrawing = () => { const wasRedrawing = redrawing; resetDrawing(); setMode(wasRedrawing || regions.length ? 'select' : mode); setStatus('Drawing discarded.'); };

  /** Asks for a name beside the finished shape. Enter saves it; Escape discards it. */
  const askForName = (geometry: Geometry) => {
    closeNamer();
    const box = cropBox(geometry);
    namer = element('div', 'region-editor__namer');
    namer.style.left = `${box.x * 100}%`; namer.style.top = `${(box.y + box.height) * 100}%`;
    const input = element('input'); input.type = 'text'; input.autocomplete = 'off';
    input.placeholder = 'Name this region'; input.setAttribute('aria-label', 'Region name');
    input.value = redrawing?.title ?? '';
    const note = element('div', 'region-editor__namer-note');
    note.textContent = 'Enter to save · Esc to discard';
    namer.append(input, note); stage.append(namer);
    on(input, 'keydown', ((event: KeyboardEvent) => {
      if (event.key === 'Enter') { event.preventDefault(); void saveDrawing(geometry, input, note); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelDrawing(); }
    }) as EventListener);
    input.focus({ preventScroll: true });
    setStatus('Name the region, then press Enter.');
  };
  const saveDrawing = async (geometry: Geometry, input: HTMLInputElement, note: HTMLElement) => {
    if (saving) return;
    const title = input.value.trim();
    if (!title) { note.textContent = 'Type a name, then press Enter.'; note.classList.add('is-error'); input.focus(); return; }
    saving = true; input.disabled = true; setStatus('Saving region…');
    try {
      const target = redrawing;
      const saved = target && options.onUpdate ? await options.onUpdate(target, geometry, title) : await options.onCreate(geometry, title);
      if (destroyed) return;
      const index = regions.findIndex((region) => region.id === saved.id);
      if (index >= 0) regions[index] = saved; else regions.push(saved);
      redrawing = undefined; resetDrawing(); renderAll(); setMode('select'); select(saved, 'none');
      setStatus(target ? `Saved “${saved.title}”.` : `Saved “${saved.title}”. Its note is ${saved.notePath}.`);
    } catch (error) { input.disabled = false; note.textContent = failure('save the region', error); note.classList.add('is-error'); }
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
    if (!regionById(selectedId)) selectedId = undefined;
    renderAll();
  };
  const settle = () => { if (pending && !drag && !saving) { const next = pending; pending = undefined; applyRegions(next); } };

  // Selection and the list ------------------------------------------------

  /** Scrolls a region to the middle of the viewport, when the owner has zoomed in. The zoom stays where it is. */
  const reveal = (region: Region) => {
    const box = cropBox(region.geometry);
    viewport.scrollTo?.({ left: (box.x + box.width / 2) * stage.clientWidth - viewport.clientWidth / 2, top: (box.y + box.height / 2) * stage.clientHeight - viewport.clientHeight / 2 });
  };
  /** Marks a region selected without rebuilding the list, so keyboard focus stays where it is. */
  const select = (region: Region | undefined, show: 'none' | 'scroll') => {
    selectedId = region?.id;
    for (const node of svg.querySelectorAll<SVGElement>('.region-editor__region')) node.classList.toggle('is-selected', node.dataset.regionId === selectedId);
    for (const item of list.querySelectorAll<HTMLElement>('.region-editor__item')) {
      const chosen = item.dataset.regionId === selectedId;
      item.classList.toggle('is-selected', chosen); item.setAttribute('aria-selected', String(chosen));
      const details = item.querySelector<HTMLElement>('.region-editor__details')!;
      details.replaceChildren(); details.hidden = !chosen;
      if (chosen && region) fillDetails(region, details);
    }
    renderHandles();
    if (region && show === 'scroll') reveal(region);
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
  const renderAll = () => {
    for (const node of svg.querySelectorAll('.region-editor__region')) node.remove();
    list.replaceChildren();
    for (const region of regions) { renderShape(region); renderItem(region); }
    count.textContent = regions.length ? String(regions.length) : '';
    empty.hidden = regions.length > 0;
    select(regionById(selectedId), 'none');
  };
  const renderShape = (region: Region) => {
    const shape = region.geometry.type === 'rect' ? svgElement('rect') : svgElement('polygon');
    shape.classList.add('region-editor__region'); shape.dataset.regionId = region.id;
    shape.setAttribute('aria-label', region.title || 'Untitled region');
    drawShape(shape, region.geometry);
    on(shape, 'pointerdown', ((event: PointerEvent) => {
      if (mode !== 'select' || saving || event.button !== 0) return;
      event.stopPropagation();
      const current = regionById(region.id)!;
      if (selectedId !== current.id) select(current, 'none');
      startDrag(event, current, undefined);
    }) as EventListener);
    on(shape, 'contextmenu', ((event: MouseEvent) => { event.preventDefault(); const current = regionById(region.id); if (current) { select(current, 'none'); showMenu(current, event); } }) as EventListener);
    svg.insertBefore(shape, drawingShape ?? null);
  };
  const renderItem = (region: Region) => {
    const item = element('div', 'region-editor__item');
    item.dataset.regionId = region.id; item.setAttribute('role', 'option');
    const row = element('div', 'region-editor__item-row');
    const title = element('button', 'region-editor__item-title');
    title.type = 'button'; title.textContent = region.title || 'Untitled region';
    if (options.dragText) {
      title.draggable = true;
      on(title, 'dragstart', ((event: DragEvent) => { event.dataTransfer?.setData('text/plain', options.dragText!(current())); }) as EventListener);
    }
    const more = iconButton('more-horizontal', 'More options', 'region-editor__more');
    row.append(title, more);
    const details = element('div', 'region-editor__details'); details.hidden = true;
    item.append(row, details); list.append(item);
    const current = () => regionById(region.id)!;
    on(title, 'click', () => { if (selectedId !== region.id) select(current(), 'scroll'); });
    on(title, 'dblclick', () => rename(current()));
    on(more, 'click', ((event: MouseEvent) => { select(current(), 'none'); showMenu(current(), event); }) as EventListener);
    on(item, 'contextmenu', ((event: MouseEvent) => { event.preventDefault(); select(current(), 'none'); showMenu(current(), event); }) as EventListener);
  };

  // Changing a saved region -----------------------------------------------

  const update = async (region: Region, geometry: Geometry, title: string, what: string) => {
    if (!options.onUpdate || saving) return;
    saving = true; setStatus(`Saving ${what}…`);
    try {
      const saved = await options.onUpdate(region, geometry, title);
      if (destroyed) return;
      regions[regions.findIndex((candidate) => candidate.id === saved.id)] = saved;
      setStatus(`Saved “${saved.title}”.`);
    } catch (error) { setStatus(failure(`save ${what}`, error)); }
    finally { saving = false; if (!destroyed) { renderAll(); settle(); } }
  };
  /** Renames in place, as the file explorer does: Enter or leaving the field saves, Escape restores. */
  const rename = (region: Region) => {
    if (!options.onUpdate) return;
    const item = itemFor(region.id); const title = item?.querySelector<HTMLElement>('.region-editor__item-title');
    if (!item || !title) return;
    const input = element('input', 'region-editor__rename');
    input.type = 'text'; input.value = region.title; input.setAttribute('aria-label', 'Region name');
    title.replaceWith(input); input.focus(); input.select();
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return; done = true;
      const next = input.value.trim();
      input.replaceWith(title);
      if (keep && next && next !== region.title) { title.textContent = next; void update(region, region.geometry, next, 'the name'); }
      title.focus();
    };
    on(input, 'keydown', ((event: KeyboardEvent) => {
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
    }) as EventListener);
    on(input, 'blur', () => finish(true));
  };
  const duplicate = async (region: Region) => {
    if (!options.onDuplicate || saving) return;
    saving = true; setStatus('Duplicating region…');
    try {
      const copy = await options.onDuplicate(region);
      if (destroyed) return;
      if (!regionById(copy.id)) regions.push(copy);
      renderAll(); select(copy, 'scroll'); setStatus(`Made “${copy.title}”, with the same shape and nothing written yet.`);
    } catch (error) { setStatus(failure('duplicate the region', error)); }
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
      if (!(await options.onDelete(region)) || destroyed) return;
      regions.splice(regions.findIndex((candidate) => candidate.id === region.id), 1);
      if (selectedId === region.id) selectedId = undefined;
      renderAll(); setStatus(`Deleted “${region.title}”.`);
    } catch (error) { setStatus(failure('delete the region', error)); }
    finally { saving = false; settle(); }
  };
  const showMenu = (region: Region, event: MouseEvent) => {
    const menu = new Menu();
    if (options.onUpdate) menu.addItem((item) => item.setTitle('Rename').setIcon('pencil').onClick(() => rename(region)));
    if (options.onDuplicate) menu.addItem((item) => item.setTitle('Duplicate').setIcon('copy').onClick(() => void duplicate(region)));
    menu.addItem((item) => item.setTitle('Open region note').setIcon('file-text').onClick(() => options.onOpenNote(region)));
    if (options.onInsertElsewhere) menu.addItem((item) => item.setTitle('Insert in note…').setIcon('file-input').onClick(() => options.onInsertElsewhere?.(region)));
    if (options.onUpdate) menu.addItem((item) => item.setTitle('Redraw shape').setIcon('square-dashed').onClick(() => redraw(region)));
    if (options.onOpenArticle) menu.addItem((item) => item.setTitle('Open source note').setIcon('file-text').onClick(() => options.onOpenArticle?.()));
    if (options.onDelete) {
      menu.addSeparator();
      menu.addItem((item) => item.setTitle('Delete region').setIcon('trash-2').setWarning(true).onClick(() => void remove(region)));
    }
    menu.showAtMouseEvent(event);
  };

  // Handles: drag a corner or vertex, or the whole shape, and save on release.

  const renderHandles = () => {
    handleLayer.replaceChildren();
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
  const startDrag = (event: PointerEvent, region: Region, handle: number | undefined) => {
    if (!options.onUpdate) return;
    drag = { region, handle, from: pointFromEvent(event), screen: { x: event.clientX, y: event.clientY }, geometry: region.geometry, moved: false };
    (event.target as Element).setPointerCapture?.(event.pointerId);
  };
  const moveDrag = (event: PointerEvent) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.screen.x, event.clientY - drag.screen.y) < DRAG_THRESHOLD) return;
    drag.moved = true;
    const point = pointFromEvent(event);
    drag.geometry = drag.handle === undefined
      ? translateGeometry(drag.region.geometry, point.x - drag.from.x, point.y - drag.from.y)
      : dragHandle(drag.region.geometry, drag.handle, point);
    const shape = shapeFor(drag.region.id); if (shape) drawShape(shape, drag.geometry);
    placeHandles(drag.geometry);
  };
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
    zoom = Math.max(1, Math.min(4, next));
    const ratio = options.source.width / options.source.height;
    stage.style.width = `calc(${zoom} * min(100%, ${VIEWPORT_HEIGHT} * ${ratio}))`;
    zoomLevel.textContent = `${Math.round(zoom * 100)}%`;
    zoomOutButton.disabled = zoom <= 1; zoomInButton.disabled = zoom >= 4;
  };

  // Events ----------------------------------------------------------------

  listen(root, 'click', ((event: Event) => { if (saving) { event.preventDefault(); event.stopImmediatePropagation(); } }), { capture: true });
  for (const [name, button] of Object.entries(toolButtons)) listen(button, 'click', () => { redrawing = undefined; setMode(name as Mode); });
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
      polygonPoints.push(point);
      if (!drawingShape) { drawingShape = svgElement('polyline'); drawingShape.classList.add('region-editor__draft'); svg.append(drawingShape); }
      drawingShape.setAttribute('points', geometryToSvgPoints(polygonPoints));
      setStatus(polygonPoints.length < 3 ? HINTS.polygon : 'To finish, click the first point, double-click, or press Enter.');
      return;
    }
    drawingStart = point; svg.setPointerCapture?.(event.pointerId);
  }) as EventListener);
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
  listen(stage, 'pointercancel', () => { if (drag) { drag = undefined; renderAll(); } else if (drawingStart) resetDrawing(); });

  listen(root, 'keydown', ((event: KeyboardEvent) => {
    if (isTextField(event.target) || event.ctrlKey || event.metaKey || event.altKey || saving) return;
    const selected = regionById(selectedId);
    const handled = (() => {
      switch (event.key) {
        case 'v': case 'V': redrawing = undefined; setMode('select'); return true;
        case 'r': case 'R': setMode('rect'); return true;
        case 'p': case 'P': setMode('polygon'); return true;
        case 'Enter': if (mode === 'polygon' && polygonPoints.length) { finishPolygon(); return true; } return false;
        case 'Escape': return cancel();
        case 'Delete': case 'Backspace': if (selected && mode === 'select') { void remove(selected); return true; } return false;
        case 'F2': if (selected) { rename(selected); return true; } return false;
        case '+': case '=': setZoom(zoom + 0.5); return true;
        case '-': setZoom(zoom - 0.5); return true;
        case '0': setZoom(1); return true;
        default: return false;
      }
    })();
    if (handled) { event.preventDefault(); event.stopPropagation(); }
  }) as EventListener);
  listen(image, 'error', () => setStatus('The image could not be loaded.'));

  renderAll(); setZoom(1); setMode(mode);
  if (image.complete && image.naturalWidth === 0 && options.imageUrl) setStatus('The image could not be loaded.');
  // The modal takes focus after it opens; take it back so the tool keys work at once.
  window.setTimeout(() => { if (!destroyed && !root.contains(document.activeElement)) root.focus({ preventScroll: true }); }, 0);

  return {
    destroy() { if (destroyed) return; destroyed = true; cleanups.splice(0).forEach((cleanup) => cleanup()); root.remove(); },
    cancel,
    setRegions(next: Region[]) { if (destroyed) return; if (drag || saving) pending = next; else applyRegions(next); },
    refresh() { if (!destroyed) select(regionById(selectedId), 'none'); },
    select(id: string) { const region = regionById(id); if (!region) return; select(region, 'scroll'); itemFor(id)?.querySelector<HTMLElement>('.region-editor__item-title')?.focus(); },
  };
}
