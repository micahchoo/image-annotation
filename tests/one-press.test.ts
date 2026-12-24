// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const chosen: unknown[] = [];
vi.mock('obsidian', () => ({ FuzzySuggestModal: class { containerEl = document.createElement('div'); constructor(readonly app: unknown) {} selectSuggestion(value: unknown) { chosen.push(value); } } }));
import { followKey, isHeld, onePress, STEPS_ATTRIBUTE } from '../src/one-press';
import { OnePressPicker } from '../src/one-press-picker';

let root: HTMLElement, acts: string[], now: number;
const button = (name: string) => { const el = document.createElement('button'); el.dataset.name = name; el.addEventListener('click', () => acts.push(name)); el.addEventListener('keydown', () => acts.push(`key ${name}`)); root.append(el); return el; };
const keyEvent = (repeat: boolean, key = 'Enter') => new KeyboardEvent('keydown', { key, code: key, repeat, bubbles: true, cancelable: true });
/** True when the element got the key, so the browser would press the button. */
const down = (on: EventTarget, repeat = false, key = 'Enter') => on.dispatchEvent(keyEvent(repeat, key));
const click = (on: EventTarget, detail: number, more: object = {}) => on.dispatchEvent(Object.assign(new MouseEvent('click', { detail, bubbles: true, cancelable: true, clientX: 10, clientY: 10 }), more));
beforeEach(() => { root = document.createElement('div'); document.body.append(root); onePress(root); window.addEventListener('keydown', followKey, true); acts = []; chosen.length = 0; now ??= 1e6; now += 10_000; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => { root.remove(); window.removeEventListener('keydown', followKey, true); vi.restoreAllMocks(); });

describe('a key that is held down', () => {
  it('presses a button once, and does nothing in what opened under it', () => {
    const first = button('first'); expect(down(first)).toBe(true);
    const note = document.createElement('textarea'); document.body.append(note);
    for (let i = 0; i < 5; i++) { now += 30; expect(down(first, true)).toBe(false); expect(down(button('next'), true)).toBe(false); expect(down(note, true)).toBe(false); }
    expect(acts).toEqual(['key first']);
    now += 30; expect(down(note)).toBe(true); now += 500; expect(down(note, true)).toBe(true); note.remove();
  });
  it('does nothing on a button also when it went down somewhere else', () => {
    down(document.body); now += 500; expect(down(button('a'), true)).toBe(false);
    now += 100; expect(down(button('b'))).toBe(true);
  });
  it('is not dead for ever when nobody said that it was released', () => {
    const a = button('a'); down(a); now += 2600; expect(down(a, true)).toBe(true); now += 30; expect(down(a, true)).toBe(false);
  });
  it('still repeats letters and arrows', () => { const a = button('a'); down(a, false, 'x'); now += 30; expect(down(a, true, 'x')).toBe(true); expect(down(a, true, 'ArrowDown')).toBe(true); });
  it('says the same of one event each time it is asked', () => { down(document.body); now += 500; const event = keyEvent(true); expect([isHeld(event), isHeld(event)]).toEqual([true, true]); });
  it('chooses nothing in a list that opened under it, and the next press does', () => {
    class List extends OnePressPicker<string> { getItems() { return []; } getItemText() { return ''; } onChooseItem() {} }
    const list = new List({} as never), pick = (event: Event) => list.selectSuggestion('a' as never, event as never);
    down(button('open')); now += 500; pick(keyEvent(true)); expect(chosen).toEqual([]);
    now += 40; const press = keyEvent(false); pick(press); window.dispatchEvent(press); expect(chosen).toEqual(['a']);
    now += 500; expect(down(document.body, true)).toBe(false);
  });
});

describe('a double click', () => {
  it('acts once, also when another button came under the pointer', () => {
    click(button('a'), 1); now += 90; click(button('b'), 2); expect(acts).toEqual(['a']);
    now += 700; click(button('c'), 1); expect(acts).toEqual(['a', 'c']);
  });
  it('acts once for a finger', () => { const a = button('a'), tap = { pointerType: 'touch' }; click(a, 1, tap); now += 150; click(a, 1, tap); expect(acts).toEqual(['a']); now += 600; click(a, 1, tap); expect(acts).toEqual(['a', 'a']); });
  it('is two steps on a button for steps, but only when both clicks are on it', () => {
    const undo = button('undo'), save = button('save'); undo.setAttribute(STEPS_ATTRIBUTE, '');
    click(undo, 1); now += 90; click(undo, 2); expect(acts).toEqual(['undo', 'undo']);
    now += 700; click(save, 1); now += 90; click(undo, 2); expect(acts).toEqual(['undo', 'undo', 'save']);
  });
});
