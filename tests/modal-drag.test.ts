import { describe, expect, it } from 'vitest';
import { keepOnScreen } from '../src/modal-drag';

// A 400x300 modal centred in an 1000x800 window sits at left 300, top 250 before any move.
const home = { left: 300, top: 250, width: 400, height: 300 };
const view = { width: 1000, height: 800 };

describe('where a dragged modal may go', () => {
  it('goes where it is dragged while it stays on screen', () => {
    expect(keepOnScreen({ x: -100, y: 50 }, home, view)).toEqual({ x: -100, y: 50 });
  });

  it('never puts its title bar above the window', () => {
    expect(keepOnScreen({ x: 0, y: -400 }, home, view)).toEqual({ x: 0, y: -250 });
  });

  it('keeps a strip of the title bar inside the window on every other side', () => {
    expect(keepOnScreen({ x: 900, y: 900 }, home, view, 48)).toEqual({ x: 652, y: 502 });
    expect(keepOnScreen({ x: -900, y: 0 }, home, view, 48)).toEqual({ x: -652, y: 0 });
  });
});
