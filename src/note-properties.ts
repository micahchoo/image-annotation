/** A property that stands on one line of a note: the whole line, and the value it holds. */
export interface PropertyLine { line: string; value: string }

const HEAD = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)??---[ \t]*(?=\r?\n|$)/;
/** The start of a note up to the end of its properties, both fences included. Undefined when there are none. */
export const headOf = (text: string): string | undefined => HEAD.exec(text)?.[0];
/** The YAML between the fences. */
export const yamlOf = (head: string): string => head.replace(/^\uFEFF?---[ \t]*\r?\n/, '').replace(/(?:^|\r?\n)---[ \t]*$/, '');

/** A line cut at its parts: the key with its colon and spaces, the value as written, and the comment. Undefined when it is not `key: value`. */
function partsOf(line: string): { key: string; before: string; raw: string; after: string } | undefined {
  const start = /^(["']?)([^\s"':#][^"':#]*)\1[ \t]*:(?:[ \t]+|$)/.exec(line);
  if (!start) return undefined;
  const rest = line.slice(start[0].length);
  const raw = (/^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|\[\[[^[\]]*\]\])(?=[ \t]*$|[ \t]+#)/.exec(rest) ?? /^(?!["'#])\S(?:[^ \t]|[ \t]+(?!#|[ \t]|$))*/.exec(rest) ?? /^(?=#|$)/.exec(rest))?.[0];
  return raw === undefined ? undefined : { key: start[2], before: start[0], raw, after: rest.slice(raw.length) };
}

/**
 * One property of a note, read from its text. `absent` when the note does not have it, and
 * `unusual` when it is written so that only a YAML parser can tell what it holds: over more
 * lines, as a list, or twice.
 */
export function propertyLine(text: string, key: string): PropertyLine | 'absent' | 'unusual' {
  const head = headOf(text);
  if (!head) return 'absent';
  const lines = yamlOf(head).split(/\r?\n/), isKey = new RegExp(`^(["']?)${key}\\1[ \\t]*:(?=\\s|$)`), at = lines.findIndex((line) => isKey.test(line));
  if (at < 0) return 'absent';
  const line = lines[at], raw = partsOf(line)?.raw, next = lines.slice(at + 1).find((other) => other.trim());
  if (raw === undefined || lines.filter((other) => isKey.test(other)).length > 1 || (next && (/^[ \t]/.test(next) || (!raw && /^-(?=\s|$)/.test(next))))) return 'unusual';
  if (raw.startsWith("'")) return { line, value: raw.slice(1, -1).replace(/''/g, "'") };
  if (raw.startsWith('"')) { try { return { line, value: JSON.parse(raw) as string }; } catch { return 'unusual'; } }
  if (!raw.startsWith('[[') && /^[&*!|>{}[\]%@`,]|: /.test(raw)) return 'unusual';
  return { line, value: raw };
}

/** The same line with another value: its spaces, its quotes and its comment stay. A value that needs quotes gets them. */
export function lineWith(line: string, value: string): string {
  const parts = partsOf(line);
  if (!parts) throw new Error('This line is not a property.');
  const { raw, after } = parts, isWord = (text: string) => /^[a-z][\w .,+-]*[\w.]$/i.test(text) && !/^(true|false|null|yes|no|on|off)$/i.test(text), isPlain = isWord(raw) && isWord(value);
  const written = raw.startsWith("'") ? `'${value.replace(/'/g, "''")}'` : isPlain ? value : JSON.stringify(value);
  const gap = /[ \t]$/.test(parts.before) ? '' : ' ';
  return `${parts.before}${gap}${written}${after && !/^[ \t]/.test(after) ? ' ' : ''}${after}`;
}

/** A property and all its lines: the first and the last in the list they were read from. */
export interface Block { key: string; first: number; last: number }
const KEY = /^(["']?)(?!-[ \t])([^\s"'#][^"':]*?)\1[ \t]*:(?=[ \t]|$)/;
/**
 * The lines of properties sorted by the property they belong to: a list or a text over more lines
 * is one block with its key. Undefined when a line belongs to none, such as a mark that a merge left.
 * Comments and empty lines between two properties belong to neither.
 */
export function blocksOf(lines: string[]): Block[] | undefined {
  const blocks: Block[] = [];
  for (const [index, line] of lines.entries()) {
    const key = KEY.exec(line)?.[2], block = blocks.at(-1), isText = block && /:[ \t]+[|>][-+\d]*[ \t]*(#.*)?$/.test(lines[block.first]);
    if (key !== undefined) blocks.push({ key, first: index, last: index });
    else if (!line.trim() || (/^[ \t]*#/.test(line) && !(isText && /^[ \t]/.test(line)))) continue;
    else if (block && /^([ \t]|-(?=\s|$))/.test(line)) block.last = index;
    else return undefined;
  }
  return blocks;
}

/**
 * The value of a line that a parser cannot read, put in quotation marks with every character it
 * has. Undefined when it is not certain what the value is, such as where a comment begins.
 * `isOurs` is for a property whose values never have a quotation mark in them.
 */
export function quoted(line: string, isOurs: boolean): string | undefined {
  const start = KEY.exec(line)?.[0], rest = line.slice(start?.length).trim();
  if (!start || !rest) return undefined;
  const link = /^(["']?)(\[\[[^[\]]+\]\])(["']?)([ \t]+#.*)?$/.exec(rest);
  if (link && (isOurs || !(link[1] || link[3]))) return `${start} ${JSON.stringify(link[2])}${link[4] ?? ''}`;
  const [, plain, comment = ''] = /^(.*?)([ \t]+#.*)?$/.exec(rest)!;
  if (/^["']/.test(rest)) { if (!isOurs) return comment ? undefined : `${start} ${JSON.stringify(rest)}`; }
  else if (/^[[\]{}&*!|>?]/.test(rest)) return undefined;
  return `${start} ${JSON.stringify(isOurs ? plain.replace(/^["']|["']$/g, '') : plain)}${comment}`;
}

/** What a change of lines did: the whole new text, and the lines as the file held them and holds them now, line ends included. */
export interface Swapped { text: string; before: string; after: string }
/**
 * The note with `before`, one or more whole lines of its properties, replaced by `after`. No other
 * byte changes. Undefined when the properties do not hold those lines exactly once. Line ends of
 * either kind match; new lines get the kind that stands there. `asIs` writes `after` with its own.
 */
export function swapLines(text: string, before: string, after: string, asIs = false): Swapped | undefined {
  const limit = headOf(text)?.length ?? text.length, sought = before.split(/\r?\n/), rows: Array<{ line: string; eol: string; start: number }> = [];
  // The lines must begin in the properties. They can end after them, as when all the properties are written again.
  for (let start = 0, beyond = 0; beyond < sought.length; beyond += start < limit ? 0 : 1) {
    const at = text.indexOf('\n', start), isLast = at < 0, end = isLast ? text.length : at > start && text[at - 1] === '\r' ? at - 1 : at;
    const from = start === 0 && text.startsWith('\uFEFF') ? 1 : start;
    rows.push({ line: text.slice(from, end), eol: isLast ? '' : text.slice(end, at + 1), start: from });
    if (isLast) break;
    start = at + 1;
  }
  const found = rows.flatMap(({ start }, index) => (start < limit && sought.every((line, offset) => rows[index + offset]?.line === line) ? [index] : []));
  if (!before || found.length !== 1) return undefined;
  const last = rows[found[0] + sought.length - 1], { start, eol } = rows[found[0]], end = last.start + last.line.length;
  const written = asIs ? after : after.replace(/\r?\n/g, eol || rows[0].eol || '\n');
  return { text: text.slice(0, start) + written + text.slice(end), before: text.slice(start, end), after: written };
}
