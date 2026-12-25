import { describe, expect, it } from 'vitest';
import { shortNamesOf, browse, limitsIn, linesIn, stepOn, wallOf, withLimit, type Entry, type Wish } from '../src/browse-list';

const entry = (title: string, more: Partial<Entry> = {}): Entry => ({ notePath: `Regions/${title}.md`, id: `r-${title}`, title, image: 'Scans/page 1.jpg', tags: [], ...more });
const texts: Record<string, string> = { 'Regions/Untitled.md': 'What he holds is the left hand of the pilot, seen from the side of the harbour wall.' };
const find = (entries: Entry[], wish: Partial<Wish>) => browse(entries, { words: '', order: 'new', limits: [], ...wish }, (path) => texts[path] ?? '');
const names = (entries: Entry[], wish: Partial<Wish>) => find(entries, wish).flatMap(({ found }) => found.map(({ entry: { title } }) => title));

describe('the order of the wall', () => {
  const all = [entry('Eye', { id: 'r-m3' }), entry('Lip', { id: 'r-m1' }), entry('Ear', { id: 'r-m2', image: 'Scans/page 10.jpg' }), entry('Nose', { id: 'r-m4', image: 'Other/page 2.jpg' }), entry('Lost', { id: 'r-m5', image: undefined, fault: 'link' })];
  it('begins with the newest', () => { expect(names(all, {})).toEqual(['Lost', 'Nose', 'Eye', 'Ear', 'Lip']); });
  it('groups by image, with page 2 before page 10, the oldest region first, and those without an image last', () => {
    expect(find(all, { order: 'image' }).map(({ title, found }) => [title, ...found.map(({ entry: { title } }) => title)])).toEqual([['page 1', 'Lip', 'Eye'], ['page 2', 'Nose'], ['page 10', 'Ear'], ['The image is not known', 'Lost']]);
  });
  it('keeps two images with one name apart', () => { expect(find([entry('A', { image: 'X/a.png' }), entry('B', { image: 'Y/a.png' })], { order: 'image' }).map(({ of }) => of)).toEqual(['X/a.png', 'Y/a.png']); });
  it('groups by source note', () => { expect(find([entry('A', { article: 'Day 2.md' }), entry('B'), entry('C', { article: 'Day 1.md' })], { order: 'note' }).map(({ title }) => title)).toEqual(['Day 1', 'Day 2', 'No source note']); });
});

describe('words', () => {
  const all = [entry('Hand', { id: 'r-1' }), entry('Boat', { id: 'r-2', image: 'Hands/scan.jpg' }), entry('Untitled', { id: 'r-3' }), entry('Leaf', { id: 'r-4', tags: ['#body/hand'] }), entry('Key', { id: 'r-5' })];
  it('are found in the name, the image, the note, the tags and the text, the name first', () => { expect(names(all, { words: 'hand' })).toEqual(['Hand', 'Leaf', 'Boat', 'Untitled']); });
  it('put the region first that has just this name, then those with the words side by side', () => { expect(names([entry('Key 1', { id: 'r-1' }), entry('Key 12', { id: 'r-5' }), entry('1 old key', { id: 'r-9' })], { words: 'key 1' })).toEqual(['Key 1', 'Key 12', '1 old key']); });
  it('must all be there, each in any place', () => { expect(names(all, { words: ' PILOT  unt ' })).toEqual(['Untitled']); expect(names(all, { words: 'hand xyz' })).toEqual([]); });
  it('show where they stand when only the text holds them', () => { const [{ found }] = find(all, { words: 'pilot' }); expect(found[0].says).toMatch(/^….*pilot/); expect(find(all, { words: 'boat' })[0].found[0]).not.toHaveProperty('says'); });
  it('find an accent in both of its forms', () => { expect(names([entry('Ha\u0308nde')], { words: 'H\u00e4nde' })).toHaveLength(1); });
});

it('finds a name without its accents, also the capital İ, and shows the right place in a text', () => {
  expect(names([entry('İstanbul'), entry('Hände')], { words: 'istanbul' })).toEqual(['İstanbul']); expect(names([entry('İstanbul')], { words: 'ISTANBUL' })).toEqual(['İstanbul']); expect(names([entry('Hände')], { words: 'hande' })).toEqual(['Hände']); expect(names([entry('हिन्दी'), entry('हन्दी')], { words: 'हिन्दी' })).toEqual(['हिन्दी']);
  texts['Regions/Long.md'] = `${'İİ a\u0308 '.repeat(12)}the harbour wall`; expect(find([entry('Long')], { words: 'harbour' })[0].found[0].says).toMatch(/^….*harbour wall$/);
});

