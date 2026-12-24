/**
 * What the editor must hold after each key, written a second time and in whole pixels only, so that it
 * shares no arithmetic with src/. The unit test and the replay in Obsidian play the same random keys
 * on the editor and on this, and compare.
 */
export interface Pt { x: number; y: number }
export type Shape = { type: 'rect'; l: number; t: number; w: number; h: number } | { type: 'polygon'; pts: Pt[] };
export interface Known { title: string; shape: Shape }
type Mode = 'select' | 'rect' | 'polygon';
/** What another device does to a region while no editor is open. */
export interface Change { of: string; shape?: Shape; title?: string }
interface Turn { before: Known[]; after: Known[]; /** The region that is selected after an undo, and after a redo. */ back?: string; again?: string }
const WAYS: Record<string, Pt> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
const copy = <T>(value: T): T => structuredClone(value);
const within = (value: number, low: number, high: number) => (value < low ? low : value > high ? high : value);

export class Model {
  mode: Mode; sel?: string; held?: number; cursor?: Pt; corner?: Pt; points: Pt[] = []; taken: Pt[] = []; carried?: Shape;
  naming?: { shape: Shape; text: string }; numbers?: { text: string; opened: string; of?: string; /** The shape when they were opened. */ from?: string }; redraws?: string; /** The region as it was when its redraw began. */ from?: { title: string; shape: string };
  /** `from` is the name when the field was opened. A name that came back is saved by Enter only. */ renaming?: { of: string; text: string; from: string; isBack?: boolean }; /** Such a name, when its field was left. */ unsaved?: { of: string; text: string; from: string };
  /** The crosshair was just put in the middle of the view, which the owner of this model can tell better. */ fresh = false; centre?: Pt;
  private toolChosen = false; /** Presses of arrows in a row are one step. */ private moving?: Turn; private turns: Turn[] = []; private undone: Turn[] = [];
  constructor(readonly W: number, readonly H: number, public regions: Known[], /** Pixels across the view, for the long step. */ public inView = () => Math.max(W, H)) { this.mode = regions.length ? 'select' : 'rect'; }

