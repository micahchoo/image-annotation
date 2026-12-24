import { parseYaml } from 'obsidian';
import { blocksOf, headOf, lineWith, propertyLine, quoted, swapLines, yamlOf } from './note-properties';
import { CROP_LANGUAGE, P, propertyText } from './region-note';
import { Refused } from './store';

/** Whole lines of a note's properties, as they are and as they will be. */
export interface Lines { before: string; after: string }
type Properties = Record<string, unknown>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function parsed(lines: string): Properties | undefined {
  try { const value: unknown = parseYaml(lines); return value && typeof value === 'object' && !Array.isArray(value) ? value as Properties : undefined; } catch { return undefined; }
}
/** What the properties in a note's text hold. Undefined when they cannot be read. */
export const propertiesIn = (text: string): Properties | undefined => { const head = headOf(text); return head === undefined ? undefined : parsed(yamlOf(head)); };
const linesOf = (text: string, first: number, last: number) => text.split('\n').slice(first, last + 1).join('\n');

/**
 * What properties hold, when that is certain: each property, read alone from its own lines, has the
 * value that it has among the others. So no line slid into another property, and none is lost.
 */
function certain(yaml: string): Properties | undefined {
  const whole = parsed(yaml), blocks = blocksOf(yaml.split('\n'));
  if (!whole || !blocks || Object.keys(whole).length !== blocks.length) return undefined;
  return blocks.every(({ key, first, last }) => { const alone = parsed(linesOf(yaml, first, last)); return !!alone && key in whole && same(alone, { [key]: whole[key] }); }) ? whole : undefined;
}

/**
 * The lines that set one property to a new value, or add it as the last. Refuses unless the property
 * still holds `expected`, and unless every other property keeps its value.
 */
export function setProperty(text: string, key: string, expected: string, value: (written: string) => string): Lines {
  const head = headOf(text), had = head === undefined ? undefined : parsed(yamlOf(head)), found = propertyLine(text, key);
  if (!head || !had || propertyText(had[key]) !== expected) throw new Refused(`its ${key} property was changed somewhere else`);
  const unsafe = new Refused(`its ${key} property is written in a way that the plugin cannot change safely. Open the note and correct it there`);
  if (found === 'unusual') throw unsafe;
  const next = value(found === 'absent' || !expected ? '' : found.value);
  const isRight = (lines: Lines) => { const now = parsed(yamlOf(headOf(swapLines(text, lines.before, lines.after)?.text ?? '') ?? '')); return now && now[key] === next && same({ ...now, [key]: 0 }, { ...had, [key]: 0 }); };
  if (found !== 'absent') {
    const lines = { before: found.line, after: lineWith(found.line, next) };
    if (isRight(lines)) return lines;
    throw unsafe;
  }
  const all = yamlOf(head).split(/\r?\n/);
  // The last line alone can stand there twice, such as an item of two lists.
  for (let from = all.length - 1; from >= 0; from--) {
    const before = all.slice(from).join('\n'), lines = { before, after: `${before}\n${key}: ${JSON.stringify(next)}` };
    if (isRight(lines)) return lines;
  }
  throw unsafe;
}

export interface PropertyRepair extends Lines { why: string }

/**
 * The changes that make unreadable properties readable. Each one is proved: every other property
 * has the value that its own lines say. Empty when that cannot be proved, or when it is not clear
 * what was meant. More than one means that the owner must choose.
 */
export function propertyRepairs(text: string): PropertyRepair[] {
  const flat = text.replace(/\r\n/g, '\n').replace(/^\uFEFF/, ''), all = flat.split('\n'), block = all.findIndex((line) => line.startsWith(`\`\`\`${CROP_LANGUAGE}`));
  const end = all.findIndex((line, index) => index > 0 && line.trimEnd() === '---');
  if (all[0].trimEnd() !== '---') return [];
  if (end < 0 || (block > 0 && end > block)) {
    let last = block - 1;
    while (last > 0 && !all[last].trim()) last--;
    const rows = all.slice(1, last + 1);
    if (block < 0 || !rows.length || !rows.every((line) => line.trim()) || !certain(rows.join('\n'))) return [];
    // The last line alone can stand there twice.
    for (let from = last; from > 0; from--) {
      const before = all.slice(from, last + 1).join('\n'), after = `${before}\n---`;
      if (swapLines(text, before, after)) return [{ before, after, why: 'It adds the line “---” that ends the properties.' }];
    }
    return [];
  }
  const rows = all.slice(1, end), yaml = rows.join('\n');
  /** The properties with rows `from` to `to` replaced, when the result is certain. */
  const tried = (from: number, to: number, by: string[], why: string) => { const values = certain([...rows.slice(0, from), ...by, ...rows.slice(to + 1)].join('\n')); return values && { values, repair: { before: rows.slice(from, to + 1).join('\n'), after: by.join('\n'), why } }; };

  const marks = rows.flatMap((line, index) => (/^(<{7}|\|{7}|={7}|>{7})(?!\S)/.test(line) ? [{ mark: line[0], index }] : [])), signs = marks.map(({ mark }) => mark).join('');
  if (signs === '<=>' || signs === '<|=>') {
    const [open, second, close] = [marks[0].index, marks.at(-2)!.index, marks.at(-1)!.index];
    const sides = [rows.slice(open + 1, marks[1].index), rows.slice(second + 1, close)];
    // A side with nothing in it is a deletion. The lines beside it are then needed, to have a line to change.
    if (sides.some((side) => !side.length)) return [];
    const both = sides.map((side, index) => tried(open, close, side, `It keeps the ${index ? 'second' : 'first'} of the two versions that a merge left in the note.`));
    return both.every((side) => side !== undefined) ? both.map(({ repair }) => repair) : [];
  }

  const blocks = blocksOf(rows);
  if (!blocks) return [];
  const twice = blocks.filter(({ key }) => blocks.filter((other) => other.key === key).length > 1);
  if (twice.length) {
    if (twice.length !== 2 || twice[0].key !== twice[1].key) return [];
    const [a, b] = twice, only = `“${a.key}” is there twice.`, between = rows.slice(a.last + 1, b.first), [first, second] = [rows.slice(a.first, a.last + 1), rows.slice(b.first, b.last + 1)];
    const both = [tried(a.first, b.last, [...first, ...between], `${only} This keeps the first.`), tried(a.first, b.last, [...between, ...second], `${only} This keeps the second.`)];
    if (!both.every((side) => side !== undefined)) return [];
    return same(both[0].values, both[1].values) ? [{ ...both[0].repair, why: `${only} Both are the same.` }] : both.map(({ repair }) => repair);
  }
  const unread = blocks.filter(({ first, last }) => !parsed(linesOf(yaml, first, last)));
  if (unread.length !== 1 || unread[0].first !== unread[0].last) return [];
  const [{ key, first }] = unread, isOurs = ([P.id, P.image, P.shape] as string[]).includes(key), after = quoted(rows[first], isOurs), repaired = after && tried(first, first, [after], 'It puts quotation marks around the value.');
  return repaired ? [repaired.repair] : [];
}