describe('limits', () => {
  const all = [entry('A', { tags: ['#body/hand'], article: 'Day.md' }), entry('B', { tags: ['#body'] }), entry('C', { tags: ['#bodyguard'], image: 'x.png' })];
  it('take a tag with the tags under it, and no other that begins like it', () => { expect(names(all, { limits: [{ kind: 'tag', value: '#body' }] })).toEqual(['B', 'A']); });
  it('add up, but a second image takes the place of the first', () => {
    const one = withLimit([{ kind: 'tag', value: '#body' }], { kind: 'image', value: 'x.png' }); expect(names(all, { limits: one })).toEqual([]);
    expect(withLimit(one, { kind: 'image', value: 'y.png' })).toEqual([{ kind: 'tag', value: '#body' }, { kind: 'image', value: 'y.png' }]);
  });
  it('tell two images with one name apart, and tags are compared with their accents', () => {
    const [{ found }] = find([entry('A', { image: '1911/page.jpg', article: 'Day.md' }), entry('B', { image: '1912/page.jpg', article: 'Old/Day.md' }), entry('C', { image: 'other.jpg' })], {}); expect(limitsIn(found).map(({ name }) => name)).toEqual(['other', '1911/page.jpg', '1912/page.jpg', 'Day', 'Old/Day']);
    expect(names([entry('A', { tags: ['#caf\u00e9'] }), entry('B', { tags: ['#cafe'] })], { limits: [{ kind: 'tag', value: '#cafe' }] })).toEqual(['B']);
  });
  it('are offered with what they leave, and not when they would leave everything', () => {
    const [{ found }] = find(all, {}); expect(limitsIn(found).map(({ limit, count }) => `${limit.value} ${count}`)).toEqual(['#body 2', '#body/hand 1', '#bodyguard 1', 'Scans/page 1.jpg 2', 'x.png 1', 'Day.md 1']);
  });
});

describe('the lines of the wall', () => {
  const groups = find([...Array(7)].map((_, at) => entry(`P${at}`, { image: at < 5 ? 'a.png' : 'b.png' })), { order: 'image' }), wall = wallOf(groups, 3, { row: 100, heading: 30 });
  it('hold each region once, in order', () => { expect(wall.lines.map(({ top, first, found }) => [top, first, found?.length ?? 0])).toEqual([[0, 0, 0], [30, 0, 3], [130, 3, 2], [230, 5, 0], [260, 5, 2]]); expect([wall.height, wall.count]).toEqual([360, 7]); });
  it('gives those in view', () => { expect(linesIn(wall, 0, 90)).toEqual([0, 2]); expect(linesIn(wall, 129, 231)).toEqual([1, 4]); expect(linesIn(wall, 5000, 6000)).toEqual([4, 5]); expect(linesIn(wallOf([], 3, { row: 1, heading: 1 }), 0, 9)).toEqual([0, 0]); });
  it('goes on by keys: to the side through all, up and down in the column, over a heading', () => {
    expect(stepOn(wall, 2, 'right')).toBe(3); expect(stepOn(wall, 6, 'right')).toBe(6); expect(stepOn(wall, 0, 'left')).toBe(0);
    expect(stepOn(wall, 2, 'down')).toBe(4); expect(stepOn(wall, 3, 'down')).toBe(5); expect(stepOn(wall, 6, 'up')).toBe(4); expect(stepOn(wall, 1, 'up')).toBe(1); expect(stepOn(wall, 1, 'down', 9)).toBe(6);
  });
});

it('calls files with one name by the shortest end of the path that tells them apart', () => {
  const names = shortNamesOf(['C/1201/page.jpg', 'C/1208/page.jpg', 'D/1208/page.jpg', 'eyes.png', 'page.png', 'eyes.png']);
  expect([...names.values()]).toEqual(['C/1201/page.jpg'.slice(2, -4), 'C/1208/page', 'D/1208/page', 'page.png', 'eyes']); expect([...shortNamesOf(['a.jpg', 'a.png']).values()]).toEqual(['a.jpg', 'a.png']);
});