  // What the screen promises
  get digits() { let d = 4; while (Math.max(this.W, this.H) / 10 ** d >= 0.5) d++; return d; }
  get long() { let best = 1; for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]) if (step <= this.inView() / 50 + 1e-9) best = step; return best; }
  least(side: number) { let n = 1; while (!(n / side - 10 ** -this.digits > 0.001 + 1e-12)) n++; return n; }
  find(title?: string) { return this.regions.find((one) => one.title === title); }
  get field() { return this.renaming ? 'rename' : this.naming ? 'name' : this.numbers ? 'numbers' : undefined; }
  /** The unfinished shape that must be on the screen. */
  get draft(): Shape | undefined { return this.naming?.shape ?? this.carried ?? (this.corner && this.cursor ? this.between(this.corner, this.cursor) : undefined); }

  private between(a: Pt, b: Pt): Shape { return { type: 'rect', l: Math.min(a.x, b.x), t: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; }
  private box(shape: Shape) { if (shape.type === 'rect') return shape; const xs = shape.pts.map((p) => p.x), ys = shape.pts.map((p) => p.y), l = Math.min(...xs), t = Math.min(...ys); return { l, t, w: Math.max(...xs) - l, h: Math.max(...ys) - t }; }
  private usable(shape: Shape) {
    if (shape.type === 'rect') return shape.w >= this.least(this.W) && shape.h >= this.least(this.H);
    const f = (value: number, side: number) => Number((value / side).toFixed(this.digits));
    let twice = 0; shape.pts.forEach((p, i) => { const q = shape.pts[(i + 1) % shape.pts.length]; twice += f(p.x, this.W) * f(q.y, this.H) - f(q.x, this.W) * f(p.y, this.H); });
    return shape.pts.length >= 3 && Math.abs(twice) > 0.001;
  }
  private move(shape: Shape, held: number | undefined, by: Pt): Shape {
    const next = copy(shape);
    if (held === undefined) {
      const { l, t, w, h } = this.box(shape), dx = within(l + by.x, 0, this.W - w) - l, dy = within(t + by.y, 0, this.H - h) - t;
      if (next.type === 'rect') { next.l += dx; next.t += dy; } else for (const p of next.pts) { p.x += dx; p.y += dy; }
    } else if (next.type === 'polygon') { const p = next.pts[held]; p.x = within(p.x + by.x, 0, this.W); p.y = within(p.y + by.y, 0, this.H); }
    else {
      const right = held === 1 || held === 2, low = held > 1, lw = Math.min(next.w, this.least(this.W)), lh = Math.min(next.h, this.least(this.H));
      if (by.x) { if (right) next.w = within(next.w + by.x, lw, this.W - next.l); else { const edge = next.l + next.w; next.l = within(next.l + by.x, 0, edge - lw); next.w = edge - next.l; } }
      if (by.y) { if (low) next.h = within(next.h + by.y, lh, this.H - next.t); else { const edge = next.t + next.h; next.t = within(next.t + by.y, 0, edge - lh); next.h = edge - next.t; } }
    }
    return next;
  }
  private commit(change: () => void, back?: string, again?: string) { const before = copy(this.regions); change(); this.turns.push({ before, after: copy(this.regions), back, again }); this.undone = []; if (this.turns.length > 100) this.turns.shift(); }
  private busy() { return !!(this.points.length || this.corner || this.carried || this.naming || this.numbers); }
  private reset() { this.points = []; this.taken = []; this.corner = this.carried = this.naming = this.numbers = undefined; }
  private setMode(next: Mode) { if (next === 'select') this.redraws = undefined; if (next !== this.mode) this.cursor = this.held = undefined; this.mode = next; this.reset(); }
  private cancel() { if (!this.busy() && !this.redraws) return; const was = this.redraws; this.reset(); this.setMode(was || this.regions.length ? 'select' : this.mode); }
  private select(title?: string) { if (title !== this.sel) this.held = undefined; this.sel = title; }
  private middle(): Pt { const last = this.points.at(-1); this.fresh = !last; return last ? { ...last } : this.centre ?? { x: Math.round(this.W / 2), y: Math.round(this.H / 2) }; }
  private free(title: string, own?: string) { if (title === own) return title; const taken = (name: string) => this.regions.some((one) => one.title.toLowerCase() === name.toLowerCase() && one.title !== own); if (!taken(title)) return title; for (let n = 1; ; n++) if (!taken(`${title} ${n}`)) return `${title} ${n}`; }
  text(shape?: Shape) { return !shape ? '' : shape.type === 'rect' ? `${shape.l} ${shape.t} ${shape.w} ${shape.h}` : shape.pts.map((p) => `${p.x},${p.y}`).join(' '); }

  // What the person does
  /** Pressed once, with `repeats` more while it is held. */
  arrow(key: string, shift = false, repeats = 0) {
    if (this.field || (this.mode === 'select' && !this.sel)) return;
    const way = WAYS[key], by = { x: way.x * (shift ? this.long : 1), y: way.y * (shift ? this.long : 1) }, region = this.find(this.sel);
    if (this.mode === 'select') {
      let shape = region!.shape; for (let i = 0; i <= repeats; i++) shape = this.move(shape, this.held, by);
      if (JSON.stringify(shape) === JSON.stringify(region!.shape) || (this.held !== undefined && shape.type === 'polygon' && !this.usable(shape))) return;
      const last = this.turns.at(-1);
      if (last && last === this.moving && last.back === this.sel) { this.find(this.sel)!.shape = shape; last.after = copy(this.regions); if (JSON.stringify(last.after) === JSON.stringify(last.before)) this.turns.pop(); return; }
      this.commit(() => { this.find(this.sel)!.shape = shape; }, this.sel, this.sel); this.moving = this.turns.at(-1); return;
    }
    for (let i = 0; i <= repeats; i++) {
      if (this.carried) this.carried = this.move(this.carried, undefined, by);
      else { this.cursor ??= this.middle(); this.cursor = { x: within(this.cursor.x + by.x, 0, this.W), y: within(this.cursor.y + by.y, 0, this.H) }; }
    }
  }
  /** A corner or point that is not there any more is not held. */
  checkHeld() { const shape = this.find(this.sel)?.shape; if (shape?.type === 'polygon' && this.held !== undefined && this.held >= shape.pts.length) this.held = undefined; }
  /** A press on a name in the list. */
  pick(title: string) { if (!this.field) this.select(title); }
  /** Anything but an arrow ends a movement. */
  /** The question is on the screen. */ isAsked = false;
  still() { this.moving = undefined; }
  /**
   * Whether a person must choose between what is in hand and what the region holds since then. A field whose text nobody
   * touched takes over what is new.
   */
  asks(takesOver = true): boolean {
    const plain = (text: string) => text.trim().split(/[\s,]+/).join(' '), { naming, numbers, renaming, from } = this;
    if (renaming) { const now = renaming.of; if (now !== renaming.from && renaming.text === renaming.from && takesOver) renaming.text = renaming.from = now; return now !== renaming.from && renaming.text.trim() !== now; }
    if (naming && this.redraws && from) {
      const now = this.find(this.redraws); if (!now) return false; if (now.title !== from.title && naming.text === from.title && takesOver) naming.text = from.title = now.title;
      const shape = JSON.stringify(now.shape); return (shape !== from.shape && shape !== JSON.stringify(naming.shape)) || (now.title !== from.title && now.title !== naming.text.trim());
    }
    if (numbers?.of) {
      const now = this.find(numbers.of)!.shape, shape = JSON.stringify(now); if (shape === numbers.from || plain(numbers.text) === plain(this.text(now))) return false;
      if (numbers.text === numbers.opened && takesOver) { numbers.text = numbers.opened = this.text(now); numbers.from = shape; return false; } return true;
    }
    return false;
  }
  /** The newer one stays, and what was in hand goes. */
  theirs() { if (!this.asks()) return; if (this.renaming) this.renaming = undefined; else if (this.numbers) this.numbers = undefined; else this.cancel(); }
  mine() { if (!this.asks()) return; if (this.renaming) this.renaming.from = this.renaming.of; else if (this.numbers) this.numbers.from = JSON.stringify(this.find(this.numbers.of)!.shape); else { const now = this.find(this.redraws)!; this.from = { title: now.title, shape: JSON.stringify(now.shape) }; } this.enter(); }
  /** The field of a name in the list lost the focus. */
  leaveName() { const { renaming } = this; if (!renaming) return; if (!this.asks() && !renaming.isBack) { this.enter(); return; } this.renaming = undefined; if (renaming.text.trim() && renaming.text.trim() !== renaming.of) this.unsaved = { of: renaming.of, text: renaming.text, from: renaming.from }; }
  private isCalled(was: string | undefined, now: string | undefined) { if (was && now && was !== now) for (const one of [this.numbers, this.renaming, this.unsaved]) if (one?.of === was) one.of = now; }
  private finishPolygon() { const shape: Shape = { type: 'polygon', pts: copy(this.points) }; if (this.usable(shape)) this.ask(shape); }
  private ask(shape: Shape) { this.naming = { shape, text: this.redraws ?? '' }; }
  space() {
    if (this.field || this.mode === 'select') return;
    if (this.carried) { this.ask(this.carried); return; }
    if (!this.cursor) { this.cursor = this.middle(); return; }
    const at = this.cursor, same = (p?: Pt) => !!p && p.x === at.x && p.y === at.y;
    if (this.mode === 'polygon') { if (this.points.length >= 3 && same(this.points[0])) this.finishPolygon(); else if (!same(this.points.at(-1))) { this.taken = []; this.points.push({ ...at }); } return; }
    if (!this.corner) { this.corner = { ...at }; return; }
    const shape = this.between(this.corner, at); if (this.usable(shape)) this.ask(shape);
  }
  enter() {
    if (this.asks()) return;
    if (this.renaming) { const { of, text } = this.renaming, next = text.trim(); this.renaming = undefined; if (!next || next === of) return; const title = this.free(next, of); this.commit(() => { this.find(of)!.title = title; }, of, title); this.isCalled(of, title); if (this.redraws === of) this.redraws = title; if (this.sel === of) this.sel = title; return; }
    if (this.naming) {
      const { shape, text } = this.naming, name = text.trim(); if (!name) return;
      const own = this.redraws && this.find(this.redraws) ? this.redraws : undefined, title = this.free(name, own);
      this.commit(() => { const region = own ? this.find(own)! : (this.regions.push({ title, shape }), this.regions.at(-1)!); region.title = title; region.shape = shape; }, own, title); this.isCalled(own, title);
      this.redraws = undefined; this.setMode('select'); this.select(title); return;
    }
    if (this.numbers) {
      const { text, of } = this.numbers, now = of ? this.find(of)?.shape : undefined, type = now?.type ?? (this.mode === 'polygon' ? 'polygon' : 'rect'), n = text.trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (n.some((one) => !Number.isInteger(one) || one < 0)) return;
      let shape: Shape;
      if (type === 'rect') { if (n.length !== 4 || n[0] + n[2] > this.W || n[1] + n[3] > this.H) return; shape = { type, l: n[0], t: n[1], w: n[2], h: n[3] }; }
      else { if (n.length < 6 || n.length % 2) return; const pts: Pt[] = []; for (let i = 0; i < n.length; i += 2) pts.push({ x: n[i], y: n[i + 1] }); if (pts.some((p) => p.x > this.W || p.y > this.H)) return; shape = { type: 'polygon', pts }; }
      if (!this.usable(shape)) return;
      this.numbers = undefined;
      if (of) { if (JSON.stringify(shape) !== JSON.stringify(now)) this.commit(() => { this.find(of)!.shape = shape; }, of, of); } else { this.points = []; this.corner = this.carried = undefined; this.ask(shape); }
      return;
    }
    if (this.mode === 'polygon' && !this.carried) { if (this.points.length) this.finishPolygon(); return; }
    if (this.mode === 'rect' || this.carried) this.space();
  }
  escape() { if (this.renaming) this.renaming = undefined; else if (this.numbers) this.numbers = undefined; else this.cancel(); }
  type(text: string) { const field = this.renaming ?? this.naming ?? this.numbers; if (field) field.text = text; }
  tool(key: 'v' | 'r' | 'p') { if (this.field) return; this.toolChosen = true; this.setMode(key === 'v' ? 'select' : key === 'r' ? 'rect' : 'polygon'); }
  hold(way: 1 | -1) { if (this.field || this.mode !== 'select' || !this.sel) return; const shape = this.find(this.sel)!.shape, all = (shape.type === 'rect' ? 4 : shape.pts.length) + 1, next = ((this.held === undefined ? 0 : this.held + 1) + way + all) % all; this.held = next ? next - 1 : undefined; }
  again() { if (this.field || !this.sel) return; const { shape } = this.find(this.sel)!; this.toolChosen = true; this.redraws = undefined; this.setMode(shape.type); this.carried = copy(shape); }
  openNumbers() { if (this.field || (this.mode === 'select' && !this.sel)) return; const now = this.mode === 'select' ? this.find(this.sel)!.shape : this.draft ?? (this.points.length ? { type: 'polygon' as const, pts: this.points } : undefined), text = this.text(now); this.numbers = { text, opened: text, ...(this.mode === 'select' ? { of: this.sel, from: JSON.stringify(now) } : {}) }; }
  rename() { if (this.field || !this.sel) return; if (this.unsaved?.of === this.sel) { this.renaming = { ...this.unsaved, isBack: true }; this.unsaved = undefined; } else this.renaming = { of: this.sel, text: this.sel, from: this.sel }; }
  redraw() { if (this.field || !this.sel) return; const { shape } = this.find(this.sel)!; this.toolChosen = true; this.setMode(shape.type); this.redraws = this.sel; this.from = { title: this.sel, shape: JSON.stringify(shape) }; }
  remove() { if (this.field || this.mode !== 'select' || !this.sel) return; const title = this.sel; this.commit(() => { this.regions = this.regions.filter((one) => one.title !== title); }, title, undefined); this.select(undefined); }
  undo() {
    if (this.field) return;
    if (this.carried) { this.cancel(); return; }
    if (this.mode === 'polygon' && this.points.length) { this.taken.push(this.points.pop()!); return; }
    if (this.corner) { this.corner = undefined; return; }
    if (this.redraws) { this.cancel(); return; }
    this.taken = []; const turn = this.turns.pop(); if (!turn) return; this.undone.push(turn); this.regions = copy(turn.before); this.isCalled(turn.again, turn.back); if (turn.back && this.sel === turn.again) this.sel = turn.back; this.select(turn.back);
  }
  redo() {
    if (this.field || this.carried) return;
    if (this.mode === 'polygon' && this.taken.length) { this.points.push(this.taken.pop()!); return; }
    if (this.corner || this.redraws) return;
    this.taken = []; const turn = this.undone.pop(); if (!turn) return; this.turns.push(turn); this.regions = copy(turn.after); this.isCalled(turn.back, turn.again); if (turn.again && this.sel === turn.back) this.sel = turn.again; this.select(turn.again);
  }
  /** The tab is closed, or Obsidian ends, and the image is opened again. What was begun is there; what this tab could undo is not. */
  reopen(selected?: string, change?: Change) {
    if (change) { const one = this.find(change.of)!; if (change.shape) one.shape = change.shape; if (change.title) { one.title = change.title; this.isCalled(change.of, change.title); if (this.redraws === change.of) this.redraws = change.title; } }
    const { points, corner, cursor, carried, redraws } = this; let { naming } = this; const numbers = this.numbers && this.numbers.text !== this.numbers.opened ? this.numbers : undefined, renaming = this.renaming && this.renaming.text !== this.renaming.from ? this.renaming : this.unsaved && this.find(this.unsaved.of) ? this.unsaved : undefined;
    const isBegun = points.length || corner || carried || naming || numbers || renaming, { mode } = this;
    this.turns = []; this.undone = []; this.toolChosen = false; this.sel = this.held = undefined; this.redraws = undefined; this.reset(); this.cursor = this.renaming = this.unsaved = undefined; this.mode = this.regions.length ? 'select' : 'rect'; this.sel = this.find(selected)?.title;
    if (!isBegun) return;
    // A new shape that is in the notes already, with this name: it was saved just before the end.
    if (naming && (redraws ? [this.find(redraws)!] : this.regions).some((one) => one.title === naming!.text && JSON.stringify(one.shape) === JSON.stringify(naming!.shape))) { if (!renaming) return; naming = undefined; }
    else this.mode = mode;
    const isShape = !!(points.length || corner || carried || naming || numbers);
    if (renaming && renaming.of === renaming.text && !naming && !numbers) { if (!isShape) return; }
    this.toolChosen = true; if (this.mode !== 'select' && (points.length || corner || carried || naming || numbers || renaming)) this.redraws = redraws;
    Object.assign(this, { points, corner, carried, naming, numbers, ...(renaming && isShape ? { unsaved: { ...renaming } } : { renaming: renaming && { ...renaming, isBack: true } }) }); this.cursor = (corner && !carried && !naming) || (points.length && !corner && !carried && !naming) ? cursor : undefined;
    if (numbers) this.numbers = { ...numbers }; if (numbers?.of) this.sel = numbers.of; if (renaming && !isShape) this.sel = renaming.of;
    if (naming) { this.points = []; this.corner = this.carried = undefined; }
  }
}

