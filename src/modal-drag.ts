import type { Modal } from 'obsidian';

interface Offset { x: number; y: number }
interface Box { left: number; top: number; width: number; height: number }

/**
 * Clamps a drag offset so the title bar stays reachable: never above the window, and at least
 * `keep` pixels of it inside on the other three sides. `home` is the modal's box with no offset.
 */
export function keepOnScreen(offset: Offset, home: Box, view: { width: number; height: number }, keep = 48): Offset {
  const x = Math.max(keep - home.left - home.width, Math.min(view.width - keep - home.left, offset.x));
  const y = Math.max(-home.top, Math.min(view.height - keep - home.top, offset.y));
  return { x, y };
}

/**
 * Lets the owner drag a modal by its title bar, as a window is dragged. The offset is handed back
 * through `moved` so the next modal of the same kind can open where the owner left this one.
 */
export function makeMovable(modal: Modal, start: Offset, moved: (offset: Offset) => void): void {
  const { modalEl } = modal;
  const bar = modalEl.querySelector<HTMLElement>('.modal-header') ?? modalEl.querySelector<HTMLElement>('.modal-title');
  if (!bar) return;
  modalEl.addClass('ia-movable');
  let offset = start;
  const place = () => { modalEl.style.translate = `${offset.x}px ${offset.y}px`; };
  const home = (): Box => { const box = modalEl.getBoundingClientRect(); return { left: box.left - offset.x, top: box.top - offset.y, width: box.width, height: box.height }; };
  const view = () => ({ width: modalEl.win.innerWidth, height: modalEl.win.innerHeight });
  place();
  bar.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.target as Element).closest('button, input, a, .clickable-icon')) return;
    event.preventDefault();
    const from = { x: event.clientX - offset.x, y: event.clientY - offset.y }, box = home();
    // The window, not the bar, hears the drag: a fast pointer leaves the bar behind.
    const win = modalEl.win;
    const move = (next: PointerEvent) => { offset = keepOnScreen({ x: next.clientX - from.x, y: next.clientY - from.y }, box, view()); place(); };
    const stop = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', stop); win.removeEventListener('pointercancel', stop); moved(offset); };
    win.addEventListener('pointermove', move); win.addEventListener('pointerup', stop); win.addEventListener('pointercancel', stop);
  });
  // Double-click the title bar to put the modal back in the middle.
  bar.addEventListener('dblclick', () => { offset = { x: 0, y: 0 }; place(); moved(offset); });
}
