// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse, ItemView: class {}, Modal: class {}, TFile: class {}, requestUrl: vi.fn(), normalizePath: (path: string) => path }));
import { articleImages } from '../src/media';
import { pageInFront } from '../src/pdf-view';
import { DeviceCutter } from '../src/region-cutter';
import { linkTo, linksImage } from '../src/region-note';
import { RegionHistory } from '../src/history';
import { RepairPlan } from '../src/repairs';
import { RegionStore } from '../src/store';
import { eyes, fakeApp } from './fake-app';

const PDF = 'Papers/paper.pdf', PAGE = `${PDF}#page=3`, NOTE = 'Regions/Stamp.md';
const on = (link: string, id = 'r-1') => eyes.replace('pic.jpg', link).replace('r-1', id);
async function vault(notes: Record<string, string>, files = [PDF, 'Media/pic.jpg'], sizes: Record<string, number> = { [PDF]: 100 }) {
  const fake = fakeApp(notes, files, sizes), store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
  return { ...fake, store, history: new RegionHistory(store, () => 0), plan: () => new RepairPlan(fake.app as never, store) };
}
const repair = async ({ plan, history, store, file }: Awaited<ReturnType<typeof vault>>, at = 0) => {
  const [card] = plan().cards, proposal = (await plan().proposals(card))[at], { edit } = proposal; if (typeof edit === 'string') throw new Error(edit);
  return { proposal, ...await history.repair(() => 'repair', card.regions.map((region) => () => store.changeLines(file(region.notePath) as never, region.id, edit(region)))) };
};

