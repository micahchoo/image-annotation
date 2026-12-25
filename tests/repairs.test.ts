import { describe, expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import { parse } from 'yaml';
import { RegionHistory } from '../src/history';
import { RepairPlan, shapesNear, type Proposal } from '../src/repairs';
import { RegionStore } from '../src/store';
import { eyes, fakeApp } from './fake-app';

const path = 'Regions/Eyes.md', MOVED = ['Archive/pic.jpg', 'Media/other.jpg'];
/** A note as a person keeps it: a comment, their own property, odd spaces. */
const kept = eyes.replace('image: "[[pic.jpg]]"', "image:  '[[Media/pic.jpg|the picture]]'  # from the attic\ntags: [a, b]");
/** An index from when all was well, as the last session left it. */
const index = (size?: number) => JSON.stringify({ version: 1, regions: [{ id: 'r-1', title: 'Eyes', notePath: path, source: { path: 'Media/pic.jpg' }, geometry: { type: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 } }], connections: [], ...(size ? { lastKnown: { images: { 'Media/pic.jpg': size }, regions: [] } } : {}) });

async function broken(notes: Record<string, string>, images?: string[], sizes?: Record<string, number>, last?: string) {
  const fake = fakeApp(notes, images, sizes), store = new RegionStore(fake.app as never, () => 'Regions');
  await store.load(last);
  const history = new RegionHistory(store, () => 0), plan = new RepairPlan(fake.app as never, store);
  const reread = async () => { for (const note of fake.files.keys()) await store.noteChanged(fake.file(note) as never); };
  const take = async (proposal: Proposal, card = plan.cards[0]) => history.repair((n) => `repair of ${n}`, card.regions.map((region) => () => (typeof proposal.edit === 'string' ? store.showHidden(region.notePath) : store.changeLines(fake.file(region.notePath) as never, region.id, proposal.edit(region)))));
  return { ...fake, store, history, plan, reread, take };
}

describe('what is broken', () => {
  it('has a card for each cause, with the regions that share it, the largest first', async () => {
    const { plan } = await broken({ [path]: eyes, 'Regions/Lips.md': eyes.replace('r-1', 'r-2'), 'Regions/Nose.md': eyes.replace('r-1', 'r-3').replace('pic.jpg', 'other.jpg').replace('rect 0.1', 'rect 7') }, ['Media/other.jpg']);
    expect(plan.cards.map(({ fault, title, regions }) => [fault, title, regions.length])).toEqual([['image', '“pic.jpg” is missing', 2], ['shape', 'Nose', 1]]);
  });

  it('has the same order after a start as before it, also when a note came back that was gone at the start', async () => {
    const names = ['Eyes', 'Lips', 'Nose'].map((name) => `Regions/${name}.md`), notes = Object.fromEntries(names.map((path, i) => [path, eyes.replace('r-1', `r-${i + 1}`)])), { [names[0]]: late, ...others } = notes;
    const read = ({ app, store }: { app: object; store: RegionStore }) => {
      const regions = store.allRegions().map((region) => ({ region, shape: 'rect 0.1 0.1 0.2 0.2' })), change = { path: 'Media/pic.jpg', was: { hash: 'a', width: 1, height: 1 }, now: { hash: 'b', width: 1, height: 1 }, regions, isOpen: false };
      return new RepairPlan(app as never, store, [change, { ...change, path: 'Media/a.jpg' }]).cards.map((card) => [card.imagePath, card.regions.map(({ notePath }) => notePath)]);
    };
    for (const images of [undefined, []]) {
      const now = await broken(others, images); now.files.set(names[0], late); await now.store.noteChanged(now.file(names[0]) as never);
      const cards = read(now); expect(cards).toEqual(read(await broken(notes, images))); expect(cards[0][1]).toEqual(names);
    }
  });

  it('counts a region whose image goes while Obsidian runs, and stops when it comes back', async () => {
    const { store, removeImage, moveImage } = await broken({ [path]: eyes });
    expect(store.brokenRegions()).toEqual([]);
    removeImage('Media/pic.jpg');
    expect(store.brokenRegions()).toMatchObject([{ fault: 'image', notePath: path, imagePath: 'Media/pic.jpg' }]);
    moveImage('Media/other.jpg', 'Media/pic.jpg');
    expect(store.brokenRegions()).toEqual([]);
  });

  it.each([
    ['no region_id', eyes.replace(/region_id.*\n/, ''), 'id'], ['a number as region_id', eyes.replace('"r-1"', '12'), 'id'],
    ['a quotation mark missing', eyes.replace('.jpg]]"', '.jpg]]'), 'properties'], ['a property twice', eyes.replace('shape:', 'shape: "rect 0 0 1 1"\nshape:'), 'properties'],
    ['a fence missing', eyes.replace('\n---\n```', '\n```'), 'properties'], ['no quotation marks round the link', eyes.replace('"[[pic.jpg]]"', '[[pic.jpg]]'), 'link'],
    ['no image', eyes.replace(/image: .*\n/, ''), 'link'], ['a note as image', eyes.replace('pic.jpg', 'Essay'), 'link'],
  ])('finds a note with %s', async (_what, text, fault) => {
    const { plan } = await broken({ [path]: text, 'Essay.md': 'Words.' });
    expect(plan.cards.map((card) => [card.fault, card.regions[0].notePath])).toEqual([[fault, path]]);
  });

  it('leaves other people’s notes alone, and reads only the few that Obsidian could not', async () => {
    const { plan, app } = await broken({ 'a.md': '---\nimage: "[[pic.jpg]]"\nshape: round\n---\n', 'b.md': '---\ntitle: a: b\n---\n', 'c.md': '---\nA rule above.', 'd.md': 'About `region_id`.', 'e.md': '---\nregion_id: ""\n---\n' });
    expect(plan.cards).toEqual([]);
    expect(app.vault.cachedRead.mock.calls.map(([file]) => file.path)).toEqual(['b.md', 'c.md']);
  });

  it('finds a note with a dot before its name, but not a hidden copy of a note that is there', async () => {
    const fake = fakeApp({ [path]: eyes }); fake.hidden['Regions/.5 mm.md'] = eyes.replace('r-1', 'r-2'); fake.hidden['Regions/._Eyes.md'] = eyes; fake.hidden['Regions/.plan.md'] = 'Mine.';
    const store = new RegionStore(fake.app as never, () => 'Regions'); await store.load(); await store.findHidden();
    expect(store.brokenRegions()).toMatchObject([{ fault: 'hidden', notePath: 'Regions/.5 mm.md', imagePath: 'Media/pic.jpg' }]);
  });

  it('protects the image of a region that cannot be shown', async () => {
    const { store } = await broken({ [path]: eyes.replace('rect 0.1', 'rect x') });
    expect(store.imagePaths().paths).toEqual(['Media/pic.jpg']);
  });
});

describe('repairing', () => {
  it('leads the regions of a moved image to it, and changes only the path in the link', async () => {
    const { plan, files, take, reread, store, history } = await broken({ [path]: kept }, MOVED, { 'Archive/pic.jpg': 777 }, index(777));
    const [first] = await plan.proposals(plan.cards[0]);
    expect(first).toMatchObject({ image: 'Archive/pic.jpg', isSure: false, outlines: [{ x: 0.1 }] });
    expect((await take(first)).changes).toHaveLength(1);
    expect(files.get(path)).toBe(kept.replace('Media/pic.jpg', 'Archive/pic.jpg'));
    await reread(); expect(store.brokenRegions()).toEqual([]); expect(store.getRegion('r-1')?.source.path).toBe('Archive/pic.jpg');
    expect((await history.undo())?.message).toBe('Undid the repair of 1.'); expect(files.get(path)).toBe(kept);
    await history.redo(); expect(files.get(path)).toContain('Archive/pic.jpg');
  });

  it('still knows where the image was after the repair is undone', async () => {
    const { plan, take, reread, history, store, app } = await broken({ [path]: eyes }, ['Archive/new.jpg'], { 'Archive/new.jpg': 777 }, index(777));
    await take((await plan.proposals(plan.cards[0]))[0]); await reread(); expect(store.brokenRegions()).toEqual([]); await history.undo(); await reread();
    const again = new RepairPlan(app as never, store); expect(again.cards[0].key).toBe(plan.cards[0].key); expect(await again.proposals(again.cards[0])).toMatchObject([{ image: 'Archive/new.jpg' }]);
  });

  it('finds an image with a new name by its size, and does not call that sure', async () => {
    const { plan } = await broken({ [path]: kept }, ['Media/new.jpg', 'Media/other.jpg'], { 'Media/new.jpg': 777, 'Media/other.jpg': 5 }, index(777));
    expect(await plan.proposals(plan.cards[0])).toMatchObject([{ image: 'Media/new.jpg', isSure: false, why: expect.stringMatching(/same size/) }]); expect(plan.sure()).toEqual([]);
  });

  it.each([
    ['two images have the name', ['A/pic.jpg', 'B/pic.jpg'], {}, undefined], ['the file is another one', ['A/pic.jpg'], { 'A/pic.jpg': 5 }, index(777)],
  ])('is not sure when %s', async (_what, images, sizes, last) => {
    const { plan } = await broken({ [path]: kept }, images, sizes, last);
    expect((await plan.proposals(plan.cards[0])).map(({ image }) => image)).toEqual(images); expect(plan.sure()).toEqual([]);
  });

  it('is not sure of an image that has regions of its own', async () => {
    const { plan } = await broken({ [path]: kept, 'Regions/Lips.md': kept.replace('r-1', 'r-2').replace('Media/pic', 'Archive/pic') }, MOVED);
    expect(plan.sure()).toEqual([]); expect((await plan.proposals(plan.cards[0]))[0].why).toContain('1 other region is already on it');
  });

  it('refuses a note that changed since it was shown, and still repairs the others', async () => {
    const lips = kept.replace('r-1', 'r-2'), { plan, files, take, history } = await broken({ [path]: kept, 'Regions/Lips.md': lips }, MOVED);
    const [first] = await plan.proposals(plan.cards[0]), mine = kept.replace('Media/pic.jpg', 'Media/mine.jpg');
    files.set(path, mine);
    expect(await take(first)).toMatchObject({ changes: [{}], refused: ['its image property was changed somewhere else'] });
    expect(files.get(path)).toBe(mine); expect(files.get('Regions/Lips.md')).toContain('Archive/pic.jpg');
    // Undo leaves what was changed after the repair, and keeps words added to the text.
    files.set('Regions/Lips.md', `${files.get('Regions/Lips.md')}More.`); await history.undo(); expect(files.get('Regions/Lips.md')).toBe(`${lips}More.`);
  });

  it('proposes a shape from what is written, from what it was, and the whole image', async () => {
    const text = kept.replace('rect 0.1 0.2 0.3 0.4"', 'rect 0.1, 0.2, 0.35, 0.4" # nose'), { plan, files, take, history } = await broken({ [path]: text }, undefined, {}, index());
    const proposals = await plan.proposals(plan.cards[0]);
    expect(proposals.map(({ outlines: [o] }) => o.type === 'rect' && o.width)).toEqual([0.35, 0.3, 1]);
    await take(proposals[1]); expect(files.get(path)).toBe(kept.replace('0.4"', '0.4" # nose')); await history.undo(); expect(files.get(path)).toBe(text);
  });

  it.each([
    ['rect 0.9 0.9 0.2 0.2', 'rect 0.9 0.9 0.1 0.1'], ['Rect 0,1 0,2 0,3 0,4', 'rect 0.1 0.2 0.3 0.4'], ['0.1 0.2 0.3 0.4', 'rect 0.1 0.2 0.3 0.4'], ['rect 100 200 300 400', undefined], ['circle', undefined], ['', undefined],
    ['polygon 0 0 1 0 1 1', 'polygon 0,0 1,0 1,1'], ['polygon 0,0 1,0', undefined], ['rect 1 2 3', undefined],
  ])('reads “%s” as %s', (text, shape) => { expect(shapesNear(text)[0]?.shape).toBe(shape); });

  it('does not say “the same numbers” of a shape it had to cut', () => {
    expect(shapesNear('rect 0.9 0.9 0.2 0.2')).toEqual([{ shape: 'rect 0.9 0.9 0.1 0.1', why: 'It is the part of the shape that is inside the image.' }]);
    expect(shapesNear('rect -0.1 0 0.2 0.2')[0]).toMatchObject({ shape: 'rect 0 0 0.1 0.2', why: expect.stringMatching(/part/) }); expect(shapesNear('0.7 0.1 0.3 0.1')[0].why).toMatch(/same numbers/);
  });

  it('writes a missing region_id as the last property, the old one when it is free', async () => {
    const text = kept.replace(/region_id.*\n/, 'also:\n  - x\nmore:\n  - x\n'), { plan, files, take, history } = await broken({ [path]: text }, undefined, {}, index());
    await take((await plan.proposals(plan.cards[0]))[0]); expect(files.get(path)).toBe(text.replace('  - x\n---', '  - x\nregion_id: "r-1"\n---')); await history.undo(); expect(files.get(path)).toBe(text);
    const taken = await broken({ [path]: text, 'Regions/Lips.md': eyes }, undefined, {}, index());
    await taken.take((await taken.plan.proposals(taken.plan.cards[0]))[0]); expect(taken.files.get(path)).toMatch(/region_id: "r-(?!1")/);
  });

  it.each([
    ['a quotation mark missing', eyes.replace('.jpg]]"', '.jpg]]'), eyes],
    ['a colon in a value', eyes.replace('shape:', 'about: he said: yes # no\nshape:'), eyes.replace('shape:', 'about: "he said: yes" # no\nshape:')],
    ['a fence missing', eyes.replace('\n---\n```', '\n```'), eyes],
  ])('makes the properties readable with %s', async (_what, text, expected) => {
    for (const eol of ['\n', '\r\n']) {
      const note = text.replace(/\n/g, eol), { plan, files, take, history } = await broken({ [path]: note }, undefined, {}, index());
      const [first] = await plan.proposals(plan.cards[0]);
      await take(first); expect(files.get(path)).toBe(expected.replace(/\n/g, eol)); await history.undo(); expect(files.get(path)).toBe(note);
    }
  });

  it('offers both versions when a sync left two, and chooses neither', async () => {
    const [a, b] = ['rect 0 0 0.5 0.5', 'rect 0.1 0.2 0.3 0.4'], twice = eyes.replace('shape:', `shape: "${a}"\nshape:`), marked = eyes.replace(/shape: .*/, `<<<<<<< HEAD\nshape: "${a}"\n=======\nshape: "${b}"\n>>>>>>> other`);
    for (const text of [twice, marked]) {
      const { plan, files, take } = await broken({ [path]: text }), proposals = await plan.proposals(plan.cards[0]);
      expect(proposals.map(({ isSure, outlines: [o] }) => [isSure, o.type === 'rect' && o.width])).toEqual([[false, 0.5], [false, 0.3]]);
      await take(proposals[1]); expect(files.get(path)).toBe(eyes);
    }
  });

  it('proposes nothing for what only the owner can say', async () => {
    const { plan } = await broken({ [path]: eyes.replace('region_id', '\tregion_id: {\nregion_id') });
    expect(plan.cards[0].fault).toBe('properties'); expect(await plan.proposals(plan.cards[0])).toEqual([]);
  });

  it('shows a hidden note under a name that works, and hides it again on undo', async () => {
    const fake = fakeApp({ 'Regions/0.5 mm.md': eyes }); fake.hidden['Regions/.5 mm.md'] = eyes.replace('r-1', 'r-2');
    const store = new RegionStore(fake.app as never, () => 'Regions'), history = new RegionHistory(store, () => 0); await store.load(); await store.findHidden();
    await history.repair(() => 'new name', [() => store.showHidden('Regions/.5 mm.md')]);
    expect(fake.files.get('Regions/0.5 mm 1.md')).toBe(eyes.replace('r-1', 'r-2')); expect(await store.findHidden()).toBe(true); expect(store.brokenRegions()).toEqual([]);
    await history.undo(); expect(fake.hidden['Regions/.5 mm.md']).toBeDefined();
  });
});

