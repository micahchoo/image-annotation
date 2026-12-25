import { CROP_LANGUAGE } from './region-note';

/**
 * The words of a note for a person who has no Obsidian. What the owner hid must not be read by that person. Obsidian cannot be asked: its
 * renderer loads the web addresses in a note and runs the code of other plugins. So this reader knows few forms, and knows them well. At
 * any other form it is not sure what is hidden, and gives no words at all. Judged by both views of a real Obsidian: replay/numbered/views.mjs.
 */
export interface Words { text: string; /** Why words are not there. unsure: all of them. code: blocks with a language. */ lacks?: Lack }
export type Lack = 'unsure' | 'code';

class Unsure extends Error {}
const unsure = (): never => { throw new Unsure(); };
export function readWords(markdown: string): Words {
  try { return new Reader(markdown).read(); } catch (error) { if (error instanceof Unsure) return { text: '', lacks: 'unsure' }; throw error; }
}

const COMMENT = /%%|<!--|-->/;
/** Signs that can mean something else than themselves. In a place that is code for one reader and text for another they decide. */
const SIGNS = /[`~$<>\\[\]!%^|*_=]/;
/** What makes a formula hide a part of itself, or run something. */
const FORMULA = /[%<`]|\\(?:[hv]?phantom|v?smash|def|g?let|newcommand|renewcommand|require|label|tag|style|class|cssId|href|bbox|unicode|color|textcolor|colorbox|hspace|kern|raise|lower|mathchoice|text|mbox)/;
/** Tags that hide nothing, when they have no attributes. */
const TAG = /^<\/?(?:b|i|u|s|em|strong|sub|sup|mark|kbd|small|del|ins|br)\s*\/?>/i;
const ITEM = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/, QUOTE = /^ {0,3}>/, RULE = /^(?:([-*_])[ \t]*)(?:\1[ \t]*){2,}$/, DELIMITER = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
/** How far a line stands in. A tab goes to the next fourth place. */
const indentOf = (line: string) => { let at = 0; for (const sign of line) { if (sign === ' ') at++; else if (sign === '\t') at += 4 - (at % 4); else break; } return at; };
const cellsOf = (row: string) => row.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').replace(/\\\|/g, '\uE001').split('|').map((cell) => cell.replace(/\uE001/g, '\\|'));

class Reader {
  private readonly lines: string[]; private readonly out: string[] = [];
  /** Text in which no sign means anything any more. It waits at a private place. */
  private readonly kept: string[] = [];
  /** What [a][b] can lead to, and the footnotes that are there. */
  private readonly names = new Set<string>(); private readonly notes = new Set<string>();
  private lacksCode = false;
  /** Of the lines without an empty one between them: a sign has no partner in its line, and something was left out. Both together are not sure. */
  private isOdd = false; private hides = false;
  /** There is a dollar sign without a partner, another one can be that partner, and a formula from the one to the other would hide something. */
  private hasDollar = false; private isFormula = false; private hasSign = false;

  constructor(markdown: string) { this.lines = markdown.replace(/[\uE000\uE001]/g, '').replace(/\r\n?/g, '\n').split('\n'); }