describe('a region on a page of a PDF', () => {
  it('is on that page only, whatever else the link says', async () => {
    const { store } = await vault({ [NOTE]: on('paper.pdf#page=3'), 'Regions/Other.md': on('Papers/paper.pdf#page=4&height=300|the seal', 'r-2') });
    expect(store.allRegions().map(({ source }) => source.path)).toEqual([PAGE, `${PDF}#page=4`]); expect(store.regionsForImage(PAGE).map(({ id }) => id)).toEqual(['r-1']);
    expect(store.picturesIn(PDF)).toEqual([PAGE, `${PDF}#page=4`]); expect(store.usesImage(PDF)).toBe(true); expect(store.sizeOf(PAGE)).toBe(100);
  });
  it('writes a link that opens the PDF at the page', async () => {
    const { store, files } = await vault({}); const region = await store.create({ path: PAGE }, { type: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, 'Seal');
    expect(files.get(region.notePath)).toContain(`[[${PAGE}]]`); expect(region.source.path).toBe(PAGE);
  });
  it('goes with the PDF when that is renamed, and is there again when a PDF that was gone comes back', async () => {
    const { store, files, file, moveImage, removeImage, images } = await vault({ [NOTE]: on(PAGE) });
    moveImage(PDF, 'Archive/letters.pdf'); expect(store.fileRenamed(PDF, 'Archive/letters.pdf')).toBe(true); expect(store.getRegion('r-1')?.source.path).toBe('Archive/letters.pdf#page=3');
    files.set(NOTE, on('Archive/letters.pdf#page=3')); await store.noteChanged(file(NOTE) as never); expect(store.brokenRegions()).toEqual([]);
    const gone = file('Archive/letters.pdf'); removeImage('Archive/letters.pdf'); store.imageRemoved(gone as never); expect(store.brokenRegions()).toMatchObject([{ fault: 'image', imagePath: 'Archive/letters.pdf#page=3', problem: 'The image “Archive/letters.pdf, page 3” is not in this vault.' }]);
    images.push('Archive/letters.pdf'); expect(store.brokenRegions()).toEqual([]);
  });
  it('is broken when the link names no page, and the first page is offered but is not certain', async () => {
    const world = await vault({ [NOTE]: on('paper.pdf') }); expect(world.store.brokenRegions()).toMatchObject([{ fault: 'link' }]); expect(world.plan().sure()).toEqual([]);
    const { proposal, refused } = await repair(world); expect(refused).toEqual([]); expect(proposal).toMatchObject({ image: `${PDF}#page=1`, isSure: false }); expect(world.files.get(NOTE)).toContain(`[[${PDF}#page=1]]`);
  });
  it('is led to the same page of a PDF with a new name, and never to an image', async () => {
    const world = await vault({ [NOTE]: on('lost.pdf#page=3|the seal') }, ['Papers/new.pdf', 'Media/lost.jpg', 'Archive/lost.pdf'], {});
    // Obsidian finds the name in another folder by itself, so the link must name a folder to be broken.
    world.files.set(NOTE, on('Old/lost.pdf#page=3|the seal')); await world.store.noteChanged(world.file(NOTE) as never);
    const [card] = world.plan().cards; expect(card.title).toBe('“lost.pdf, page 3” is missing'); expect((await world.plan().proposals(card)).map(({ image }) => image)).toEqual(['Archive/lost.pdf#page=3']);
    expect((await repair(world)).refused).toEqual([]); expect(world.files.get(NOTE)).toContain('[[Archive/lost.pdf#page=3|the seal]]');
  });
  it('has one card for a PDF that is gone, and each region stays on its page', async () => {
    const world = await vault({ [NOTE]: on('Old/lost.pdf#page=3'), 'Regions/Two.md': on('Old/lost.pdf#page=7', 'r-2'), 'Regions/Three.md': on('Old/lost.pdf#page=7', 'r-3') }, ['Archive/lost.pdf'], {}), { cards } = world.plan();
    expect(cards).toHaveLength(1); expect(cards[0]).toMatchObject({ title: '“lost.pdf” is missing', reason: expect.stringMatching(/^3 regions are on 2 pages of this PDF\./) });
    const { proposal } = await repair(world); expect(proposal.action).toBe('Use this PDF'); expect(proposal.image).toBe('Archive/lost.pdf#page=3'); expect(proposal.outlines).toHaveLength(1);
    expect([NOTE, 'Regions/Two.md', 'Regions/Three.md'].map((path) => /page=\d/.exec(world.files.get(path)!)![0])).toEqual(['page=3', 'page=7', 'page=7']);
  });
  it('finds the note that shows this page, not one that shows another', async () => {
    const { store, app } = await vault({ 'A.md': `![[${PDF}#page=2]]`, 'B.md': `![[${PAGE}]]` });
    for (const name of ['A.md', 'B.md']) app.metadataCache.resolvedLinks[name] = { [PDF]: 1 };
    expect(store.sourceNoteOf(PAGE)).toEqual({ known: 'B.md' });
  });
});

it('keeps, changes or drops the page of a link with its file', () => {
  expect(linkTo('[[a.pdf#page=3|seal]]', 'b/a.pdf')).toBe('[[b/a.pdf#page=3|seal]]'); expect(linkTo('[[a.pdf#page=3|seal]]', 'b.pdf#page=4')).toBe('[[b.pdf#page=4|seal]]'); expect(linkTo('[[a.pdf#page=3]]', 'b.png')).toBe('[[b.png]]');
  expect(linksImage('[[a.pdf#page=3]]')).toBe(true); expect(linksImage('[[a.pdf]]')).toBe(false);
});
it('lists the PDFs that a note shows or links to, each page once', () => {
  expect(articleImages('![[a.pdf#page=2]]\n[[a.pdf#page=2|there]] [[b.pdf]] [[Note]] [x](c%20d.pdf#page=9) https://x.org/e.pdf\n![[p.png]]', 'N.md').map(({ value }) => value)).toEqual(expect.arrayContaining(['a.pdf#page=2', 'b.pdf', 'p.png']));
  expect(articleImages('![[a.pdf#page=2]] [[a.pdf#page=2]]', 'N.md')).toHaveLength(1);
});
it('knows the page that a person sees most of, and nothing when the view is made in another way', () => {
  const view = document.createElement('div'), box = (el: Element, top: number, bottom: number) => { el.getBoundingClientRect = () => ({ left: 0, right: 100, top, bottom }) as DOMRect; };
  expect(pageInFront(view)).toBeUndefined(); const inner = view.appendChild(document.createElement('div')); inner.className = 'pdf-viewer-container'; box(inner, 0, 100);
  for (const [page, top] of [[4, -120], [5, -10], [6, 110]]) { const el = inner.appendChild(document.createElement('div')); el.className = 'page'; el.dataset.pageNumber = String(page); box(el, top, top + 115); }
  expect(pageInFront(view)).toBe(5);
});

describe('cutting a page', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('draws only the box of the region, and no larger than three times its pixels', async () => {
    const asked: object[] = []; const canvas = () => ({ width: 0, height: 0, toBlob: (done: (blob: Blob) => void) => done(new Blob(['x'])) });
    const cutter = new DeviceCutter(); expect(await cutter.open({ size: { width: 1000, height: 2000 }, draw: async (cut) => { asked.push(cut); return canvas() as never; } }, 'p')).toBe(0);
    await cutter.cut({ type: 'rect', x: 0.1, y: 0.1, width: 0.05, height: 0.05 }); await cutter.cut({ type: 'rect', x: 0, y: 0, width: 1, height: 1 });
    expect(asked).toHaveLength(2); expect((asked[0] as { level: number }).level).toBeLessThanOrEqual(3); expect((asked[0] as { level: number }).level).toBeGreaterThan(1.5); expect((asked[1] as { level: number; width: number })).toMatchObject({ width: 1000, level: 0.18 });
  });
});