describe('what a repair must never do', () => {
  const lost = (link: string) => kept.replace('Media/pic.jpg', link);

  it.each([
    ['a name alone', ['B/pic.jpg'], { 'B/pic.jpg': 5 }, undefined, 'Trip/pic.jpg'], ['a size alone', ['B/new.jpg'], { 'B/new.jpg': 777 }, index(777), 'Media/pic.jpg'],
    ['the image it had before, when the owner has changed the link', ['Media/pic.jpg'], { 'Media/pic.jpg': 777 }, index(777), 'new scan.jpg'],
  ])('takes %s only when the owner looked', async (_what, images, sizes, last, link) => {
    const { plan } = await broken({ [path]: lost(link) }, images, sizes, last), [first] = await plan.proposals(plan.cards[0]);
    expect(first).toMatchObject({ image: images[0], isSure: false }); expect(first.why).not.toMatch(/probably/); expect(plan.sure()).toEqual([]);
  });

  it('takes an image together with other repairs, because the same name and size do not prove the same picture', async () => {
    const { plan } = await broken({ [path]: kept }, ['B/pic.jpg'], { 'B/pic.jpg': 777 }, index(777)), [first] = await plan.proposals(plan.cards[0]);
    expect(first.why).toMatch(/same size.*Look/); expect(plan.sure()).toEqual([]);
  });

  it.each([['[[a,b.jpg]]', 'Media/a,b.jpg'], ['[[a, b.jpg]]', 'Media/a, b.jpg']])('takes the wrong one of two images for %s', async (link, image) => {
    const { plan, take, files } = await broken({ [path]: eyes.replace('"[[pic.jpg]]"', link) }, ['Media/a, b.jpg', 'Media/a,b.jpg']), proposals = await plan.proposals(plan.cards[0]);
    expect(plan.sure()).toEqual([]); expect(proposals.map((proposal) => proposal.image)).toEqual([image]); await take(proposals[0]); expect(files.get(path)).toContain(`image: "${link}"`);
  });

  it('writes a region_id with others into a note that is not whole', async () => {
    const { plan } = await broken({ [path]: eyes.replace(/region_id.*\n/, '').replace('rect 0.1', 'rect 7') });
    expect(plan.cards).toMatchObject([{ fault: 'id' }]); expect(plan.sure()).toEqual([]);
  });

  const own = (...lines: string[]) => eyes.replace('shape:', `${lines.join('\n')}\nshape:`);
  it.each([
    ['a link with # in it', eyes.replace('"[[pic.jpg]]"', '[[img #1.jpg]]'), [{ image: '[[img #1.jpg]]' }]],
    ['quotation marks in a value', own('title: "Eyes" by X'), [{ title: '"Eyes" by X' }]], ['a first apostrophe', own("title: 'Tis the season"), [{ title: "'Tis the season" }]],
    ['a list that is there twice', own('aliases:', '  - Ann', 'tags:', '  - one', '# mine', 'tags:', '  - two'), [{ aliases: ['Ann'], tags: ['one'] }, { aliases: ['Ann'], tags: ['two'] }]],
    ['a text over lines that is there twice', own('title: Portrait', 'note: first', '  more', 'note: second'), [{ title: 'Portrait', note: 'first more' }, { title: 'Portrait', note: 'second' }]],
    ['three versions from a merge', eyes.replace(/shape: .*/, '<<<<<<< HEAD\nshape: "rect 0 0 0.5 0.5"\n||||||| base\nshape: "rect 0 0 1 1"\n=======\nshape: "rect 0.1 0.2 0.3 0.4"\n>>>>>>> other'), [{ shape: 'rect 0 0 0.5 0.5' }, { shape: 'rect 0.1 0.2 0.3 0.4' }]],
    ['a comment that can be part of the value', own('title: "Eyes" by X #1'), []], ['a list without its end', own('tags: [a, b'), []], ['two faults', own('a: b: c', 'title: "x" y'), []], ['a line that is no property', own('just words'), []],
    ['words between the properties and the block', eyes.replace('\n---\n```', '\n\nCaption: mine\n```'), []],
  ])('changes another value, with %s', async (_what, text, values) => {
    const { plan, files, take, history } = await broken({ [path]: text }), proposals = await plan.proposals(plan.cards[0]);
    expect(proposals).toHaveLength(values.length);
    for (const [index, proposal] of proposals.entries()) {
      await take(proposal);
      expect(parse(files.get(path)!.split('---')[1])).toEqual({ image: '[[pic.jpg]]', shape: 'rect 0.1 0.2 0.3 0.4', region_id: 'r-1', ...values[index] });
      if (text.includes('# mine')) expect(files.get(path)).toContain('# mine');
      await history.undo(); expect(files.get(path)).toBe(text);
    }
  });

  it('makes up the properties of a note that lost them', async () => {
    const { plan } = await broken({ [path]: eyes.slice(eyes.indexOf('```')) }, undefined, {}, index());
    expect(plan.cards).toMatchObject([{ fault: 'properties', reason: expect.stringMatching(/gone.*File recovery: Open local history/) }]); expect(await plan.proposals(plan.cards[0])).toEqual([]);
  });

  it.each([
    ['region_id: 007', 'region_id: "007"'], ['region_id: true # no', 'region_id: "true" # no'], ['region_id: null', undefined],
  ])('throws away an id: %s', async (line, expected) => {
    const { plan, files, take } = await broken({ [path]: eyes.replace('region_id: "r-1"', line) });
    expect((await take((await plan.proposals(plan.cards[0]))[0])).refused).toEqual([]);
    expect(files.get(path)).toMatch(expected ? expected : /region_id: "?r-\w/);
  });

  it.each([
    ['a number as shape', eyes.replace(/shape: .*/, 'shape: 0.50')], ['spaces in a link', eyes.replace('"[[pic.jpg]]"', '[[ pic.jpg ]]')], ['a comma in a link', eyes.replace('"[[pic.jpg]]"', '[[a,b.jpg]]')],
    ['mixed line ends', eyes.replace(/region_id.*\n/, 'tags:\n- a\naliases:\n- a\r\n')],
  ])('refuses without a cause: %s', async (_what, text) => {
    const { plan, files, take, reread, store, history } = await broken({ [path]: text }, ['Media/pic.jpg', 'Media/a,b.jpg']);
    expect((await take((await plan.proposals(plan.cards[0]))[0])).refused).toEqual([]); await reread(); expect(store.brokenRegions()).toEqual([]);
    await history.undo(); expect(files.get(path)).toBe(text);
  });

  it('proposes what it cannot write', async () => {
    for (const shape of ['shape: &s "rect 7 7 7 7"\nother: *s', 'shape: >-\n  rect 7 7\n  7 7']) { const { plan } = await broken({ [path]: eyes.replace(/shape: .*/, shape) }); expect(plan.cards[0].fault).toBe('shape'); expect(await plan.proposals(plan.cards[0])).toEqual([]); }
  });

  it('blames the name of an image that is gone', async () => {
    const { plan, take, removeImage } = await broken({ [path]: lost('x.jpg') }), chosen = plan.chosen(plan.cards[0], 'Media/other.jpg');
    removeImage('Media/other.jpg'); expect((await take(chosen)).refused[0]).toMatch(/not in the vault any more/);
  });
});

describe('another image with the name of one that is gone', () => {
  const short = () => broken({ [path]: eyes }, ['A/pic.jpg', 'B/pic.jpg'], { 'A/pic.jpg': 777, 'B/pic.jpg': 5 });
  it('does not take the regions without a word, and takes them when the owner says so', async () => {
    const { store, removeImage, reread, app, take, files, history } = await short();
    removeImage('A/pic.jpg'); await reread();
    expect(store.regionsForImage('B/pic.jpg')).toEqual([]); expect(store.brokenRegions()).toMatchObject([{ fault: 'image', imagePath: 'A/pic.jpg', problem: expect.stringContaining('B/pic.jpg') }]);
    const again = new RegionStore(app as never, () => 'Regions'); await again.load(store.indexText()); expect(again.brokenRegions()).toHaveLength(1);
    const plan = new RepairPlan(app as never, store), [first] = await plan.proposals(plan.cards[0]);
    expect(plan.sure()).toEqual([]); expect(first).toMatchObject({ image: 'B/pic.jpg' }); expect(plan.cards[0].reason).toContain('another image with that name, “B/pic.jpg”');
    await take(first, plan.cards[0]); expect(files.get(path)).toContain('[[B/pic.jpg]]'); await reread(); expect(store.brokenRegions()).toEqual([]); expect(store.getRegion('r-1')?.source.path).toBe('B/pic.jpg');
    await history.undo(); expect(files.get(path)).toBe(eyes); await reread(); expect(store.brokenRegions()).toMatchObject([{ imagePath: 'A/pic.jpg', takenBy: 'B/pic.jpg' }]);
    await history.redo(); await reread(); expect(store.brokenRegions()).toEqual([]);
  });
  it('is told too when the other image comes first, and the old one is still there', async () => {
    const { store, reread, app, images, take, files, file } = await broken({ [path]: eyes }, ['A/pic.jpg'], { 'A/pic.jpg': 777, 'pic.jpg': 5 });
    images.unshift('pic.jpg'); await store.linksResolved(file(path) as never); await reread();
    expect(store.brokenRegions()).toMatchObject([{ imagePath: 'A/pic.jpg', takenBy: 'pic.jpg' }]);
    const plan = new RepairPlan(app as never, store), proposals = await plan.proposals(plan.cards[0]);
    expect(plan.cards[0].title).not.toContain('missing'); expect(proposals.map(({ image }) => image)).toEqual(['A/pic.jpg', 'pic.jpg']); expect(plan.sure()).toEqual([]);
    await take(proposals[0], plan.cards[0]); expect(files.get(path)).toContain('[[A/pic.jpg]]'); await reread(); expect(store.getRegion('r-1')?.source.path).toBe('A/pic.jpg');
  });
  it('waits for the whole file: a size that was read too early heals', async () => {
    const { store, removeImage, images, file, reread } = await broken({ [path]: eyes }, ['A/pic.jpg'], { 'A/pic.jpg': 777, 'B/pic.jpg': 5 });
    removeImage('A/pic.jpg'); images.push('B/pic.jpg'); await reread(); expect(store.brokenRegions()).toHaveLength(1);
    file('B/pic.jpg').stat.size = 777; expect(await store.imageChanged('B/pic.jpg')).toBe(true); expect(store.brokenRegions()).toEqual([]); expect(store.getRegion('r-1')?.source.path).toBe('B/pic.jpg');
    expect(await store.imageChanged('B/pic.jpg')).toBe(false);
  });
  it('is the same image when the size is the same, or when the owner wrote the link', async () => {
    const moved = await broken({ [path]: eyes }, ['A/pic.jpg', 'B/pic.jpg'], { 'A/pic.jpg': 777, 'B/pic.jpg': 777 }); moved.removeImage('A/pic.jpg'); await moved.reread(); expect(moved.store.brokenRegions()).toEqual([]);
    const { store, removeImage, reread, files } = await short(); files.set(path, eyes.replace('[[pic', '[[B/pic')); removeImage('A/pic.jpg'); await reread(); expect(store.brokenRegions()).toEqual([]);
  });
});

describe('a history with steps that half succeed', () => {
  it('keeps the notes that can still be undone, and does the rest', async () => {
    const fake = fakeApp({}), store = new RegionStore(fake.app as never, () => 'Regions'), history = new RegionHistory(store, () => 0), { hidden, files } = fake, dots = [1, 2, 3].map((n) => `Regions/.${n} mm.md`);
    for (const [n, dot] of dots.entries()) hidden[dot] = eyes.replace('r-1', `r-${n + 1}`);
    await store.load(); await history.repair((n) => `repair of ${n}`, dots.map((dot) => () => store.showHidden(dot)));
    hidden[dots[1]] = 'in the way';
    expect((await history.undo())?.message).toMatch(/^Undid the repair of 2\. 1 note was not changed.*try again/); expect(history.next('undo')).toBe('repair of 1');
    await expect(history.undo()).rejects.toThrow(/try again/); delete hidden[dots[1]];
    expect((await history.undo())?.message).toBe('Undid the repair of 1.'); expect(files.size).toBe(0); expect(history.next('undo')).toBeUndefined();
    await history.redo(); await history.redo(); expect(files.size).toBe(3);
  });

  it('takes one step when two lists ask at once', async () => {
    const lips = 'Regions/Lips.md', { history, store, files, plan, take } = await broken({ [path]: eyes.replace('rect 0.1', 'rect x'), [lips]: eyes.replace('r-1', 'r-2').replace('rect 0.1', 'rect y') });
    for (const card of plan.cards) await take((await plan.proposals(card)).at(-1)!, card);
    const last = plan.cards[1].regions[0].notePath, said = await Promise.all([history.undo(), history.undo()]);
    expect(said[0]).toEqual(said[1]); expect(files.get(last)).toMatch(/rect [xy]/); expect(history.next('undo')).toBe('repair of 1'); expect(store.brokenRegions()).toBeDefined();
    expect(files.get(plan.cards[0].regions[0].notePath)).toContain('rect 0 0 1 1');
  });
});

describe('what the index keeps for later', () => {
  it('holds what a broken note was, over two restarts, and nothing that Image Graph cannot pass over', async () => {
    const text = eyes.replace('rect 0.1', 'rect x'), first = await broken({ [path]: text }, undefined, { 'Media/pic.jpg': 777 }, index());
    const second = await broken({ [path]: text }, undefined, {}, first.store.indexText());
    expect(second.store.lastKnown(path)).toMatchObject({ id: 'r-1', image: 'Media/pic.jpg', geometry: { width: 0.3 } }); expect(JSON.parse(first.store.indexText())).toMatchObject({ version: 1, regions: [], connections: [], lastKnown: { images: { 'Media/pic.jpg': 777 } } });
    for (const bad of ['', 'null', '{', '{"regions":[{"notePath":1},null]}', '{"regions":{"a":1}}', '{"regions":7}', '{"regions":[],"lastKnown":{"regions":{"a":1},"images":[1],"links":[2]}}', '{"lastKnown":5}', '{"regions":[{"notePath":"Regions/Eyes.md","id":"r-1","source":{"path":"Media/pic.jpg"},"geometry":{"type":"rect"}}]}']) { const { plan } = await broken({ [path]: text }, undefined, {}, bad); expect((await plan.proposals(plan.cards[0])).at(-1)).toMatchObject({ outlines: [{ width: 1, height: 1 }] }); }
  });
});
