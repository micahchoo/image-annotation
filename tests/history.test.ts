import { describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import { RegionStore } from '../src/store';
import { RegionHistory } from '../src/history';
import type { Geometry } from '../src/types';
import { eyes, fakeApp } from './fake-app';

const PATH = 'Regions/Eyes.md';
const source = { path: 'Media/pic.jpg' };
const rect = (x: number, y = 0.2, width = 0.3, height = 0.4): Geometry => ({ type: 'rect', x, y, width, height });

async function editor(notes: Record<string, string> = { [PATH]: eyes }, links = 0) {
  const fake = fakeApp(notes);
  const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
  const history = new RegionHistory(store, () => links);
  return { ...fake, store, history, at: (id = 'r-1') => store.getRegion(id)! };
}

describe('undoing a delete', () => {
  it('brings the same note back to the same path, byte for byte', async () => {
    const odd = `\uFEFF${eyes.replace('shape: "rect 0.1 0.2 0.3 0.4"', "shape: 'rect 0.1 0.2 0.3 0.4'  # by hand").replaceAll('\n', '\r\n')}\r\nआँखें \t `;
    const { history, files, at, store } = await editor({ [PATH]: eyes });
    files.set(PATH, odd);
    await history.remove(at()); expect(files.has(PATH)).toBe(false);
    const step = await history.undo();
    expect(files.get(PATH)).toBe(odd); expect(store.getRegion('r-1')?.notePath).toBe(PATH);
    expect(step?.message).toBe('Undid the delete of “Eyes”. Its note is back.');
  });

  it('keeps words that Obsidian had not saved yet', async () => {
    const { history, files, at, views } = await editor();
    views.push({ file: { path: PATH }, save: async () => { files.set(PATH, `${eyes}Just typed.`); } });
    await history.remove(at()); await history.undo();
    expect(files.get(PATH)).toBe(`${eyes}Just typed.`);
  });

  it('never writes over another note, and works once that note is moved', async () => {
    const { history, files, at } = await editor();
    await history.remove(at()); files.set(PATH, 'Another note.');
    await expect(history.undo()).rejects.toThrow(/another note is now at “Regions\/Eyes.md”/);
    expect(files.get(PATH)).toBe('Another note.');
    files.delete(PATH); await history.undo(); expect(files.get(PATH)).toBe(eyes);
  });

  it('refuses when the owner took the note out of the trash, wherever it is now', async () => {
    const { history, files, file, at, store } = await editor();
    await history.remove(at()); files.set('Regions/Back.md', eyes); await store.noteChanged(file('Regions/Back.md') as never);
    await expect(history.undo()).rejects.toThrow(/already back, at “Regions\/Back.md”/);
    expect(files.has(PATH)).toBe(false);
  });

  it('puts the region back under the ones that were drawn over it', async () => {
    const { history, store, at } = await editor({ [PATH]: eyes, 'Regions/Pupil.md': eyes.replace('r-1', 'r-2') });
    await history.remove(at()); await history.undo(); await history.update(at(), rect(0.4), 'Left eye');
    expect(store.regionsForImage(source.path).map((r) => r.id)).toEqual(['r-1', 'r-2']);
  });

  it('gives the note its dates back', async () => {
    const { history, app, at } = await editor();
    await history.remove(at()); await history.undo();
    expect(app.vault.createBinary).toHaveBeenCalledWith(PATH, expect.anything(), { ctime: 1000, mtime: 2000 });
  });

  it('follows the image and other files that were moved meanwhile, and nothing in code', async () => {
    const text = `${eyes}[[Essay|e]] ![](Essay.md) [[Other#h]] \`[[Essay]]\`\n\`\`\`\n[[Essay]]\n\`\`\`\n`;
    const { history, files, at, moveImage, app, store, file } = await editor({ [PATH]: text, 'Essay.md': 'x', 'Other.md': 'y' });
    await history.remove(at()); moveImage('Media/pic.jpg', 'Media/new "1".jpg'); await app.fileManager.renameFile(file('Essay.md'), 'My 5% essay.md');
    const step = await history.undo();
    expect(files.get(PATH)).toBe(text.replace('[[pic.jpg]]', '[[Media/new \\"1\\".jpg]]').replace('[[Essay|e]] ![](Essay.md)', '[[My 5% essay|e]] ![](My%205%25%20essay.md)'));
    expect(step?.region?.source.path).toBe('Media/new "1".jpg'); expect(store.regionsForImage('Media/new "1".jpg')).toHaveLength(1);
    expect(step?.message).toBe('Undid the delete of “Eyes”. Its note is back. 3 links in it now lead to where a file was moved.');
    await history.redo(); expect(files.has(PATH)).toBe(false); await history.undo(); expect(files.has(PATH)).toBe(true);
  });

  it('brings the note back and tells the truth when the image is gone, and works on once it is back', async () => {
    const { history, files, at, removeImage, store } = await editor();
    await history.remove(at()); removeImage('Media/pic.jpg');
    const step = await history.undo();
    expect(files.get(PATH)).toBe(eyes); expect(step?.region).toBeUndefined(); expect(store.brokenRegions()).toHaveLength(1);
    expect(step?.message).toBe('Undid the delete of “Eyes”. Its note is back, but its image “Media/pic.jpg” is not in the vault, so the region cannot be shown.');
    await expect(history.redo()).rejects.toThrow(/not in this vault/); expect(history.next('redo')).toBe('delete of “Eyes”');
  });

  it('says so when Obsidian could not delete the note, and leaves the region', async () => {
    const { history, app, at } = await editor();
    app.fileManager.trashFile.mockImplementation(async () => undefined);
    await expect(history.remove(at())).rejects.toThrow(/trash/);
    expect(at()).toBeTruthy(); expect(history.next('undo')).toBeUndefined();
  });
});

describe('undoing a shape', () => {
  it('gives back every byte, and redoes', async () => {
    const text = eyes.replace('"rect 0.1 0.2 0.3 0.4"', 'rect 0.10 0.20 0.30 0.40 # by hand');
    const { history, files, at } = await editor({ [PATH]: text });
    await history.update(at(), rect(0.5), 'Eyes');
    expect(history.next('undo')).toBe('move of “Eyes”');
    expect(files.get(PATH)).toBe(text.replace('0.10 0.20 0.30 0.40', '0.5 0.2 0.3 0.4'));
    await history.undo(); expect(files.get(PATH)).toBe(text);
    await history.redo(); expect(files.get(PATH)).toContain('rect 0.5 0.2 0.3 0.4 # by hand');
  });

  it('keeps words written in the note after the change', async () => {
    const { history, files, at } = await editor();
    await history.update(at(), rect(0.1, 0.2, 0.5, 0.5), 'Eyes');
    files.set(PATH, `${files.get(PATH)}New words.`);
    const step = await history.undo();
    expect(step?.message).toBe('Undid the new shape of “Eyes”.');
    expect(files.get(PATH)).toBe(`${eyes}New words.`);
  });

  it('refuses when the shape was changed elsewhere, then lets the older steps be undone', async () => {
    const { history, files, at } = await editor();
    await history.update(at(), rect(0.4), 'Eyes'); await history.update(at(), rect(0.5), 'Eyes');
    const elsewhere = files.get(PATH)!.replace('rect 0.5', 'rect 0.6'); files.set(PATH, elsewhere);
    await expect(history.undo()).rejects.toThrow('Did not undo the move of “Eyes”: its shape was changed somewhere else. Nothing was changed.');
    expect(files.get(PATH)).toBe(elsewhere);
    await expect(history.undo()).rejects.toThrow(/changed somewhere else/); expect(history.next('undo')).toBeUndefined();
  });

  it('reads a property that only a YAML parser can, through Obsidian', async () => {
    const { history, files, at } = await editor({ [PATH]: eyes.replace('shape: "rect', 'shape: "\\u0072ect') });
    await history.update(at(), rect(0.5), 'Eyes'); await history.undo();
    expect(files.get(PATH)).toContain('"rect 0.1 0.2 0.3 0.4"');
  });

  it('has no step for a drag that ended where it began', async () => {
    const { history, at } = await editor();
    await history.update(at(), rect(0.100001), 'Eyes'); expect(history.next('undo')).toBeUndefined();
  });
});

describe('undoing a name', () => {
  it('renames through Obsidian, so links follow, to exactly the old name', async () => {
    const { history, app, at } = await editor();
    await history.update(at(), at().geometry, 'Lips');
    const step = await history.undo();
    expect(app.fileManager.renameFile).toHaveBeenLastCalledWith(expect.anything(), PATH);
    expect(step?.message).toBe('Undid the new name of “Lips”. The region is “Eyes” again.');
  });

  it('refuses when the old name is taken, and changes neither name nor shape', async () => {
    const { history, files, at } = await editor();
    await history.update(at(), rect(0.5), 'Lips'); files.set(PATH, 'Another note.'); const before = files.get('Regions/Lips.md');
    await expect(history.undo()).rejects.toThrow(/another note is now at/);
    expect(files.get('Regions/Lips.md')).toBe(before); expect(files.get(PATH)).toBe('Another note.');
    files.delete(PATH); await history.undo(); expect(files.get(PATH)).toBe(eyes);
  });

  it('refuses when the note was renamed elsewhere, and keeps a move to another folder', async () => {
    const { history, files, file, at, store } = await editor();
    const move = async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); await store.noteRenamed(file(to) as never, from); };
    await history.update(at(), at().geometry, 'Lips'); await move('Regions/Lips.md', 'Faces/Lips.md');
    await history.undo(); expect(files.has('Faces/Eyes.md')).toBe(true);
    await history.redo(); await move('Faces/Lips.md', 'Faces/Mouth.md');
    await expect(history.undo()).rejects.toThrow(/renamed to “Mouth” somewhere else/); expect(files.has('Faces/Mouth.md')).toBe(true);
  });

  it('can take back a name when the shape after it could not be written', async () => {
    const { history, app, files, at } = await editor(); const write = app.vault.process;
    app.vault.process = async () => { throw new Error('disk full'); };
    await expect(history.update(at(), rect(0.5), 'Lips')).rejects.toThrow('disk full');
    app.vault.process = write; await history.undo(); expect(files.get(PATH)).toBe(eyes);
  });
});