/**
 * A shape as a note holds it, in pixels. Throws when a place is not on a whole pixel, as the screen says that it is.
 * A place is rounded by a quarter of a pixel at most. A right or lower edge, and a point of a polygon that was moved, is the sum of two such numbers.
 */
export function fromNote(text: string, W: number, H: number): Shape {
  const [kind, ...rest] = text.split(' '), whole = (value: number, side: number, most = 0.26) => { const px = value * side; if (Math.abs(px - Math.round(px)) > most) throw new Error(`${text}: ${px} is between two pixels`); return Math.round(px); };
  if (kind === 'polygon') return { type: 'polygon', pts: rest.map((pair) => { const [x, y] = pair.split(',').map(Number); return { x: whole(x, W, 0.5), y: whole(y, H, 0.5) }; }) };
  const [x, y, w, h] = rest.map(Number), l = whole(x, W), t = whole(y, H);
  return { type: 'rect', l, t, w: whole(x + w, W, 0.5) - l, h: whole(y + h, H, 0.5) - t };
}
/** The shape as a note holds it, for the start of a test. */
export function toNote(shape: Shape, W: number, H: number): string {
  let d = 4; while (Math.max(W, H) / 10 ** d >= 0.5) d++; const f = (value: number, side: number) => String(Number((value / side).toFixed(d)));
  return shape.type === 'polygon' ? `polygon ${shape.pts.map((p) => `${f(p.x, W)},${f(p.y, H)}`).join(' ')}` : `rect ${f(shape.l, W)} ${f(shape.t, H)} ${f(shape.w, W)} ${f(shape.h, H)}`;
}
/** Numbers that come again for a seed. */
export const dice = (seed: number) => { let a = seed >>> 0; const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { next, below: (n: number) => Math.floor(next() * n), one: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] }; };

