import { describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import { RegionStore } from '../src/store';
import { eyes, fakeApp } from './fake-app';

async function loaded(notes: Record<string, string>) {
  const fake = fakeApp(notes);
  const store = new RegionStore(fake.app as never, () => 'Regions');
  await store.load();
  return { ...fake, store };
}

describe('reading regions from notes', () => {
  it('gives the regions in the order in which they were made, also after a start, a rename and a note that came back', async () => {
    const notes = { 'Regions/Zebra stripes.md': eyes.replace('r-1', 'r-mb1a-1'), 'Regions/Ant.md': eyes.replace('r-1', 'r-mb1c-3'), 'Regions/Middle one.md': eyes.replace('r-1', 'r-mb1b-2') };
    const fake = fakeApp(notes), store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
    const names = () => store.allRegions().map(({ title }) => title);
    expect(names()).toEqual(['Zebra stripes', 'Middle one', 'Ant']);
    await store.rename('r-mb1b-2', 'B'); expect(names()).toEqual(['Zebra stripes', 'B', 'Ant']);
    const kept = await store.remove('r-mb1a-1'); expect(names()).toEqual(['B', 'Ant']);
    await store.restore(kept); expect(names()).toEqual(['Zebra stripes', 'B', 'Ant']);
    const next = new RegionStore(fake.app as never, () => 'Regions'); await next.load(); expect(next.allRegions().map(({ title }) => title)).toEqual(names());
  });
  it('finds region notes in any folder, and nothing else', async () => {
    const { store } = await loaded({ 'Regions/Eyes.md': eyes, 'Elsewhere/Lips.md': eyes.replace('r-1', 'r-2'), 'Essay.md': 'Just writing.' });
    expect(store.allRegions().map((r) => [r.id, r.title, r.source.path])).toEqual([['r-1', 'Eyes', 'Media/pic.jpg'], ['r-2', 'Lips', 'Media/pic.jpg']]);
    expect(store.regionsForImage('Media/pic.jpg')).toHaveLength(2);
    expect(store.imagePaths().paths).toEqual(['Media/pic.jpg']);
  });

  it('keeps a note it cannot read as broken, with the reason', async () => {
    const { store } = await loaded({ 'Regions/Eyes.md': eyes.replace('rect 0.1 0.2 0.3 0.4', 'circle') });
    expect(store.allRegions()).toEqual([]);
    expect(store.brokenRegions()).toEqual([{ id: 'r-1', notePath: 'Regions/Eyes.md', fault: 'shape', problem: expect.stringMatching(/shape/), found: 'circle', imagePath: 'Media/pic.jpg' }]);
  });

  it('gives a copied note its own id, the same one on every device', async () => {
    const first = await loaded({ 'Regions/Eyes.md': eyes, 'Regions/Eyes 1.md': eyes });
    const second = await loaded({ 'Regions/Eyes.md': eyes, 'Regions/Eyes 1.md': eyes });
    const ids = first.store.allRegions().map((r) => r.id);
    expect(new Set(ids).size).toBe(2);
    expect(first.store.getRegion('r-1')?.notePath).toBe('Regions/Eyes.md');
    expect(first.files.get('Regions/Eyes 1.md')).toContain(`region_id: "${ids[1]}"`);
    expect(second.store.allRegions().map((r) => r.id)).toEqual(ids);
  });

  it('changes only the id of a copied note: comments, quotes and order stay', async () => {
    const mine = eyes.replace('region_id:', "tags: ['a']  # mine\nregion_id:"), { files, store } = await loaded({ 'Regions/Eyes.md': mine, 'Regions/Eyes 1.md': mine });
    expect(files.get('Regions/Eyes 1.md')).toBe(mine.replace('r-1', store.allRegions()[1].id));
  });

  it.each([
    ['shape: polygon', ''], ['shape: Rect', ''], ['title: a', '```js\n```\n'], ['title: a', '```\n```\n'], ['title: a', '~~~dataview\n~~~\n'], ['title: a: b', ''], ['image: https://a.b/c.png', ''], ['title: "<% tp.x %>"', ''],
  ])('neither lists nor changes notes of another person that share a region_id: %s %s', async (line, block) => {
    const note = `---\nregion_id: eu # Europe\n${line}\npopulation: 007\n---\n${block}A country.\n`, notes = { 'France.md': note, 'Spain.md': note };
    const { files, store } = await loaded({ ...notes });
    expect(store.brokenRegions()).toEqual([]); expect(store.allRegions()).toEqual([]); expect(Object.fromEntries(files)).toEqual(notes);
  });

  it('does not list a template, or a note that explains the block', async () => {
    const { store } = await loaded({ 'Template.md': eyes.replace('r-1', '{{id}}').replace('pic.jpg', '{{image}}'), 'T2.md': eyes.replace('"r-1"', '{{id}}'), 'How.md': '```image-region\n```\nA region note starts so.' });
    expect(store.brokenRegions()).toEqual([]);
  });

  const bare = eyes.replace(/shape.*/, 'shape: "0.1 0.1 0.2 0.2"'), block = '```image-region\n```';
  it.each([
    ['its block is gone', bare.replace(block, '')], ['its block has text', bare.replace(block, '```image-region\ntext\n```')], ['its block has an empty line', bare.replace(block, '```image-region\n\n```')], ['its block is in a quote', bare.replace(block, '> ```image-region\n> ```')],
    ['its shape is a map', eyes.replace(/shape.*/, 'shape: {a: 1}').replace(block, '')],
    ['its shape is empty', eyes.replace(/shape.*/, 'shape: ""').replace(block, '')], ['its shape is gone', eyes.replace(/shape.*\n/, '').replace(block, '')], ['its shape has other quotation marks', eyes.replace(/shape.*/, 'shape: “rect 0.1 0.1 0.2 0.2”').replace(block, '')],
    ['only the region_id and the block are left', `---\nregion_id: "r-1"\n---\n\nWords.\n\n${block.replace('\n', '\nx\n')}\n`], ['only the shape and the block are left', `---\nshape: "rect 0.1 0.1 0.2 0.2"\n---\n${block}\n`], ['only the image and the block are left', `---\nimage: "[[pic.jpg]]"\n---\n${block}\n`],
  ])('lists a region note though %s, and does not write to it, also when two have its id', async (_what, text) => {
    const notes = { 'Regions/Eyes.md': text, 'Regions/Eyes 1.md': text }, { store, files, file } = await loaded({ ...notes });
    expect(store.brokenRegions().map(({ notePath }) => notePath)).toEqual(Object.keys(notes)); expect(Object.fromEntries(files)).toEqual(notes);
    for (const path of Object.keys(notes)) { expect(await store.noteChanged(file(path) as never)).toBe(false); expect(store.regionAt(path)).toMatchObject({ notePath: path }); }
  });

  it('gives a copy its own id only when it is whole, also when its image is away', async () => {
    const away = eyes.replace('pic.jpg', 'gone.jpg'), { store, files } = await loaded({ 'E.md': away, 'E 1.md': away, 'E 2.md': eyes.replace(/shape.*\n/, '') });
    expect(files.get('E 1.md')).toMatch(/r-1-/); expect(files.get('E 2.md')).toContain('"r-1"'); expect(store.brokenRegions()).toHaveLength(3);
  });

  it('lists what is left of a note that was a region, until nothing of a region is left', async () => {
    const path = 'Regions/Eyes.md', index = (await loaded({ [path]: eyes })).store.indexText();
    const later = async (text: string) => { const fake = fakeApp({ [path]: text }), store = new RegionStore(fake.app as never, () => 'Regions'); await store.load(index); return store.brokenRegions(); };
    expect(await later('---\nregion_id: "r-1"\n---\nWords.')).toHaveLength(1); expect(await later('---\ntitle: mine\n---\nWords.')).toEqual([]); expect(await later('Words.')).toEqual([]);
    for (const gone of ['', `---\n---\n${block}\nWords.`, `${block}\nWords.`, `Words.\n${block}`]) expect(await later(gone)).toMatchObject([{ fault: 'properties', problem: expect.stringContaining('File recovery') }]);
  });

  it('keeps the id for a note that cannot be read now, when a copy of it comes', async () => {
    const { app, files, file } = fakeApp({ 'Regions/Eyes.md': eyes }), store = new RegionStore(app as never, () => 'Regions'); await store.load();
    files.set('Regions/Eyes.md', eyes.replace('shape:', 'shape: 1\nshape:')); await store.noteChanged(file('Regions/Eyes.md') as never);
    files.set('E 2.md', eyes); await store.noteChanged(file('E 2.md') as never); expect(files.get('E 2.md')).toMatch(/region_id: "r-1-\w+"/);
    files.set('Regions/Eyes.md', eyes); await store.noteChanged(file('Regions/Eyes.md') as never); expect(files.get('Regions/Eyes.md')).toBe(eyes); expect(store.getRegion('r-1')?.notePath).toBe('Regions/Eyes.md');
    // The same after a restart, when the copy came while Obsidian was closed.
    const later = fakeApp({ 'Regions/Eyes.md': eyes.replace('shape:', 'shape: 1\nshape:'), 'E 2.md': eyes }), next = new RegionStore(later.app as never, () => 'Regions'); await next.load(); expect(later.files.get('E 2.md')).toMatch(/r-1-/);
  });

  it('follows an owner’s hand edit and a deleted note', async () => {
    const { store, files, file } = await loaded({ 'Regions/Eyes.md': eyes });
    files.set('Regions/Eyes.md', eyes.replace('rect 0.1 0.2 0.3 0.4', 'rect 0.5 0.5 0.1 0.1'));
    expect(await store.noteChanged(file('Regions/Eyes.md') as never)).toBe(true);
    expect(store.getRegion('r-1')?.geometry).toEqual({ type: 'rect', x: 0.5, y: 0.5, width: 0.1, height: 0.1 });
    expect(await store.noteChanged(file('Regions/Eyes.md') as never)).toBe(false);
    expect(store.noteRemoved('Regions/Eyes.md')).toBe(true);
    expect(store.allRegions()).toEqual([]);
  });

  it('takes a renamed note’s new name as the title', async () => {
    const { store, files, file } = await loaded({ 'Regions/Eyes.md': eyes });
    files.set('Regions/Left eye.md', files.get('Regions/Eyes.md')!); files.delete('Regions/Eyes.md');
    await store.noteRenamed(file('Regions/Left eye.md') as never, 'Regions/Eyes.md');
    expect(store.getRegion('r-1')?.title).toBe('Left eye');
  });
});

describe('an image that moves or is away', () => {
  it('keeps a region that was changed while its image was away', async () => {
    const { store, files, file, removeImage } = await loaded({ 'Regions/Eyes.md': eyes });
    removeImage('Media/pic.jpg'); await store.setShape('r-1', 'rect 0.5 0.5 0.1 0.1');
    files.set('Regions/Eyes.md', `${files.get('Regions/Eyes.md')}More.`);
    await store.noteChanged(file('Regions/Eyes.md') as never);
    expect(store.regionsForImage('Media/pic.jpg')).toHaveLength(1);
  });

  it('finds a broken region again when its image comes back, though its note did not change', async () => {
    const fake = fakeApp({ 'Regions/Eyes.md': eyes }, ['Media/other.jpg']);
    const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load(); expect(store.allRegions()).toEqual([]);
    fake.moveImage('Media/other.jpg', 'Media/pic.jpg');
    expect(await store.linksResolved(fake.file('Regions/Eyes.md') as never)).toBe(true); expect(store.allRegions()).toHaveLength(1);
  });

  it('follows a renamed image and a renamed source note at once', async () => {
    const { store } = await loaded({ 'Regions/Eyes.md': eyes });
    expect(store.fileRenamed('Media/pic.jpg', 'Media/new.jpg')).toBe(true); expect(store.fileRenamed('Media/x.jpg', 'Media/y.jpg')).toBe(false);
    expect(store.regionsForImage('Media/new.jpg')).toHaveLength(1);
  });
});

describe('changing regions through their notes', () => {
  const source = { path: 'Media/pic.jpg', articlePath: 'Essay.md' };
  const rect = { type: 'rect' as const, x: 0.1, y: 0.2, width: 0.3, height: 0.4 };

  it('creates a note named for the region in the region folder, and shows it at once', async () => {
    const { store, files } = await loaded({ 'Regions/Eyes.md': eyes, 'Essay.md': '' });
    const created = await store.create(source, rect, 'Eyes');
    expect(created.notePath).toBe('Regions/Eyes 1.md');
    expect(files.get('Regions/Eyes 1.md')).toContain('source: "[[Essay]]"');
    expect(store.getRegion(created.id)?.title).toBe('Eyes 1');
  });

  it('writes a new shape into the properties and leaves the text alone', async () => {
    const { store, files } = await loaded({ 'Regions/Eyes.md': eyes });
    await store.setShape('r-1', { type: 'rect', x: 0.5, y: 0.5, width: 0.1, height: 0.1 });
    expect(files.get('Regions/Eyes.md')).toBe(eyes.replace('rect 0.1 0.2 0.3 0.4', 'rect 0.5 0.5 0.1 0.1'));
  });

  it('renames through Obsidian, so links follow, and numbers a clash', async () => {
    const { store, app } = await loaded({ 'Regions/Eyes.md': eyes, 'Regions/Lips.md': eyes.replace('r-1', 'r-2') });
    const renamed = await store.rename('r-1', 'Lips');
    expect(app.fileManager.renameFile).toHaveBeenCalledWith(expect.anything(), 'Regions/Lips 1.md');
    expect(renamed.title).toBe('Lips 1');
  });

  it('does not take the name of a picture, which a link would lead to instead', async () => {
    const { store } = await loaded({ 'Regions/Eyes.md': eyes });
    expect((await store.rename('r-1', 'Pic.jpg')).title).toBe('Pic.jpg 1');
  });

  it('deletes through Obsidian’s trash setting', async () => {
    const { store, trashed } = await loaded({ 'Regions/Eyes.md': eyes });
    await store.remove('r-1');
    expect(trashed).toEqual(['Regions/Eyes.md']);
    expect(store.getRegion('r-1')).toBeUndefined();
  });

  it('duplicates the image and shape into a new note with no text', async () => {
    const { store, files } = await loaded({ 'Regions/Eyes.md': eyes });
    const copy = await store.duplicate('r-1');
    expect(copy.title).toBe('Eyes 1');
    expect(copy.id).not.toBe('r-1');
    expect(copy.geometry).toEqual(store.getRegion('r-1')!.geometry);
    expect(files.get('Regions/Eyes 1.md')).not.toContain('What the eyes show.');
  });
});

describe('finding the source note when the editor was not opened from it', () => {
  it('knows it from another region of the same image', async () => {
    const withSource = eyes.replace('shape:', 'source: "[[Essay]]"\nshape:');
    const { store } = await loaded({ 'Regions/Eyes.md': withSource, 'Essay.md': '![[pic.jpg]]', 'Other.md': '![[pic.jpg]]' });
    expect(store.sourceNoteOf('Media/pic.jpg')).toEqual({ known: 'Essay.md' });
  });

  it('knows it when one note embeds the image in its text, not counting a note that links it in a property', async () => {
    const fake = fakeApp({ 'Essay.md': 'Look: ![[pic.jpg]]', 'Regions/Eyes.md': eyes, 'Graph note.md': '---\nimage: "[[pic.jpg]]"\n---\n' });
    fake.app.metadataCache.resolvedLinks = { 'Essay.md': { 'Media/pic.jpg': 1 }, 'Regions/Eyes.md': { 'Media/pic.jpg': 1 }, 'Graph note.md': { 'Media/pic.jpg': 1 } };
    const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
    expect(store.sourceNoteOf('Media/pic.jpg')).toEqual({ known: 'Essay.md' });
  });

  it('knows it from a snapshot’s name, which starts with its source note', async () => {
    const fake = fakeApp({ 'Clippings/Essay.md': 'The web image is embedded by its address.' }, ['Image Annotation/Media/Essay - image - b2df.jpg']);
    const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
    expect(store.sourceNoteOf('Image Annotation/Media/Essay - image - b2df.jpg')).toEqual({ known: 'Clippings/Essay.md' });
  });

  it('lists the notes when several embed the image, for the owner to choose', async () => {
    const fake = fakeApp({ 'Essay.md': '![[pic.jpg]]', 'Other.md': '![[pic.jpg]]' });
    fake.app.metadataCache.resolvedLinks = { 'Essay.md': { 'Media/pic.jpg': 1 }, 'Other.md': { 'Media/pic.jpg': 1 } };
    const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
    expect(store.sourceNoteOf('Media/pic.jpg')).toEqual({ choose: ['Essay.md', 'Other.md'] });
  });

  it('has nothing when no note embeds the image', async () => {
    const { store } = await loaded({ 'Essay.md': 'No pictures.' });
    expect(store.sourceNoteOf('Media/pic.jpg')).toEqual({});
  });
});

describe('the index Image Graph reads', () => {
  it('is version 1 with every readable region and no connections', async () => {
    const { store } = await loaded({ 'Regions/Eyes.md': eyes });
    expect(JSON.parse(store.indexText())).toEqual({ version: 1, regions: [{ id: 'r-1', title: 'Eyes', notePath: 'Regions/Eyes.md', source: { path: 'Media/pic.jpg' }, geometry: { type: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 } }], connections: [], lastKnown: { images: {}, links: { 'Regions/Eyes.md': 'pic.jpg' }, regions: [] } });
  });

  it('holds no property of the owner, also when an index from a test build did', async () => {
    const text = eyes.replace('shape:', 'diagnosis: secret\nshape:'), path = 'Regions/Eyes.md';
    for (const note of [text, text.replace('rect 0.1', 'rect x')]) {
      const fake = fakeApp({ [path]: note }), store = new RegionStore(fake.app as never, () => 'Regions');
      await store.load(JSON.stringify({ version: 1, regions: [], lastKnown: { images: {}, regions: [{ notePath: path, id: 'r-1', image: 'Media/pic.jpg', shape: 'rect 0.1 0.2 0.3 0.4', properties: { diagnosis: 'secret' } }] } }));
      expect(store.indexText()).not.toMatch(/secret|properties/); expect(store.lastKnown(path)).toMatchObject({ id: 'r-1', image: 'Media/pic.jpg', geometry: { x: 0.1 } });
    }
  });
});
