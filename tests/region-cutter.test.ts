// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('obsidian', () => ({}));
import { DeviceCutter } from '../src/region-cutter';

interface Asked { id: number; what: object }
let threads: FakeThread[] = []; let pages: Array<{ decode: ReturnType<typeof vi.fn> }> = []; let size = { naturalWidth: 100, naturalHeight: 100 };
class FakeThread {
  asked: Asked[] = []; isEnded = false; onmessage?: (event: { data: object }) => void; onerror?: (event: object) => void;
  constructor() { threads.push(this); }
  postMessage(asked: Asked) { this.asked.push(asked); }
  terminate() { this.isEnded = true; }
  answer(answer: object) { this.onmessage?.({ data: { id: this.asked.at(-1)!.id, ...answer } }); }
}
beforeEach(() => {
  threads = []; pages = []; size = { naturalWidth: 100, naturalHeight: 100 };
  vi.stubGlobal('Worker', FakeThread); vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x'); vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
  vi.stubGlobal('createEl', () => { const page = { ...size, decode: vi.fn(async () => {}), onload: undefined as (() => void) | undefined, onerror: undefined, set src(_: string) { queueMicrotask(() => page.onload?.()); } }; pages.push(page); return page; });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('does not open the image on the page when the wall is closed while its thread opens it', async () => {
  const cutter = new DeviceCutter(), open = cutter.open(new Blob(), 'large.jpg'); cutter.end();
  await expect(open).rejects.toThrow(); expect(pages).toHaveLength(0); expect(threads[0].isEnded).toBe(true);
});
it('starts no thread after its end, when a file was still read then', async () => { const cutter = new DeviceCutter(); cutter.end(); await expect(cutter.open(new Blob(), 'a.jpg')).rejects.toThrow(); expect(threads).toHaveLength(0); });
it('opens it on the page when the thread cannot', async () => {
  const open = new DeviceCutter().open(new Blob(), 'a.jpg'); threads[0].answer({ problem: 'no' });
  expect(await open).toBe(10000); expect(pages).toHaveLength(1);
});
it('knows the size before it opens a large image on the page, and leaves it', async () => {
  size = { naturalWidth: 20000, naturalHeight: 14000 };
  const open = new DeviceCutter().open(new Blob(), 'a.jpg'); threads[0].answer({ problem: 'no' });
  await expect(open).rejects.toThrow(); expect(pages[0].decode).not.toHaveBeenCalled();
});
it('gives an SVG without a size of its own the size that the browser says, and leaves one that has it', async () => {
  size = { naturalWidth: 200, naturalHeight: 150 }; const opened = async (head: string) => { vi.mocked(URL.createObjectURL).mockClear(); expect(await new DeviceCutter().open(new Blob([`<svg xmlns="http://www.w3.org/2000/svg" ${head} viewBox="0 0 400 300"><rect width="9" height="9"/></svg>`]), 'a.svg')).toBe(30000); return Promise.all(vi.mocked(URL.createObjectURL).mock.calls.map(([blob]) => (blob as Blob).text())); };
  for (const head of ['', 'width="100%" height="100%"', 'width="400"', 'width="auto"']) { const texts = await opened(head); expect(texts, head).toHaveLength(2); expect(texts[1].slice(0, texts[1].indexOf('>'))).toMatch(/width="200"/); expect(texts[1]).toMatch(/height="150"/); }
  expect(await opened('width="400" height="300px"')).toHaveLength(1);
});