export type Act = { do: 'arrow'; key: string; shift: boolean; repeats: number } | { do: 'type'; text: string } | { do: 'space' | 'enter' | 'escape' | 'v' | 'r' | 'p' | 'c' | 'C' | 's' | 'n' | 'F2' | 'redraw' | 'delete' | 'undo' | 'redo' | 'blur' | 'refresh' | 'theirs' | 'mine' } | { do: 'reopen'; change?: Change } | { do: 'pick'; of: string };
const LETTERS = ['Oak', 'Elm', 'Ash', 'Fir', 'Yew', 'Bay', 'Box', 'Fig'];
/** The next act, more often one that goes on with what is begun. */
export function nextAct(model: Model, roll: ReturnType<typeof dice>): Act {
  const { W, H } = model, r = roll.next();
  const reopen = (): Act => {
    const of = model.renaming?.of ?? model.numbers?.of ?? model.redraws ?? model.unsaved?.of ?? model.regions[0]?.title;
    if (!of || roll.next() < 0.5) return { do: 'reopen' };
    if (roll.next() < 0.4) { for (let n = 1; ; n++) if (!model.find(`Newer ${n}`)) return { do: 'reopen', change: { of, title: `Newer ${n}` } }; }
    const l = roll.below(W), t = roll.below(H), shape: Shape = { type: 'rect', l, t, w: 1 + roll.below(W - l), h: 1 + roll.below(H - t) };
    return model['usable'](shape) ? { do: 'reopen', change: { of, shape } } : { do: 'reopen' };
  };
  if (model.isAsked && model.asks(false) && r < 0.5) return { do: roll.next() < 0.3 ? 'enter' : roll.next() < 0.5 ? 'theirs' : 'mine' };
  if (r < 0.03) return reopen(); if (r < 0.05) return { do: 'blur' }; if (r < 0.07) return { do: 'refresh' };
  if (model.field) {
    // Typed words are what a person misses most, so the editor ends often while a field is open.
    if (r < (model.renaming || model.numbers?.of || model.redraws ? 0.35 : 0.2)) return reopen();
    if (r < 0.6) {
      if (model.field !== 'numbers') return { do: 'type', text: roll.next() < 0.1 ? '' : roll.one(LETTERS) };
      const type = model.numbers!.of ? model.find(model.numbers!.of)!.shape.type : model.mode; const place = () => `${roll.below(W + 1)},${roll.below(H + 1)}`;
      return { do: 'type', text: roll.next() < 0.15 ? roll.one(['1 2', 'a b c d', `0 0 ${W + 1} 1`, '-1 0 5 5', '1.5 0 9 9', '']) : type === 'polygon' ? [place(), place(), place(), ...(roll.next() < 0.5 ? [place()] : [])].join(' ') : (() => { const l = roll.below(W), t = roll.below(H); return `${l} ${t} ${1 + roll.below(W - l)} ${1 + roll.below(H - t)}`; })() };
    }
    return { do: r < 0.92 ? 'enter' : 'escape' };
  }
  const arrow = (): Act => ({ do: 'arrow', key: roll.one(Object.keys(WAYS)), shift: roll.next() < 0.6, repeats: roll.next() < 0.4 ? roll.below(12) : 0 });
  if (model.mode === 'select' && model.regions.length && r < (model.sel ? 0.1 : 0.4)) return { do: 'pick', of: roll.one(model.regions).title };
  if (r < 0.5) return arrow();
  if (model.mode !== 'select') return { do: r < 0.76 ? 'space' : r < 0.82 ? 'enter' : roll.one(['undo', 'redo', 'n', 'escape', 'r', 'p', 'v', 's', 'F2', 'delete', 'c'] as const) };
  return { do: roll.one(['r', 'r', 'p', 'p', 'c', 'c', 'C', 's', 'n', 'n', 'F2', 'redraw', 'delete', 'undo', 'undo', 'redo', 'space', 'enter', 'escape', 'v'] as const) };
}
/** When the editor compares what is in hand with the region: when a field opens or is used, and not while a person types. */
export const LOOKS = new Set<Act['do']>(['enter', 'reopen', 'theirs', 'mine', 'F2', 'n', 'space']);
export function play(model: Model, act: Act, selected?: string): void {
  if (!['arrow', 'blur', 'refresh'].includes(act.do)) model.still();
  switch (act.do) {
    case 'pick': model.pick(act.of); break; case 'theirs': model.theirs(); break; case 'mine': model.mine(); break;
    case 'arrow': model.arrow(act.key, act.shift, act.repeats); break; case 'type': model.type(act.text); break;
    case 'space': model.space(); break; case 'enter': model.enter(); break; case 'escape': model.escape(); break; case 'v': case 'r': case 'p': model.tool(act.do); break;
    case 'c': model.hold(1); break; case 'C': model.hold(-1); break; case 's': model.again(); break; case 'n': model.openNumbers(); break; case 'F2': model.rename(); break; case 'redraw': model.redraw(); break;
    case 'delete': model.remove(); break; case 'undo': model.undo(); break; case 'redo': model.redo(); break; case 'reopen': model.reopen(selected, act.change); break; default:
  }
  model.checkHeld(); if (LOOKS.has(act.do)) model.isAsked = model.asks();
}
/** A few regions to begin with. */
export function begin(W: number, H: number, roll: ReturnType<typeof dice>): Known[] {
  const model = new Model(W, H, []), out: Known[] = [], count = roll.below(4);
  for (let i = 0; i < 40 && out.length < count; i++) { const l = roll.below(W), t = roll.below(H), shape: Shape = roll.next() < 0.6 ? { type: 'rect', l, t, w: 1 + roll.below(W - l), h: 1 + roll.below(H - t) } : { type: 'polygon', pts: [0, 1, 2].map(() => ({ x: roll.below(W + 1), y: roll.below(H + 1) })) }; if (model['usable'](shape)) out.push({ title: `Start ${out.length + 1}`, shape }); }
  return out;
}