describe('undoing a drawing', () => {
  it('deletes the note, and redo brings back the same one', async () => {
    const { history, files } = await editor({}, 2);
    const made = await history.create(source, rect(0.1), 'Eyes'), text = files.get(PATH);
    expect((await history.undo())?.message).toBe('Undid the drawing of “Eyes”. 2 notes link to it. Redo brings it back.'); expect(files.has(PATH)).toBe(false);
    expect((await history.redo())?.region?.id).toBe(made.id); expect(files.get(PATH)).toBe(text);
    await history.undo(); expect(files.has(PATH)).toBe(false);
  });

  it('refuses once there are words in the note', async () => {
    const { history, files } = await editor({});
    await history.create(source, rect(0.1), 'Eyes'); files.set(PATH, `${files.get(PATH)}Words.`);
    await expect(history.undo()).rejects.toThrow(/its note was changed after that/); expect(files.get(PATH)).toMatch(/Words\.$/);
  });

  it('still deletes it after its image was renamed, though Obsidian wrote the properties again', async () => {
    const { history, files, moveImage } = await editor({});
    await history.create(source, rect(0.1), 'Eyes'); moveImage('Media/pic.jpg', 'Media/new.jpg');
    files.set(PATH, files.get(PATH)!.replace('Media/pic.jpg', 'Media/new.jpg').replace(/"(rect [^"]*|r-[^"]*)"/g, '$1'));
    await history.undo(); expect(files.has(PATH)).toBe(false);
  });

  it('undoes a copy, and never the region it was made from', async () => {
    const { history, files, at } = await editor();
    await history.duplicate(at()); expect(history.next('undo')).toBe('copy “Eyes 1”');
    await history.undo(); expect([...files.keys()]).toEqual([PATH]);
  });
});

describe('the history as a whole', () => {
  it('goes back through every kind of change to where it began, and forward again', async () => {
    const { history, files, at } = await editor(); const start = new Map(files);
    await history.update(at(), rect(0.4), 'Eyes'); await history.update(at(), at().geometry, 'Lips');
    const drawn = await history.create(source, rect(0.1), 'Eyes'); await history.remove(at()); await history.remove(drawn);
    const end = new Map(files);
    for (let i = 0; i < 5; i++) await history.undo();
    expect(files).toEqual(start); expect(await history.undo()).toBeUndefined();
    for (let i = 0; i < 5; i++) await history.redo();
    expect(files).toEqual(end); expect(await history.redo()).toBeUndefined();
  });

  it('forgets what was undone when something new is done, and keeps a hundred steps', async () => {
    const { history, at } = await editor();
    await history.update(at(), rect(0.4), 'Eyes'); await history.undo(); await history.update(at(), rect(0.5), 'Eyes');
    expect(history.next('redo')).toBeUndefined();
    for (let i = 0; i < 110; i++) await history.update(at(), rect(i % 2 ? 0.1 : 0.2), 'Eyes');
    let steps = 0; while (await history.undo()) steps++;
    expect(steps).toBe(100);
  });
});