  read(): Words {
    const { lines } = this;
    for (const line of lines) { const name = /^\[(\^?)([^\]]+)\]:/.exec(line); if (!name) continue; const names = name[1] ? this.notes : this.names; if (names.has(plain(name[2]))) unsure(); names.add(plain(name[2])); }
    for (let at = 0; at < lines.length;) at = this.block(at);
    this.endPart();
    let text = this.out.join('\n');
    // From outside to inside: “**bold _and more_**”.
    for (const sign of [/()(\*\*|__|~~|==)(?=\S)([^\n]*?\S)\2/g, /(^|[^\p{L}\p{N}*])(\*)(?=[^\s*])([^\n*]*[^\s*])\*(?!\*)/gmu, /(^|[^\p{L}\p{N}_])(_)(?=[^\s_])([^\n]*?[^\s_])_(?![\p{L}\p{N}_])/gmu]) text = text.replace(sign, '$1$3');
    text = text.replace(/\uE000(\d+)\uE001/g, (_all, at: string) => this.kept[Number(at)]).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    // Whatever was read: the sign of a comment is never shown.
    if (COMMENT.test(text)) unsure();
    return { text, ...(this.lacksCode ? { lacks: 'code' as const } : {}) };
  }
  private keep(part: string) { return `\uE000${this.kept.push(part) - 1}\uE001`; }
  private endPart() { if ((this.isOdd && this.hides) || (this.isFormula && (this.hides || this.hasSign))) unsure(); this.isOdd = this.hides = this.isFormula = this.hasSign = this.hasDollar = false; }
  /** A dollar sign ends a formula that an earlier one began, also after a blank, but not before a digit: that is a price. */
  private closes(next: string | undefined) { if (this.hasDollar && !/\d/.test(next ?? '')) this.isFormula = true; }
  private isEmpty(at: number) { return !this.lines[at]?.trim(); }

  /** The columns at which the text of the last list item starts. */
  private item = 0; private isInQuote = false;
  /** Reads what starts at a line, and gives the line after it. */
  private block(at: number): number {
    const { lines, out } = this, line = lines[at];
    if (!line.trim()) { this.endPart(); this.isInQuote = false; out.push(''); return at + 1; }
    const wasItem = this.item; this.item = 0;
    if (/^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:\[.\][ \t]+)?(?:`{3,}[^`]*|~{3,}.*)$/.test(line)) return this.fence(at);
    if (line.trimEnd() === '%%') return this.comment(at, (one) => one.trimEnd() === '%%');
    if (/^<!--/.test(line) && !line.includes('-->')) return this.comment(at, (one) => /-->\s*$/.test(one));
    if (/^\s*\$\$/.test(line)) return this.formula(at);
    if (/^ {0,3}\[[^\]^][^\]]*\]:/.test(line)) return this.definition(at);
    if (line.includes('|') && at + 1 < lines.length && lines[at + 1].includes('-') && DELIMITER.test(lines[at + 1].trim())) return this.table(at);
    this.item = wasItem; out.push(this.line(at)); return at + 1;
  }
  private fence(at: number): number {
    const { lines } = this, open = /^(`{3,}|~{3,})[ \t]*(\S*)/.exec(lines[at]);
    // In a list or a quotation the block can end where the list ends.
    if (!open) return unsure();
    const [, sign, language] = open; let to = at + 1;
    while (to < lines.length && !(lines[to].trim().startsWith(sign) && /^ {0,3}(`+|~+)[ \t]*$/.test(lines[to]))) to++;
    const code = lines.slice(at + 1, to).join('\n');
    if (to === lines.length || COMMENT.test(code) || COMMENT.test(lines[at])) unsure();
    this.endPart();
    // A block with a language can be a query of which Obsidian shows only the answer.
    if (!language || /^te?xt$/i.test(language)) this.out.push(this.keep(code)); else if (language !== CROP_LANGUAGE) this.lacksCode = true;
    return to + 1;
  }
  /** A comment with lines of its own. */
  private comment(at: number, isEnd: (line: string) => boolean): number {
    const { lines } = this; let to = at + 1;
    while (to < lines.length && !isEnd(lines[to])) { if (/%%|<!--|-->|`{3,}|~{3,}|\$\$/.test(lines[to])) unsure(); to++; }
    if (to >= lines.length || (at && !this.isEmpty(at - 1)) || !this.isEmpty(to + 1) || /%%.*-->/.test(lines[to]) || /<!--.*(?:%%|<!--)/.test(lines[at])) unsure();
    return to + 1;
  }
  private formula(at: number): number {
    const { lines } = this; let to = at; const first = lines[at].trimEnd();
    if (!(first.length > 4 && first.endsWith('$$'))) do to++; while (to < lines.length && !lines[to].includes('$$'));
    const text = lines.slice(at, to + 1).join('\n');
    if (to >= lines.length || !/^\$\$[^$]*\$\$\s*$/.test(text) || FORMULA.test(text) || (at && !this.isEmpty(at - 1)) || !this.isEmpty(to + 1)) unsure();
    this.out.push(this.keep(text)); return to + 1;
  }
  /** [name]: address. The reading view does not show it. */
  private definition(at: number): number {
    const { lines } = this, isOne = (line: string | undefined) => line !== undefined && /^\[[^[\]\\`%<^][^[\]\\`%<]*\]:[ \t]+[^\s<%]+(?:[ \t]+(?:"[^"%<]*"|'[^'%<]*'|\([^()%<]*\)))?[ \t]*$/.test(line);
    // Brackets or quotation marks after it are its title, also after an empty line.
    const next = lines.slice(at + 1).find((line) => line.trim());
    if (/^[\s>]*["'(]/.test(next ?? '') || !isOne(lines[at]) || (at && !this.isEmpty(at - 1) && !isOne(lines[at - 1])) || (!this.isEmpty(at + 1) && !isOne(lines[at + 1]))) unsure();
    return at + 1;
  }
  private table(at: number): number {
    const { lines } = this, count = cellsOf(lines[at + 1].trim()).length; let to = at;
    if ((at && !this.isEmpty(at - 1)) || indentOf(lines[at]) > 3) unsure();
    for (; !this.isEmpty(to); to++) {
      // A comment can hold the end of a cell. What is in one cell too many is not shown. A line without a cell can be another block.
      const line = lines[to], cells = cellsOf(line);
      if (COMMENT.test(line) || QUOTE.test(line) || !line.includes('|') || cells.length > count || (to === at && cells.length !== count)) unsure();
      if (to !== at + 1) this.out.push(cells.map((cell) => this.inline(cell.trim())).join(' | '));
    }
    return to;
  }
  /** One line of text, with what stands before it: quotation signs, the sign of a list item or a heading. */
  private line(at: number): string {
    let rest = this.lines[at], isQuote = false, before = '', isItem = false;
    for (;;) {
      const quote = QUOTE.exec(rest);
      if (quote) { rest = rest.slice(quote[0].length).replace(/^ /, ''); isQuote = true; this.item = 0; continue; }
      const indent = indentOf(rest);
      // Far to the right it is code, or it goes on with the line above. The two read signs in other ways.
      if (indent > this.item + 3) { if (SIGNS.test(rest) || this.isInQuote || isQuote) unsure(); return rest.trim(); }
      rest = rest.trimStart();
      const item = RULE.test(rest) ? null : ITEM.exec(rest);
      if (!item) { if (!isItem && !indent && !isQuote) this.item = 0; break; }
      const gap = indentOf(rest.slice(item[0].length)); if (gap > 4 && SIGNS.test(rest.slice(item[0].length))) unsure();
      this.endPart(); isItem = true; this.item = indent + item[0].length + Math.min(gap || 1, 4); rest = rest.slice(item[0].length).trimStart();
      const task = /^\[(.)\][ \t]+/.exec(rest); if (task) rest = rest.slice(task[0].length);
      before += task ? (task[1] === ' ' ? '☐ ' : '☑ ') : /\d/.test(item[0]) ? `${item[0]} ` : '• '; if (task) break;
    }
    const isFirst = isQuote && !this.isInQuote; this.isInQuote = isQuote;
    if (RULE.test(rest) || /^=+[ \t]*$/.test(rest)) return '';
    const callout = isFirst && /^\[!([^\]]*)\]([-+]?)[ \t]*/.exec(rest);
    // A folded one is closed in the reading view.
    if (callout) { if (callout[2] === '-' || COMMENT.test(callout[1])) unsure(); rest = rest.slice(callout[0].length); this.hides = true; }
    const heading = /^#{1,6}(?:[ \t]+|$)/.exec(rest); if (heading) rest = rest.slice(heading[0].length);
    const foot = /^\[\^([^\]]+)\]:[ \t]*/.exec(rest);
    // A footnote to which nothing leads is not shown.
    if (foot) { if (before || isQuote || at !== this.lines.findIndex((one) => one.startsWith(`[^${foot[1]}]:`)) || !this.lines.some((one) => one.replace(/^\[\^[^\]]+\]:/, '').includes(`[^${foot[1]}]`))) unsure(); rest = rest.slice(foot[0].length); this.hides = true; } else if (/^\[[^\]]+\]:/.test(rest)) unsure();
    // A comment at the start makes its line HTML: the rest is shown as it is.
    if (/^<!--/.test(rest) && SIGNS.test(rest.replace(/^<!--.*?-->/, ''))) unsure();
    const after = this.lines[at + 1] ?? '', isEnd = !!heading || !after.trim() || QUOTE.test(after) !== isQuote || ITEM.test(after.trimStart()) || /^#{1,6}[ \t]/.test(after), id = isEnd && /(?:^|[ \t]+)\^[a-zA-Z0-9-]+[ \t]*$/.exec(rest);
    // Behind an image, a link or a tag it is a name, though no blank is there. Behind a word it can be a power.
    if (/\S\^[a-zA-Z0-9-]+[ \t]*$/.test(rest)) unsure();
    // Before a block of another kind it is a name too, and in the middle of a text it is none.
    if (!isEnd && /^\s*[^\p{L}\p{N}\s(["'“*#]/u.test(after) && /(?:^|\s)\^[a-zA-Z0-9-]+[ \t]*$/.test(rest)) unsure();
    if (id) { rest = rest.slice(0, id.index); this.hides = true; }
    // A tag alone in its line makes the next lines HTML, and there no other sign means anything.
    if (/^<[^>]*>[ \t]*$/.test(rest) && !/^<[^>]*[:@]/.test(rest) && !this.isEmpty(at + 1)) unsure();
    this.hasSign ||= FORMULA.test(rest); return before + this.inline(rest);
  }

  private inline(text: string, isInLink = false): string {
    const pairs = pairsOf(text), ticks = new Map<number, number>(); let out = '';
    for (const run of text.matchAll(/`+/g)) ticks.set(run[0].length, run.index);
    const drop = (from: number, to: number) => { this.hides = true; if (COMMENT.test(text.slice(from, to))) unsure(); return to; };
    for (let at = 0; at < text.length;) {
      const sign = text[at], next = text[at + 1];
      if (sign === '\\') {
        if (next === undefined || !/[!-/:-@[-`{-~]/.test(next)) { out += sign; at++; continue; }
        // The two views do not agree on what a backslash does to the sign of a comment.
        if (/^\\+(?:%|<!)/.test(text.slice(at))) unsure();
        out += this.keep(next); at += 2; continue;
      }
      if (sign === '`') {
        const [run] = /^`+/.exec(text.slice(at))!, from = at + run.length; let to = ticks.get(run.length)! > at ? from : -1;
        while (to >= 0) { to = text.indexOf(run, to); if (to < 0 || (text[to - 1] !== '`' && text[to + run.length] !== '`')) break; while (text[to] === '`') to++; }
        if (to < 0) { this.isOdd = true; out += this.keep(run); at = from; continue; }
        if (COMMENT.test(text.slice(from, to))) unsure();
        out += this.keep(text.slice(from, to).trim()); at = to + run.length; continue;
      }
      if (sign === '%' && next === '%') { at = this.hidden(text, at, '%%', '%%'); continue; }
      if (text.startsWith('<!--', at)) { at = this.hidden(text, at, '<!--', '-->'); continue; }
      if (sign === '<') {
        const address = /^<([a-z][a-z0-9+.-]+:[^\s<>]*|[^\s<>@:/]+@[a-z0-9.-]+)>/i.exec(text.slice(at, at + 4000)), tag = TAG.exec(text.slice(at, at + 20));
        if (address) { if (isInLink || address[1].includes('%%')) unsure(); out += this.keep(address[1]); at += address[0].length; continue; }
        if (tag) { out += /br/i.test(tag[0]) ? '\n' : ''; at += tag[0].length; continue; }
        // Another tag can hide what it holds.
        if (/[a-z/!?]/i.test(next ?? '')) unsure();
        out += sign; at++; continue;
      }
      if (sign === '$') {
        if (next === '$') unsure();
        const math = /^\$(?!\s)([^$]*[^\s$\\])\$(?!\d)/.exec(text.slice(at));
        if (!math) { this.closes(next); this.hasDollar = true; out += sign; at++; continue; }
        if (FORMULA.test(math[1]) || /[[\]]\(/.test(math[1])) unsure();
        this.closes(undefined);
        out += this.keep(math[0]); at += math[0].length; continue;
      }
      if (text.startsWith('![[', at) || text.startsWith('[[', at)) {
        const isEmbed = sign === '!', from = at + (isEmbed ? 3 : 2), end = text.indexOf(']]', from), inside = text.slice(from, end);
        if (end < 0) { this.isOdd = true; out += this.keep(isEmbed ? '![[' : '[['); at = from; continue; }
        if (isInLink || !inside.trim() || /[[\]`<$]|%%/.test(inside) || text[end + 2] === ']') unsure();
        at = drop(at, end + 2); if (isEmbed) continue;
        const [, to, shown] = /^([^|\\]*(?:\\(?!\|)[^|\\]*)*)(?:\\?\|([^]*))?$/.exec(inside) ?? unsure();
        out += this.keep((shown ?? '').trim() || to.trim().replace(/^#\^?/, '').replace(/#\^?/g, ' > ')); continue;
      }
      if (sign === '^' && next === '[') { const to = pairs.get(at + 1); if (to === undefined) { this.isOdd = true; out += sign; at++; continue; } if (isInLink) unsure(); out += ` (${this.inline(text.slice(at + 2, to))})`; at = to + 1; continue; }
      if (sign === '[' || (sign === '!' && next === '[')) {
        const isImage = sign === '!', from = at + (isImage ? 1 : 0), to = pairs.get(from), label = text.slice(from + 1, to);
        if (to === undefined) { this.isOdd = true; out += this.keep(text.slice(at, from + 1)); at = from + 1; continue; }
        if (!isImage && label.startsWith('^') && this.notes.has(plain(label.slice(1)))) { this.hides = true; at = to + 1; continue; }
        const name = /^\[([^\]]*)\]/.exec(text.slice(to + 1, to + 1000)), isNamed = this.names.size > 0 && (name ? this.names.has(plain(name[1] || label)) : text[to + 1] !== '(' && this.names.has(plain(label)));
        const end = text[to + 1] === '(' ? addressEnd(text, to + 1) : isNamed ? to + 1 + (name?.[0].length ?? 0) : undefined;
        if (end === undefined) {
          // [a](b c) is text for one reader and a link for another.
          if (text[to + 1] === '(' || (name && this.names.size)) unsure();
          out += this.keep(text.slice(at, from + 1)); at = from + 1; continue;
        }
        if (isInLink && !isImage) unsure();
        drop(to, end); if (!isImage) out += this.inline(label, true); else drop(at, to); at = end; continue;
      }
      // The end of a link that began in another line.
      if (sign === ']') { if (next === '(' || next === '[') unsure(); out += this.keep(sign); at++; continue; }
      const address = (sign === 'h' || sign === 'H') && /^https?:\/\/[^\s<>`[\]|$\\]*/i.exec(text.slice(at, at + 4000));
      if (address) { const whole = address[0].replace(/[*_~=).,;:!?"']+$/, ''); if (/%%/.test(address[0]) || /[<`[\]|$\\]/.test(text[at + address[0].length] ?? ' ')) unsure(); out += this.keep(whole); at += whole.length; continue; }
      out += sign; at++;
    }
    return out;
  }
  /** Goes over a comment that starts and ends in this line. */
  private hidden(text: string, at: number, open: string, close: string): number {
    const from = at + open.length, to = text.indexOf(close, from), inside = text.slice(from, to), word = /\S*$/.exec(text.slice(Math.max(0, at - 2000), at))![0];
    if (to < 0 || !inside.trim() || /:\/\/|www\.|@/.test(word)) unsure();
    if (open === '%%' ? text[from] === '%' || text[to + 2] === '%' || text[at - 1] === '%' : /^-?>|--/.test(inside)) unsure();
    // A link and code in it are common, and end in it. What else could go on after it?
    const rest = inside.replace(/`[^`]+`/g, '').replace(/\[\[[^[\]]+\]\]/g, '').replace(/(\*\*|__|~~|==|\*)(?=\S)([^*_~=]*?\S)\1/g, '$2');
    if (/%%|[`$<>\\*[\]]|==|~~|__|\b_|_\b|(?:^|\W)_|_(?:\W|$)/.test(rest)) unsure();
    this.hides = true; return to + close.length;
  }
}
const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();
/** For each opening bracket the one that closes it. Not in code, and not behind a backslash. */
function pairsOf(text: string): Map<number, number> {
  const pairs = new Map<number, number>(), open: number[] = [];
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '\\') at++;
    else if (text[at] === '`') { const [run] = /^`+/.exec(text.slice(at, at + 200))!, to = text.indexOf(run, at + run.length); at = to < 0 ? at + run.length - 1 : to + run.length - 1; }
    else if (text[at] === '[') open.push(at); else if (text[at] === ']') { const from = open.pop(); if (from !== undefined) pairs.set(from, at); }
  }
  return pairs;
}
/** The end of “(address "title")”, or undefined when it is none. */
function addressEnd(text: string, from: number): number | undefined {
  let at = from + 1; const blanks = () => { while (text[at] === ' ') at++; }; blanks();
  if (text[at] === '<') { const end = /^<[^<>\\]*>/.exec(text.slice(at)); if (!end) return undefined; at += end[0].length; } else for (let depth = 0; at < text.length && !/\s/.test(text[at]); at++) { if (text[at] === '\\') return undefined; if (text[at] === '(') depth++; else if (text[at] === ')' && depth-- === 0) break; else if (text[at] === '<' || text[at] === '`') return undefined; }
  const before = at; blanks();
  if (at > before) { const title = /^(?:"[^"\\]*"|'[^'\\]*'|\([^()\\]*\))/.exec(text.slice(at)); if (title) { at += title[0].length; blanks(); } }
  return text[at] === ')' ? at + 1 : undefined;
}

let words: Intl.Segmenter | undefined, letters: Intl.Segmenter | undefined;
/** The letters as a person counts them: a vowel of Hindi or the parts of an emoji stay together. */
export const lettersOf = (text: string): string[] => Array.from((letters ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })).segment(text), ({ segment }) => segment);
/** The parts between which a line can end, also in Japanese and Thai, which have no blanks. Signs stay with their word. */
export function piecesOf(text: string): string[] {
  const pieces: string[] = []; let isOpen = false;
  for (const { segment, isWordLike } of (words ??= new Intl.Segmenter(undefined, { granularity: 'word' })).segment(text)) {
    const opens = !isWordLike && /^[\p{Ps}\p{Pi}"'•☐☑]/u.test(segment), last = pieces[pieces.length - 1];
    if (last !== undefined && (isOpen || (!isWordLike && !(opens && /\s$/.test(last))))) pieces[pieces.length - 1] = last + segment; else pieces.push(segment);
    isOpen = opens || (isOpen && !isWordLike);
  }
  return pieces;
}
/** The start of a text, cut between two words. `most` counts the letters. */
export function cutWords(text: string, most: number): { text: string; isCut: boolean } {
  if (text.length <= most) return { text, isCut: false };
  let start = '';
  for (const piece of piecesOf(text)) { if (start.length + piece.trimEnd().length > most) break; start += piece; }
  // One word longer than all of it, such as an address.
  if (!start) for (const letter of lettersOf(text)) { if (start.length + letter.length > most) break; start += letter; }
  return { text: most > 0 ? `${start.replace(/[\s,;:–—-]+$/, '')}…` : '', isCut: true };
}
