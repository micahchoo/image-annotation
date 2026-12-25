import { describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import type { App, TFile } from 'obsidian';
import { chosenIn, comparedOf, nameFor, noteOf, refsOf, shownIn } from '../src/compare-list';
import { freeNoteName } from '../src/note-names';
import { RegionStore } from '../src/store';
import { fakeApp } from './fake-app';

const region = (id: string, image = 'pic.jpg') => `---\nimage: "[[${image}]]"\nshape: "rect 0.1 0.2 0.3 0.4"\nregion_id: "${id}"\n---\n\`\`\`image-region\n\`\`\`\n`;
const world = async () => {
  const fake = fakeApp({ 'Regions/A.md': region('r-a'), 'Regions/B.md': region('r-b'), 'Regions/Gone.md': region('r-g', 'gone.jpg'), 'Study.md': 'Text ![[B]] and ![[pic.jpg]]\n\n![[A]] ![[B]] ![[Other]] ![[Gone]] [[A]]\n', 'Other.md': 'x' });
  const app = fake.app as unknown as App, store = new RegionStore(app, () => 'Regions'); await store.load(); return { ...fake, app, store, note: fake.file('Study.md') as unknown as TFile };
};

describe('the regions of a note', () => {
  it('are those that it shows, in its order, each once', async () => { const { app, store, note } = await world(); expect(shownIn(app, store, note).map(({ note: path }) => path)).toEqual(['Regions/B.md', 'Regions/A.md', 'Regions/Gone.md']); });
  it('follow the note, without those that were taken away', async () => { const { app, store, files } = await world(); files.set('Study.md', '![[A]]\n![[B]]\n'); expect(refsOf(app, store, { regions: [], note: 'Study.md', without: ['r-b'] }).map(({ id }) => id)).toEqual(['r-a']); });
  it('stay when the note is deleted', async () => { const { app, store, files } = await world(); files.delete('Study.md'); expect(refsOf(app, store, { regions: [{ id: 'r-a', note: 'Regions/A.md' }], note: 'Study.md' })).toHaveLength(1); });
});
describe('a region of a comparison', () => {
  it('is found by its id when its note was renamed', async () => { const { app, store } = await world(); expect(comparedOf(app, store, { id: 'r-a', note: 'Old name.md' })).toMatchObject({ key: 'r-a', title: 'A', image: 'Media/pic.jpg' }); });
  it('says why it cannot be shown', async () => { const { app, store } = await world(); expect(comparedOf(app, store, { id: 'r-g', note: 'Regions/Gone.md' }).problem).toContain('gone.jpg'); expect(comparedOf(app, store, { id: 'r-x', note: 'R/X.md' })).toMatchObject({ title: 'X', isGone: true }); });
});
it('is kept as a note with embeds, named after the first regions', () => { expect(noteOf(['![[A]]', '![[B]]'])).toBe('![[A]]\n\n![[B]]\n\n'); expect([nameFor(['A', 'B']), nameFor(['A', 'B', 'C', 'D'])]).toEqual(['A and B', 'A, B and 2 more']); });
it('leaves out what it does not know of a remembered state', () => { expect(chosenIn({ regions: [{ id: 'r', note: 'a.md' }, null, { id: 5 }], note: 7, without: ['x', 3] })).toEqual({ regions: [{ id: 'r', note: 'a.md' }], without: ['x'] }); expect(chosenIn(null)).toEqual({ regions: [] }); });
describe('the name of the note that keeps a comparison', () => {
  // Obsidian finds a note by its name alone, in any folder: a second note with the name of a region took over the links to it.
  it('is no name that a note in any folder has', async () => { const { app, files } = await world(); files.set('Deep/a AND b.md', 'x'); expect(freeNoteName(app, 'A and B')).toBe('A and B 1'); expect(freeNoteName(app, 'New')).toBe('New'); });
  it('is not the name of the region when there is only one', () => { expect(nameFor(['Ring'])).toBe('Comparison of Ring'); });
  it('fits in a file name in each script', () => { const long = 'अशोक के शिलालेख का बायाँ किनारा '.repeat(6), name = nameFor([long, long, long]); expect(new TextEncoder().encode(`${name} 999.md`).length).toBeLessThan(255); expect(name).toContain('… and 1 more'); });
});
