import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse, Platform: { isMobile: false } }));
import { RegionHistory } from '../src/history';
import { laid, type Grey } from '../src/picture-lay';
import type { Picture, Unread } from '../src/picture-read';
import type { Shelf, ShelfName } from '../src/picture-shelf';
import { answersIn, Pictures, type PictureChange } from '../src/pictures';
import { RepairPlan } from '../src/repairs';
import { parseShape } from '../src/region-note';
import { RegionStore } from '../src/store';
import { fakeApp } from './fake-app';
import { cut, draw, scene, turnRight, type Scene } from './scene';

const PIC = 'Media/pic.jpg', NOTE = 'Regions/Eyes.md', HOUR = 3_600_000, SHAPE = 'rect 0.5 0.4 0.2 0.3';
const note = (id: string, shape: string, rest = '') => `---\nimage: "[[pic.jpg]]"\nshape: "${shape}" # mine\nregion_id: "${id}"\n---\n\`\`\`image-region\n\`\`\`\n${rest}`;
const shapeIn = (text?: string) => /shape: "(.*)" # mine/.exec(text ?? '')?.[1];

/** A file on the disk: what is drawn in it, its size in pixels, and its bytes as a word. */
interface Disk { from: Scene; width: number; height: number; word: string; isPart?: boolean }
const OLD: Disk = { from: scene(1), width: 1600, height: 1200, word: 'old' };
const TURNED: Disk = { from: turnRight(scene(1)), width: 1200, height: 1600, word: 'turned' }, CUT: Disk = { from: cut(scene(1), .3, 0, 1, 1), width: 1120, height: 1200, word: 'cut' }, OTHER: Disk = { from: scene(2), width: 1600, height: 1200, word: 'other' };

class MemoryShelf implements Shelf {
  held: Record<ShelfName, Map<string, object>> = { images: new Map(), regions: new Map(), copies: new Map(), claims: new Map(), drafts: new Map() };
  all = async <T>(name: ShelfName) => [...this.held[name].values()].map((record) => structuredClone(record)) as T[];
  keys = async (name: ShelfName) => [...this.held[name].keys()];
  get = async <T>(name: ShelfName, key: string) => this.held[name].get(key) as T | undefined;
  put = async (name: ShelfName, key: string, record: object) => void this.held[name].set(key, structuredClone(record));
  drop = async (name: ShelfName, key: string) => void this.held[name].delete(key);
  destroy = async () => { for (const map of Object.values(this.held)) map.clear(); };
  close = () => undefined;
}

/** A device with a vault. `shelf` is what it kept from before, `index` the index that its vault holds. */
async function device(notes: Record<string, string>, { disk = OLD, shelf = new MemoryShelf(), index = '', mtime = 1 }: { disk?: Disk | Unread; shelf?: MemoryShelf; index?: string; mtime?: number } = {}) {
  const fake = fakeApp(notes), reads: string[] = [], told: PictureChange[][] = [], held: { disk: Disk | Unread; isBusy?: boolean; seen?: PictureChange[] } = { disk };
  const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
  const stat = fake.file(PIC).stat as { size: number; mtime: number }; Object.assign(stat, { size: 100, mtime });
  const packed = (grey: Grey) => Float32Array.from([grey.width, grey.height, ...grey.data]).buffer;
  const pictures = new Pictures(fake.app as never, store, shelf, {
    tell: (fresh) => { told.push(fresh); }, canTell: () => !held.isBusy, changed: () => { held.seen = pictures.changes(); },
    read: async (_, { path }) => { reads.push(path); const { disk: now } = held; if (typeof now === 'string') return now; const { width, height, word, isPart } = now, k = 640 / Math.max(width, height), copy = draw(now.from, Math.round(width * k), Math.round(height * k)); return { hash: word, width, height, copy, isPart, small: packed(laid(copy, Math.round(copy.width / 4), Math.round(copy.height / 4))) } satisfies Picture; },
    grey: async (small) => { const [width, height, ...data] = new Float32Array(small); return { width, height, data: Float32Array.from(data) }; },
  });
  await pictures.start(answersIn(index));
  /** The file is written, and the watcher says so. */
  const write = (next: Disk | Unread) => { held.disk = next; stat.mtime += 1; stat.size += 1; pictures.changed(); };
  const reread = async (path = NOTE) => { await store.noteChanged(fake.file(path) as never); pictures.changed(); };
  const history = new RegionHistory(store, () => 0), plan = () => new RepairPlan(fake.app as never, store, pictures.changes());
  /** The owner says that the regions on the first card are right. */
  const leave = async () => {
    const [card] = plan().cards, [{ about, image }] = await plan().proposals(card), on = card.change!.now.hash;
    return history.repair((count) => `answer about ${count}`, card.regions.map((region) => async () => {
      about!.check(region)(await store.textNow(fake.file(region.notePath) as never));
      return { answer: pictures.answer(region, image!, region.found!, on) };
    }));
  };
  return { ...fake, held, store, pictures, shelf, reads, told, write, reread, history, plan, leave, changed: () => pictures.changes().flatMap(({ regions }) => regions.map(({ region }) => region.title)) };
}
const wait = (time: number) => vi.advanceTimersByTimeAsync(time);
/** A device that knows the old picture. The note is older than an hour, so its shape is no news. */
async function known(notes: Record<string, string> = { [NOTE]: note('r-1', SHAPE) }) { const made = await device(notes); await wait(30_000); await wait(2 * HOUR); return made; }

