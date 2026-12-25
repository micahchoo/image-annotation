// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageProblem, PdfPages, type PdfJs } from '../src/pdf-pages';

const letter = { x: 0, y: 0, width: 100, height: 50, level: 2 };
let canvases: Array<{ width: number; height: number }>;
/** A PDF.js that writes down what it does. A page is 72 by 144 points: 300 by 600 pixels. */
function world({ pages = 5, open = 2, fails = {} as Record<string, string>, most = 1e9 } = {}) {
  const did: string[] = [], stamps: Record<string, string | undefined> = {}; let atOnce = 0, most_ = 0; let hold: Promise<void> | undefined;
  const pdf: PdfJs = { getDocument: (how) => {
    const { url } = how as { url: string }; did.push(`open ${url}`);
    const bad = fails[url.split('?')[0]], page = (number: number) => ({
      getViewport: ({ scale, offsetX = 0, offsetY = 0 }: { scale: number; offsetX?: number; offsetY?: number }) => ({ width: 72 * scale, height: 144 * scale, scale, offsetX, offsetY }),
      render: ({ viewport }: { viewport: { scale: number; offsetX: number; offsetY: number } }) => ({ promise: (async () => { atOnce++; most_ = Math.max(most_, atOnce); await hold; await Promise.resolve(); atOnce--; did.push(`draw ${number} ${(viewport.scale * 72 / 300).toFixed(1)} ${viewport.offsetX} ${viewport.offsetY}`); if (number === 4) throw new Error('no'); })() }),
      cleanup: () => { did.push(`clean ${number}`); },
    });
    return { promise: bad ? Promise.reject(Object.assign(new Error('x'), { name: bad })) : Promise.resolve({ numPages: pages, getPage: async (number: number) => page(number) }), destroy: async () => { did.push(`close ${url}`); } };
  } };
  const made = new PdfPages({ find: (file) => (file in stamps && stamps[file] === undefined ? undefined : { stamp: stamps[file] ?? '1', url: `${file}?${stamps[file] ?? '1'}`, bytes: 10 }), load: async () => pdf, open, most });
  return { did, stamps, fails, made, get atOnce() { return most_; }, wait: () => { let go = () => {}; hold = new Promise((done) => { go = () => { hold = undefined; done(); }; }); return () => go(); } };
}
beforeEach(() => { canvases = []; vi.stubGlobal('createEl', () => { const canvas = { width: 1, height: 1, getContext: () => ({}) }; canvases.push(canvas); return canvas; }); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('gives a page 300 dots to the inch, and draws the part that is asked for', async () => {
  const { made, did } = world(); expect(await made.size('a.pdf#page=2')).toEqual({ width: 300, height: 600 }); expect(await made.count('a.pdf')).toBe(5);
  const canvas = await made.draw('a.pdf#page=2', { x: 30, y: 60, width: 100, height: 50, level: 2 }); expect([canvas.width, canvas.height]).toEqual([200, 100]); expect(did).toEqual(['open a.pdf?1', 'draw 2 2.0 -60 -120']); made.end();
});
it('draws one thing at a time, and cleans a page up before the next', async () => {
  const it = world(); await Promise.all([1, 2, 2, 3].map((page) => it.made.draw(`a.pdf#page=${page}`, letter))); expect(it.atOnce).toBe(1);
  expect(it.did.filter((what) => !what.startsWith('draw'))).toEqual(['open a.pdf?1', 'clean 1', 'clean 2']); it.made.end();
});
it('keeps few PDFs open, closes them after a rest, and opens a file that was written again', async () => {
  vi.useFakeTimers(); const { made, did, stamps } = world(); for (const file of ['a', 'b', 'a', 'c', 'a']) await made.size(`${file}.pdf#page=1`);
  expect(did).toEqual(['open a.pdf?1', 'open b.pdf?1', 'close b.pdf?1', 'open c.pdf?1']); stamps['a.pdf'] = '2'; await made.size('a.pdf#page=1'); expect(did.at(-1)).toBe('open a.pdf?2');
  did.length = 0; await vi.advanceTimersByTimeAsync(11_000); expect(did).toEqual(['close c.pdf?1', 'close a.pdf?2']); await vi.advanceTimersByTimeAsync(60_000); expect(did).toHaveLength(2);
  await made.size('a.pdf#page=1'); expect(did.at(-1)).toBe('open a.pdf?2'); made.end();
});
it('says why there is no page: a password, damage, no such page, not here, too large', async () => {
  const { made, did, stamps, fails } = world({ fails: { 'locked.pdf': 'PasswordException', 'half.pdf': 'InvalidPDFException', 'odd.pdf': 'UnknownErrorException' } }), why = (path: string) => made.size(path).then(() => 'fine', (error: PageProblem) => [error.why, error.message]);
  expect(await why('locked.pdf#page=1')).toEqual(['locked', '“locked.pdf” has a password, so the plugin cannot open it.']); expect((await why('half.pdf#page=1'))[0]).toBe('damaged'); expect(await why('a.pdf#page=6')).toEqual(['absent', '“a.pdf” has no page 6. Its last page is 5.']);
  stamps['gone.pdf'] = undefined; expect((await why('gone.pdf#page=1'))[0]).toBe('missing'); expect((await world({ most: 5 }).made.size('a.pdf#page=1').catch((error: PageProblem) => error.why))).toBe('large');
  // What the file says of itself is not asked again. Another failure can be over.
  did.length = 0; await why('locked.pdf#page=2'); await why('half.pdf#page=1'); expect(did).toEqual([]); await why('odd.pdf#page=1'); delete fails['odd.pdf']; expect(await why('odd.pdf#page=1')).toBe('fine'); made.end();
});
it('goes on after a drawing that failed, and gives its canvas back', async () => {
  const { made } = world(); await expect(made.draw('a.pdf#page=4', letter)).rejects.toThrow(); expect(canvases[0].width).toBe(0); expect((await made.draw('a.pdf#page=1', letter)).width).toBe(200); made.end();
});
it('does not draw what nobody wants any more, and nothing after its end', async () => {
  const { made, did, wait } = world(), go = wait(); let isWanted = true; const first = made.draw('a.pdf#page=1', letter), second = made.draw('a.pdf#page=2', letter, () => isWanted), third = made.draw('a.pdf#page=3', letter), all = Promise.allSettled([first, second, third]);
  isWanted = false; await new Promise((done) => setTimeout(done)); made.end(); go(); expect((await all).map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected']); await new Promise((done) => setTimeout(done));
  expect(did.filter((what) => what.startsWith('draw'))).toHaveLength(1); expect(did.at(-1)).toBe('close a.pdf?1'); expect(canvases.every(({ width }) => width === 0)).toBe(true);
});
