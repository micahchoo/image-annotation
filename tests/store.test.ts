import { describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', () => ({}));
import { RegionStore } from '../src/store';

/** A vault that keeps notes as text and reads properties the way Obsidian's cache does, for the flat YAML a region note uses. */
function fakeApp(notes: Record<string, string>, images = ['Media/pic.jpg', 'Media/other.jpg']) {
  const files = new Map(Object.entries(notes));
  const file = (path: string) => ({ path, name: path.split('/').pop()!, basename: path.split('/').pop()!.replace(/\.md$/, ''), extension: path.split('.').pop()!, parent: { path: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/' }, stat: {} });
  const properties = (text: string) => {
    const match = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!match) return undefined;
    return Object.fromEntries(match[1].split('\n').map((line) => { const at = line.indexOf(': '); const raw = line.slice(at + 2); return [line.slice(0, at), raw.startsWith('"') ? JSON.parse(raw) : raw]; }));
  };
  const trashed: string[] = [];
  const app = {
    vault: {
      getMarkdownFiles: () => [...files.keys()].map(file),
      getAbstractFileByPath: (path: string) => (files.has(path) || images.includes(path) ? file(path) : path === 'Regions' ? { path, children: [] } : null),
      create: vi.fn(async (path: string, text: string) => { files.set(path, text); return file(path); }),
      createFolder: vi.fn(async () => undefined),
      read: async (f: { path: string }) => files.get(f.path)!,
    },
    metadataCache: {
      resolvedLinks: {} as Record<string, Record<string, number>>,
      getFileCache: (f: { path: string }) => {
        const text = files.get(f.path) ?? '', body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
        return { frontmatter: properties(text), embeds: [...body.matchAll(/!\[\[([^\]|]+)/g)].map((m) => ({ link: m[1] })) };
      },
      fileToLinktext: (f: { path: string }, _from: string, omitMd: boolean) => (omitMd ? f.path.replace(/\.md$/, '') : f.path),
      getFirstLinkpathDest: (link: string) => { const path = [...images, ...files.keys()].find((p) => p === link || p === `${link}.md` || p.endsWith(`/${link}`) || p.endsWith(`/${link}.md`)); return path ? file(path) : null; },
    },
    fileManager: {
      processFrontMatter: vi.fn(async (f: { path: string }, edit: (p: Record<string, unknown>) => void) => {
        const text = files.get(f.path)!; const p = properties(text)!; edit(p);
        const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
        files.set(f.path, `---\n${Object.entries(p).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n${body}`);
      }),
      renameFile: vi.fn(async (f: { path: string }, to: string) => { files.set(to, files.get(f.path)!); files.delete(f.path); }),
      trashFile: vi.fn(async (f: { path: string }) => { trashed.push(f.path); files.delete(f.path); }),
    },
  };
  return { app, files, trashed, file };
}

const eyes = ['---', 'image: "[[pic.jpg]]"', 'shape: "rect 0.1 0.2 0.3 0.4"', 'region_id: "r-1"', '---', '```image-region', '```', '', 'What the eyes show.', ''].join('\n');

async function loaded(notes: Record<string, string>) {
  const fake = fakeApp(notes);
  const store = new RegionStore(fake.app as never, () => 'Regions');
  await store.load();
  return { ...fake, store };
}

describe('reading regions from notes', () => {
  it('finds region notes in any folder, and nothing else', async () => {
    const { store } = await loaded({ 'Regions/Eyes.md': eyes, 'Elsewhere/Lips.md': eyes.replace('r-1', 'r-2'), 'Essay.md': 'Just writing.' });
    expect(store.allRegions().map((r) => [r.id, r.title, r.source.path])).toEqual([['r-1', 'Eyes', 'Media/pic.jpg'], ['r-2', 'Lips', 'Media/pic.jpg']]);
    expect(store.regionsForImage('Media/pic.jpg')).toHaveLength(2);
    expect(store.imagePaths().paths).toEqual(['Media/pic.jpg']);
  });

  it('keeps a note it cannot read as broken, with the reason', async () => {
    const { store } = await loaded({ 'Regions/Eyes.md': eyes.replace('rect 0.1 0.2 0.3 0.4', 'circle') });
    expect(store.allRegions()).toEqual([]);
    expect(store.brokenRegions()).toEqual([{ id: 'r-1', notePath: 'Regions/Eyes.md', problem: expect.stringMatching(/shape/) }]);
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
    const { store, files, app } = await loaded({ 'Regions/Eyes.md': eyes });
    await store.setShape('r-1', { type: 'rect', x: 0.5, y: 0.5, width: 0.1, height: 0.1 });
    expect(app.fileManager.processFrontMatter).toHaveBeenCalled();
    expect(files.get('Regions/Eyes.md')).toContain('shape: "rect 0.5 0.5 0.1 0.1"');
    expect(files.get('Regions/Eyes.md')).toContain('What the eyes show.');
  });

  it('renames through Obsidian, so links follow, and numbers a clash', async () => {
    const { store, app } = await loaded({ 'Regions/Eyes.md': eyes, 'Regions/Lips.md': eyes.replace('r-1', 'r-2') });
    const renamed = await store.rename('r-1', 'Lips');
    expect(app.fileManager.renameFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'Regions/Eyes.md' }), 'Regions/Lips 1.md');
    expect(renamed.title).toBe('Lips 1');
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
    expect(JSON.parse(store.indexText())).toEqual({ version: 1, regions: [{ id: 'r-1', title: 'Eyes', notePath: 'Regions/Eyes.md', source: { path: 'Media/pic.jpg' }, geometry: { type: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 } }], connections: [] });
  });
});