describe('knowing that a picture changed', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_800_000_000_000); vi.stubGlobal('window', globalThis); vi.stubGlobal('activeDocument', { hidden: false }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('reads a picture once, and again only when its size or date changed', async () => {
    const { reads, pictures } = await known(); expect(reads).toEqual([PIC]);
    pictures.changed(); await wait(60_000); expect(reads).toEqual([PIC]);
  });

  it('tells once that a picture changed, after ten quiet seconds, and not again after a restart', async () => {
    const { write, told, changed, files, shelf } = await known();
    write(TURNED); await wait(5000); expect(told).toEqual([]); await wait(10_000);
    expect(told).toHaveLength(1); expect(changed()).toEqual(['Eyes']);
    write(CUT); await wait(HOUR); expect(told).toHaveLength(1);
    const next = await device(Object.fromEntries(files), { shelf, disk: CUT, mtime: 3 }); await wait(HOUR); expect(next.told).toEqual([]); expect(next.changed()).toEqual(['Eyes']);
  });

  it('says that a changed picture can be answered again when the same bytes were written once more', async () => {
    const { write, held } = await known(), waiting = () => held.seen?.map(({ isOpen }) => isOpen); write(TURNED); await wait(30_000); expect(waiting()).toEqual([false]);
    write(TURNED); held.seen = undefined; await wait(30_000); expect(waiting()).toEqual([false]);
  });
  it('tells of a picture that changed while Obsidian was closed', async () => {
    const { files, shelf, pictures } = await known(); pictures.stop();
    const next = await device(Object.fromEntries(files), { shelf, disk: OTHER, mtime: 9 }); await wait(30_000);
    expect(next.told).toHaveLength(1); expect(next.changed()).toEqual(['Eyes']);
  });

  it.each<[string, Disk]>([['only the bytes', { ...OLD, word: 'title added' }], ['the size', { ...OLD, width: 800, height: 600, word: 'half' }]])('says nothing when %s changed, and still compares with the first picture', async (_, disk) => {
    const { write, told, changed, shelf, files, pictures } = await known(); write(disk); await wait(30_000); expect(told).toEqual([]); expect(changed()).toEqual([]);
    expect(JSON.stringify([...shelf.held.regions.values()])).toContain('"on":["old"]'); pictures.stop();
    const next = await device(Object.fromEntries(files), { shelf, disk, mtime: 2 }); await wait(30_000); expect(next.reads).toHaveLength(1);
    next.write(TURNED); await wait(30_000); expect(next.changed()).toEqual(['Eyes']);
  });

  it('forgets the change when the old picture comes back, and tells of the next one', async () => {
    const { write, told, changed } = await known(); write(OTHER); await wait(30_000); write(OLD); await wait(60_000); expect(changed()).toEqual([]);
    write(TURNED); await wait(HOUR); expect(told).toHaveLength(2);
  });

  it('waits for a file without its end, reads it once, and compares it as it is when no more comes', async () => {
    const { write, told, changed, reads, pictures } = await known(), before = reads.length;
    write({ ...TURNED, isPart: true }); await wait(40_000); expect(told).toEqual([]); expect(changed()).toEqual([]);
    for (let turn = 0; turn < 5; turn++) { pictures.changed(); await pictures.look(PIC); await wait(HOUR); }
    expect(reads).toHaveLength(before + 1); expect(changed()).toEqual(['Eyes']); expect(told).toHaveLength(1);
  });
  it('says nothing of the half of a file when the rest comes', async () => {
    const { write, told, changed } = await known(); write({ ...TURNED, isPart: true }); await wait(40_000); write({ ...OLD, word: 'saved again' }); await wait(HOUR); expect(told).toEqual([]); expect(changed()).toEqual([]);
  });
  it('names a picture that it cannot watch, and reads it once', async () => {
    const { write, reads, pictures, changed } = await known(); expect(pictures.unwatched()).toEqual([]);
    write('damaged'); await wait(30_000); const count = reads.length; for (let turn = 0; turn < 3; turn++) { pictures.changed(); await pictures.look(PIC); await wait(HOUR); }
    expect(reads).toHaveLength(count); expect(pictures.unwatched()).toEqual([{ path: PIC, why: 'damaged' }]); write(TURNED); await wait(HOUR); expect(pictures.unwatched()).toEqual([]); expect(changed()).toEqual(['Eyes']);
  });
  it('keeps the news while it cannot be told, also over a restart', async () => {
    const a = await known(); a.held.isBusy = true; a.write(TURNED); await wait(60_000); expect(a.told).toEqual([]); expect(a.pictures.changes()).toHaveLength(1);
    a.pictures.looked(); a.pictures.news(); expect(a.told).toEqual([]); a.held.isBusy = false; a.pictures.news(); expect(a.told).toHaveLength(1); expect(a.pictures.unseen()).toBe(1); a.pictures.news(); expect(a.told).toHaveLength(1);
    const b = await known(); b.held.isBusy = true; b.write(TURNED); await wait(60_000); b.pictures.stop();
    const next = await device(Object.fromEntries(b.files), { shelf: b.shelf, disk: TURNED, mtime: 2 }); await wait(60_000); expect(next.told).toHaveLength(1);
  });
  it('keeps what the owner said when Obsidian ends at once', async () => {
    const led = await known(), other = led.file('Media/other.jpg').stat; Object.assign(other, { size: 5, mtime: 5 }); led.held.disk = OTHER;
    led.files.set(NOTE, led.files.get(NOTE)!.replace('pic.jpg', 'other.jpg')); led.pictures.accept({ id: 'r-1' }, 'Media/other.jpg', SHAPE); led.pictures.stop();
    const next = await device(Object.fromEntries(led.files), { shelf: led.shelf, disk: OTHER }); Object.assign(next.file('Media/other.jpg').stat, { size: 5, mtime: 5 }); await wait(HOUR); expect(next.changed()).toEqual([]); expect(next.told).toEqual([]); expect([...led.shelf.held.claims.keys()]).toEqual(['given r-1']); next.pictures.heard(next.pictures.answersFor({})); expect(led.shelf.held.claims.size).toBe(0);
    // The index still holds the answer that was taken back.
    const a = await known(); a.write(TURNED); await wait(30_000); await a.leave(); const index = a.store.indexText(a.pictures.answersFor({})); a.pictures.heard(answersIn(index)); await a.history.undo(); a.pictures.stop();
    const b = await device(Object.fromEntries(a.files), { shelf: a.shelf, disk: TURNED, mtime: 2, index }); await wait(HOUR); expect(b.changed()).toEqual(['Eyes']); b.pictures.heard({}); expect(a.shelf.held.claims.size).toBe(0);
    // An answer that the index does not hold yet goes to the other devices after the restart.
    const c = await known(); c.write(TURNED); await wait(30_000); await c.leave(); c.pictures.stop();
    const d = await device(Object.fromEntries(c.files), { shelf: c.shelf, disk: TURNED, mtime: 2 }); expect(Object.keys(d.pictures.answersFor({}))).toEqual(['r-1']);
  });

  it('says nothing of a picture that cannot be opened', async () => {
    const { write, changed, reads, pictures } = await known(); write('damaged'); await wait(30_000); expect(changed()).toEqual([]);
    write(TURNED); await wait(10 * 60_000); expect(changed()).toEqual(['Eyes']);
    write('damaged'); await wait(10 * 60_000); const count = reads.length; pictures.changed(); await wait(HOUR); expect(reads).toHaveLength(count);
  });

  it('does not read a file at every save', async () => {
    const { write, reads, shelf } = await known();
    for (let save = 0; save < 40; save++) { write({ ...OLD, word: `save ${save}` }); await wait(15_000); }
    expect(reads.length).toBeLessThan(8); expect(shelf.held.copies.size).toBeLessThanOrEqual(2);
  });

  it('leaves the regions when the owner says so, also over a restart, and compares the next picture with this one', async () => {
    const { write, leave, files, history, changed, shelf, pictures } = await known(), before = files.get(NOTE);
    write(OTHER); await wait(30_000); await leave(); expect(files.get(NOTE)).toBe(before); expect(changed()).toEqual([]);
    await history.undo(); expect(changed()).toEqual(['Eyes']); await history.redo(); pictures.stop();
    const next = await device(Object.fromEntries(files), { shelf, disk: OTHER, mtime: 2 }); await wait(HOUR); expect(next.changed()).toEqual([]); expect(next.told).toEqual([]);
    next.write({ ...OTHER, from: turnRight(OTHER.from), width: 1200, height: 1600, word: 'other turned' }); await wait(30_000); expect(next.changed()).toEqual(['Eyes']);
  });

  it('has one answer for all regions of a card, and never takes it by itself', async () => {
    const { write, plan } = await known({ [NOTE]: note('r-1', SHAPE), 'Regions/Ear.md': note('r-2', 'rect 0.05 0.1 0.1 0.1') });
    write(CUT); await wait(30_000); const [card] = plan().cards, proposals = await plan().proposals(card);
    expect(card.regions).toHaveLength(2); expect(card.reason).toContain('It was 1600 × 1200 pixels. Now it is 1120 × 1200 pixels.'); expect(proposals.map(({ about, isSure }) => [about!.button, isSure])).toEqual([['Leave 2 regions as they are', false]]); expect(plan().sure()).toEqual([]);
  });

  it.each<[string, string, string]>([
    ['is on another image now', note('r-1', SHAPE).replace('pic.jpg', 'other.jpg'), 'its image was changed somewhere else'],
    ['has another shape now', note('r-1', 'rect 0 0 0.5 0.5'), 'its shape was changed somewhere else'],
    ['has properties that cannot be read now', note('r-1', SHAPE).replace('image: ', 'image: ['), 'its properties cannot be read now'],
  ])('takes no answer for a note that %s, also when Obsidian has not read it yet', async (_, text, why) => {
    const { write, leave, files, pictures } = await known(); write(TURNED); await wait(30_000); files.set(NOTE, text);
    expect(await leave()).toEqual({ changes: [], refused: [why] }); expect(files.get(NOTE)).toBe(text); expect(pictures.changes()).toHaveLength(1);
  });
  it('takes an answer for a shape that is written over more lines', async () => {
    const { write, leave, changed } = await known({ [NOTE]: note('r-1', SHAPE).replace(`"${SHAPE}" # mine`, `|-\n  ${SHAPE}`) }); write(TURNED); await wait(30_000);
    expect((await leave()).refused).toEqual([]); expect(changed()).toEqual([]);
  });
  it('knows after a restart which changed pictures the owner did not look at', async () => {
    const { write, files, shelf, pictures } = await known(); expect(pictures.unseen()).toBe(0); write(TURNED); await wait(30_000); expect(pictures.unseen()).toBe(1); pictures.stop();
    const next = await device(Object.fromEntries(files), { shelf, disk: TURNED, mtime: 2 }); expect(next.pictures.unseen()).toBe(1); next.pictures.looked(); expect(next.pictures.unseen()).toBe(0); next.pictures.stop();
    expect((await device(Object.fromEntries(files), { shelf, disk: TURNED, mtime: 2 })).pictures.unseen()).toBe(0);
  });
  it('tells of a change also when the device keeps nothing more', async () => {
    const { write, shelf, told, changed, leave } = await known(); shelf.put = async () => { throw new Error('The disk is full.'); };
    write(TURNED); await wait(30_000); expect(told).toHaveLength(1); expect(changed()).toEqual(['Eyes']); expect((await leave()).changes).toHaveLength(1); await wait(HOUR); expect(told).toHaveLength(1);
  });
  it('does not say that it took an answer back when the memory was removed since', async () => {
    const { write, leave, history, pictures } = await known(); write(OTHER); await wait(30_000); await leave(); await pictures.forget();
    await expect(history.undo()).rejects.toThrow('Nothing was changed');
  });

  it('proposes nothing while the file changes again', async () => {
    const { write, plan } = await known(); write(TURNED); await wait(30_000); write(CUT);
    const [card] = plan().cards; expect(await plan().proposals(card)).toEqual([]); expect(card.reason).toContain('changed again');
  });

  it('takes a shape that the owner drew on the new picture as right', async () => {
    const { write, store, pictures, changed } = await known(); write(OTHER); await wait(30_000);
    pictures.written((await store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region); expect(changed()).toEqual([]); await wait(HOUR); expect(changed()).toEqual([]);
    await store.setShape('r-1', SHAPE); expect(changed()).toEqual(['Eyes']);
  });

  it('a shape that the owner drew on the new picture is an answer for the other devices, and an old answer goes', async () => {
    const { write, store, pictures } = await known(); write(OTHER); await wait(30_000); pictures.written((await store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region);
    const held = pictures.answersFor({}); expect(held).toEqual({ 'r-1': ['rect 0.1 0.1 0.3 0.3', 'other'] }); pictures.heard(held);
    await store.setShape('r-1', 'rect 0.2 0.2 0.3 0.3'); expect(pictures.answersFor(held)).toEqual({});
  });

  it('says nothing of a file that was written while it was read', async () => {
    const { write, pictures, changed, file } = await known(), host = (pictures as unknown as { host: { read: (app: unknown, file: unknown) => Promise<unknown> } }).host, read = host.read;
    host.read = async (app, from) => { const picture = await read(app, from); host.read = read; Object.assign(file(PIC).stat, { size: 999, mtime: 99 }); return picture; };
    write(OTHER); await wait(11_000); expect(changed()).toEqual([]); await wait(2 * 60_000); expect(changed()).toEqual(['Eyes']);
  });

  it('a duplicate of a region on an old picture is on the old picture too', async () => {
    const { write, files, reread, changed } = await known(); write(TURNED); await wait(30_000);
    files.set('Regions/Eyes 1.md', note('r-9', SHAPE)); await reread('Regions/Eyes 1.md'); await wait(30_000); expect(changed()).toEqual(['Eyes', 'Eyes 1']);
  });

  it('follows a picture that is renamed', async () => {
    const { store, pictures, moveImage, file, changed, reads } = await known();
    moveImage(PIC, 'Archive/pic.jpg'); Object.assign(file('Archive/pic.jpg').stat, { size: 100, mtime: 1 }); store.fileRenamed(PIC, 'Archive/pic.jpg'); pictures.renamed(PIC, 'Archive/pic.jpg'); pictures.changed(); await wait(30_000);
    expect(reads).toEqual([PIC]); expect(changed()).toEqual([]);
  });

  describe('a question goes away only when the region was accepted on the picture that is there', () => {
    /** The image is at another path, as after a rename outside Obsidian: the note follows, and nothing told of a rename. */
    const moved = async (a: Awaited<ReturnType<typeof known>>, to: string) => { a.moveImage(PIC, to); Object.assign(a.file(to).stat, { size: 100, mtime: 7 }); a.files.set(NOTE, note('r-1', SHAPE).replace('pic.jpg', to.split('/').pop()!)); await a.reread(); };
    it('also when a sync renamed the image', async () => {
      const a = await known(); a.write(TURNED); await wait(30_000); await moved(a, 'Media/new.jpg'); await wait(60_000); expect(a.changed()).toEqual(['Eyes']); expect(a.told).toHaveLength(1);
      expect(a.pictures.changes()[0]).toMatchObject({ path: 'Media/new.jpg', was: { hash: 'old' } }); expect(a.pictures.changes()[0].from).toBeUndefined();
    });
    it('and says nothing when the renamed image is still the same picture', async () => { const a = await known(); await moved(a, 'Media/new.jpg'); await wait(60_000); expect(a.changed()).toEqual([]); expect(a.told).toEqual([]); });
    it('also when the image was renamed and changed at the same time', async () => { const a = await known(); a.write(CUT); await moved(a, 'Media/new.jpg'); await wait(60_000); expect(a.changed()).toEqual(['Eyes']); });
    it('and says so when the link of a region was led to another picture', async () => {
      const a = await known(); a.files.set(NOTE, note('r-1', SHAPE).replace('pic.jpg', 'other.jpg')); Object.assign(a.file('Media/other.jpg').stat, { size: 5, mtime: 5 }); a.write(OTHER); await a.reread(); await wait(60_000);
      const [card] = a.plan().cards; expect(card.title).toBe('“other.jpg” is another picture'); expect(card.reason).toContain('“pic.jpg”'); expect(card.reason).not.toContain('changed');
      a.files.set(NOTE, note('r-1', SHAPE)); await a.reread(); await wait(60_000); expect(a.changed()).toEqual(['Eyes']);
    });
    it('also after a repair with another image was undone', async () => {
      const a = await known(), before = a.files.get(NOTE)!, file = a.file(NOTE) as never, wrong = before.replace('pic.jpg', 'other.jpg'); Object.assign(a.file('Media/other.jpg').stat, { size: 5, mtime: 5 });
      const swap = (text: string) => { const line = (of: string) => /image: .*/.exec(of)![0]; return { before: line(text), after: line(text === before ? wrong : before) }; };
      a.write(OTHER);
      await a.history.repair(() => 'repair', [async () => ({ ...await a.store.changeLines(file, 'r-1', swap), answer: a.pictures.accept({ id: 'r-1' }, 'Media/other.jpg', SHAPE) })]);
      await a.reread(); await wait(60_000); expect(a.changed()).toEqual([]); expect(a.told).toEqual([]);
      await a.history.undo(); expect(a.files.get(NOTE)).toBe(before); await a.reread(); a.write(TURNED); await wait(60_000); expect(a.changed()).toEqual(['Eyes']); a.write(OTHER); await wait(HOUR); expect(a.changed()).toEqual(['Eyes']); a.write(TURNED); await wait(HOUR);
      await a.history.redo(); await a.reread(); a.write(OTHER); await wait(60_000); expect(a.changed()).toEqual([]);
    });
    it('without a wait: a repair reads no picture, and the image is read once for all its regions', async () => {
      const names = ['r-1', 'r-2', 'r-3'], path = (id: string) => `Regions/${id}.md`, a = await known(Object.fromEntries(names.map((id, at) => [path(id), note(id, `rect 0.${at + 1} 0.1 0.2 0.2`)])));
      Object.assign(a.file('Media/other.jpg').stat, { size: 5, mtime: 5 }); a.write(OTHER); a.reads.length = 0;
      const answers = names.map((id, at) => a.pictures.accept({ id }, 'Media/other.jpg', `rect 0.${at + 1} 0.1 0.2 0.2`)!);
      for (const id of names) { a.files.set(path(id), a.files.get(path(id))!.replace('pic.jpg', 'other.jpg')); await a.reread(path(id)); }
      expect(a.reads).toEqual([]); await wait(60_000); expect(a.reads).toEqual(['Media/other.jpg']); expect(a.changed()).toEqual([]); expect(a.told).toEqual([]);
      answers[1].undo(); await wait(60_000); expect(a.pictures.changes().flatMap(({ regions }) => regions.map(({ region }) => region.id))).toEqual(['r-2']);
    });
    it('and a repair that was undone before the picture was read says nothing of it', async () => {
      const a = await known(), before = a.files.get(NOTE)!; Object.assign(a.file('Media/other.jpg').stat, { size: 5, mtime: 5 }); a.write(OTHER);
      a.pictures.accept({ id: 'r-1' }, 'Media/other.jpg', SHAPE)!.undo(); a.files.set(NOTE, before.replace('pic.jpg', 'other.jpg')); await a.reread(); await wait(60_000); expect(a.changed()).toEqual(['Eyes']);
    });
    it('also after nine new shapes and nine undos, and after a restart', async () => {
      const a = await known(); a.write(TURNED); await wait(30_000);
      for (let step = 0; step < 9; step++) a.pictures.written(await a.history.update(a.store.getRegion('r-1')!, { type: 'rect', x: .1, y: .05 * step, width: .2, height: .2 }, 'Eyes'));
      expect(a.changed()).toEqual([]); for (let step = 0; step < 9; step++) await a.history.undo();
      expect(a.changed()).toEqual(['Eyes']); a.pictures.stop();
      const next = await device(Object.fromEntries(a.files), { shelf: a.shelf, disk: TURNED, mtime: 2 }); await wait(60_000); expect(next.changed()).toEqual(['Eyes']);
    });
    it('also when an answer is made again after the picture changed once more', async () => {
      const a = await known(); a.write(TURNED); await wait(30_000); await a.leave(); await a.history.undo(); a.write(OTHER); await wait(30_000); await a.history.redo(); expect(a.changed()).toEqual(['Eyes']); await wait(60_000); expect(a.changed()).toEqual(['Eyes']);
      a.write(TURNED); await wait(HOUR); expect(a.changed()).toEqual([]);
    });
    it('also when the plugin has no copy of the picture that the region was on', async () => {
      const a = await known(); a.shelf.held.copies.clear(); (a.pictures as unknown as { copies: Set<string> }).copies.clear(); a.write(TURNED); await wait(30_000); expect(a.changed()).toEqual(['Eyes']); expect(await a.pictures.small(a.pictures.changes()[0].was.hash)).toBeUndefined();
    });
    it('a region that was right on two pictures is right when either comes back', async () => { const a = await known(); a.write(OTHER); await wait(30_000); await a.leave(); a.write(OLD); await wait(HOUR); a.write(OTHER); await wait(HOUR); expect(a.told).toHaveLength(1);
      a.write({ ...OLD, width: 800, height: 600, word: 'old, half the size' }); await wait(HOUR); expect(a.changed()).toEqual([]); });
    it('the undo of an answer that added nothing takes nothing', async () => { const a = await known(); a.write(TURNED); await wait(30_000); a.pictures.answer({ id: 'r-1' }, PIC, SHAPE, 'old').undo(); await wait(60_000); expect(a.changed()).toEqual(['Eyes']); a.write(OLD); await wait(HOUR); expect(a.changed()).toEqual([]); });
    it('names the image that the region was last right on', async () => {
      const a = await known(); a.write({ ...OLD, width: 800, height: 600, word: 'half' }); await moved(a, 'Media/new.jpg'); await wait(60_000); expect(a.changed()).toEqual([]);
      a.images.push(PIC); a.write(TURNED); Object.assign(a.file('Media/new.jpg').stat, { size: 9, mtime: 9 }); await wait(HOUR); expect(a.pictures.changes()[0].from).toBeUndefined();
    });
  });

  it('asks after any history of new pictures, renames, new shapes, answers, repairs, undos and restarts, exactly when the region was not accepted on the picture that is there', async () => {
    const disks = [OLD, TURNED, CUT, OTHER], shapes = [SHAPE, 'rect 0.1 0.1 0.3 0.3', 'rect 0.4 0.1 0.3 0.3'], wrong: string[] = []; let asks = 0;
    for (let run = 0; run < 60; run++) {
      let seed = run * 104_729 + 7; const pick = (count: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor(seed / 2_147_483_648 * count); };
      let a = await known(), path = PIC, name = 0, disk = OLD, stamp = 10; const log: string[] = [];
      /** What was accepted: a shape on a picture. Beside each step that can be undone, the acceptance it brought and the shape or the image before it. */
      const right = new Set([`${SHAPE} old`]); let done: Array<{ added?: string }> = [], undone: typeof done = [];
      const shape = () => shapeIn(a.files.get(NOTE))!, lead = (to: string) => a.files.set(NOTE, a.files.get(NOTE)!.replace(/image: .*/, `image: "[[${to}]]"`)), touch = () => { stamp++; Object.assign(a.file(path).stat, { size: stamp, mtime: stamp }); };
      const accept = (word: string) => { const added = right.has(word) ? undefined : word; right.add(word); done.push({ added }); undone = []; };
      for (let step = 0; step < 12; step++) {
        const what = pick(8);
        if (what < 2) { disk = disks[pick(4)]; a.write(disk); touch(); log.push(`picture ${disk.word}`); }
        else if (what === 2) { const to = `Media/n${++name}.jpg`; a.moveImage(path, to); path = to; touch(); lead(to); await a.reread(); log.push('renamed outside'); }
        else if (what === 3) { const to = shapes[pick(3)], now = shape(); if (to !== now) { a.pictures.written(await a.history.update(a.store.getRegion('r-1')!, parseShape(to), 'Eyes')); right.add(`${to} ${disk.word}`); done.push({}); undone = []; log.push(`drawn ${to}`); } }
        else if (what === 4) { await wait(60_000); if (a.changed().length) { await a.leave(); accept(`${shape()} ${disk.word}`); log.push('left'); } }
        else if (what === 5) { const step = done.pop(); if (step) { await a.history.undo(); if (step.added) right.delete(step.added); undone.push(step); await a.reread(); log.push('undo'); } }
        else if (what === 6) { const step = undone.pop(); if (step) { await a.history.redo(); if (step.added) right.add(step.added); done.push(step); await a.reread(); log.push('redo'); } }
        else if (a.files.has(NOTE)) { a.pictures.stop(); const { size, mtime } = a.file(path).stat, images = [...a.images], next = await device(Object.fromEntries(a.files), { shelf: a.shelf, disk }); for (const image of images) if (!next.images.includes(image)) next.images.push(image); Object.assign(next.file(path).stat, { size, mtime }); if (path !== PIC) next.images.splice(next.images.indexOf(PIC), 1); await next.store.load(); a = next; done = []; undone = []; log.push('restart'); }
        await wait([1000, 12_000, 60_000][pick(3)]);
        const now = `${shape()} ${disk.word}`; await wait(HOUR); const isAsked = a.changed().length > 0; if (isAsked) asks++;
        if (isAsked === right.has(now)) { wrong.push(`${run}: ${isAsked ? 'asked' : 'silent'} at ${now} after ${log.join(', ')}`); break; }
      }
      a.pictures.stop();
    }
    expect(wrong).toEqual([]); expect(asks).toBeGreaterThan(100);
  }, 60_000);

  describe('a shape is on the picture that was on the screen', () => {
    const stampNow = (a: Awaited<ReturnType<typeof known>>) => { const { size, mtime } = a.file(PIC).stat as unknown as { size: number; mtime: number }; return `${size} ${mtime}`; };
    it('also when the file was replaced before the shape was saved', async () => {
      const a = await known(), seen = stampNow(a); a.write(TURNED); a.pictures.written((await a.store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region, seen); await wait(60_000); expect(a.changed()).toEqual(['Eyes']); expect(a.pictures.changes()[0].was.hash).toBe('old');
    });
    it('and is asked for when that picture was never read', async () => {
      const a = await known(); a.write(OTHER); const seen = stampNow(a); a.write(TURNED); a.pictures.written((await a.store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region, seen); await wait(60_000); expect(a.changed()).toEqual(['Eyes']);
      const b = await known(); b.write(OTHER); const also = stampNow(b); b.write(TURNED); await wait(60_000); b.pictures.written((await b.store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region, also); await wait(60_000); expect(b.changed()).toEqual(['Eyes']);
    });
    it('also when Obsidian renamed the image meanwhile', async () => {
      const a = await known(), seen = stampNow(a), { size, mtime } = a.file(PIC).stat; a.moveImage(PIC, 'Media/new.jpg'); Object.assign(a.file('Media/new.jpg').stat, { size, mtime }); a.store.fileRenamed(PIC, 'Media/new.jpg'); a.pictures.renamed(PIC, 'Media/new.jpg');
      a.write(TURNED); Object.assign(a.file('Media/new.jpg').stat, { size: 9, mtime: 9 });
      a.pictures.written((await a.store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region, seen); await wait(HOUR); expect(a.pictures.changes()[0].was.hash).toBe('old');
    });
    it('and is not asked for when the picture is still that one', async () => { const a = await known(); a.write(TURNED); a.pictures.written((await a.store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region, stampNow(a)); await wait(60_000); expect(a.told).toEqual([]); expect(a.pictures.answersFor({})).toEqual({ 'r-1': ['rect 0.1 0.1 0.3 0.3', 'turned'] }); });
    it('and one that was saved before the memory was read counts too', async () => {
      const a = await known(), seen = stampNow(a); a.pictures.stop(); const b = await device(Object.fromEntries(a.files), { shelf: a.shelf, disk: TURNED, mtime: 9 }), early = b.pictures as unknown as { isStarted: boolean }; early.isStarted = false; b.pictures.written((await b.store.setShape('r-1', 'rect 0.1 0.1 0.3 0.3')).region, seen); early.isStarted = true; await wait(60_000); expect(b.changed()).toEqual(['Eyes']);
    });
  });

  it('looks at each region a few times for a change, however many images there are', async () => {
    const count = 400, notes = Object.fromEntries(Array.from({ length: count }, (_, index) => [`Regions/n${index}.md`, note(`n-${index}`, SHAPE).replace('pic.jpg', `i${index}.jpg`)]));
    const fake = fakeApp(notes, Array.from({ length: count }, (_, index) => `Media/i${index}.jpg`)); for (let index = 0; index < count; index++) Object.assign(fake.file(`Media/i${index}.jpg`).stat, { size: 9, mtime: 1 });
    const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load();
    const copy = { width: 1, height: 1, data: new Float32Array(1) }, pictures = new Pictures(fake.app as never, store, new MemoryShelf(), { tell: () => undefined, changed: () => undefined, read: async () => ({ hash: 'x', width: 1, height: 1, small: new ArrayBuffer(1), copy }) }); await pictures.start({}); await wait(HOUR);
    let looks = 0; const all = store.allRegions.bind(store), some = store.regionsForImage.bind(store); store.allRegions = () => { looks += count; return all(); }; store.regionsForImage = (path) => { looks += count; return some(path); };
    pictures.changed(); await wait(60_000); expect(looks).toBeLessThan(count * 20);
  });

  describe('two devices', () => {
    it('a region that was corrected on the new picture is right on the other device too, whichever file comes first', async () => {
      const a = await known(), FIXED = 'rect 0.3 0.5 0.3 0.2'; a.write(TURNED); await wait(30_000); a.pictures.written((await a.store.setShape('r-1', FIXED)).region); const index = a.store.indexText(a.pictures.answersFor({}));
      const come: Record<string, (b: typeof a) => unknown> = { note: async (b) => { b.files.set(NOTE, note('r-1', FIXED)); await b.reread(); }, index: (b) => b.pictures.heard(answersIn(index)), picture: (b) => b.write(TURNED) };
      for (const order of [['note', 'index', 'picture'], ['index', 'picture', 'note'], ['picture', 'note', 'index'], ['index', 'note', 'picture']]) { const b = await known(); for (const what of order) { await come[what](b); await wait(30_000); } expect([order, b.changed()]).toEqual([order, []]); }
    });
    it('an answer of one device answers for the other, and an answer taken back does not', async () => {
      const a = await known(); a.write(OTHER); await wait(30_000); await a.leave(); const index = a.store.indexText(a.pictures.answersFor({}));
      const b = await known(); b.write(OTHER); await wait(30_000); expect(b.changed()).toHaveLength(1); b.pictures.heard(answersIn(index)); expect(b.changed()).toEqual([]);
      const late = await known(); late.pictures.heard(answersIn(index)); late.write(OTHER); await wait(30_000); expect(late.told).toEqual([]);
      await a.history.undo(); expect(a.pictures.answersFor(answersIn(index))).toEqual({});
    });
    it('an answer waits until the index really holds it', async () => {
      const a = await known(); a.write(OTHER); await wait(30_000); await a.leave();
      a.pictures.answersFor({}); // This write failed.
      const held = a.pictures.answersFor({}); expect(held).toEqual({ 'r-1': [SHAPE, 'other'] }); a.pictures.heard(held);
      expect(a.pictures.answersFor({})).toEqual({}); // It was there, and another device took it out.
      await a.history.undo(); a.pictures.answersFor(held); expect(a.pictures.answersFor(held)).toEqual({}); a.pictures.heard({}); expect(a.changed()).toHaveLength(1);
    });
    it('a damaged index answers nothing', () => { for (const text of ['', '{', '[]', 'null', '{"lastKnown":{"answers":[1]}}', '{"lastKnown":{"answers":{"a":[1,2],"b":"x"}}}']) expect(answersIn(text)).toEqual({}); });
  });

  it('keeps no word of the owner, and forgets all when told to', async () => {
    const { shelf, pictures } = await known({ [NOTE]: note('r-1', SHAPE, 'SECRET words\n') }); expect(JSON.stringify([...shelf.held.images.values(), ...shelf.held.regions.values()])).not.toMatch(/SECRET|Eyes/);
    await pictures.forget(); expect(Object.values(shelf.held).map(({ size }) => size)).toEqual([0, 0, 0, 0, 0]);
  });
});
