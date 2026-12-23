import type { TFile } from 'obsidian';

/** A link in a note's text: where its path stands, and the path it means. */
interface FoundLink { start: number; end: number; path: string; write: (path: string) => string; isWiki: boolean }

const decoded = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
const blank = (text: string) => text.replace(/[^\n]/g, ' ');
const PROPERTIES = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/;

/** The text with its code blanked out: Obsidian does not follow what looks like a link in code. */
function withoutCode(text: string): string {
  const from = PROPERTIES.exec(text)?.[0].length ?? 0;
  let fence: string | undefined;
  const body = text.slice(from).split('\n').map((line) => {
    const mark = /^[\s>]*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) { if (mark?.startsWith(fence)) fence = undefined; return blank(line); }
    if (mark) { fence = mark; return blank(line); }
    return line;
  }).join('\n').replace(/(`+)[^\n]*?[^`\n]\1(?!`)/g, blank);
  return text.slice(0, from) + body;
}

/** How a path is written inside a property's quotes, and how it is read. */
function quoting(text: string, at: number): { read: (raw: string) => string; write: (path: string) => string } {
  const quote = /^\s*(?:[^"'\n]*?:|-)?[ \t]*(["'])/.exec(text.slice(text.lastIndexOf('\n', at) + 1, at))?.[1];
  if (quote === '"') return { read: (raw) => raw.replace(/\\(["\\])/g, '$1'), write: (path) => path.replace(/["\\]/g, '\\$&') };
  if (quote === "'") return { read: (raw) => raw.replace(/''/g, "'"), write: (path) => path.replace(/'/g, "''") };
  return { read: (raw) => raw, write: (path) => path };
}

function findLinks(text: string): FoundLink[] {
  const properties = PROPERTIES.exec(text)?.[0].length ?? 0, found: FoundLink[] = [], plain = withoutCode(text);
  for (const match of plain.matchAll(/\[\[([^[\]|#\n]+?)(?=\\?\||#|\]\])/g)) {
    const start = match.index + 2, quoted = start < properties ? quoting(text, match.index) : undefined;
    found.push({ start, end: start + match[1].length, path: quoted?.read(match[1]) ?? match[1], write: quoted?.write ?? ((path) => path), isWiki: true });
  }
  // [text](path) and [text](<path with spaces>).
  for (const match of plain.matchAll(/\]\((?:<([^<>\n#]+)|((?:[^\s()<>#]|\([^\s()]*\))+))/g)) {
    const raw = match[1] ?? match[2], end = match.index + match[0].length;
    if (end <= properties) continue;
    found.push({ start: end - raw.length, end, path: decoded(raw), write: match[1] ? (path) => path : (path) => path.replace(/[%\\ ()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`), isWiki: false });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Which file each link in a note leads to now, by the path the link holds. */
export function linkTargets(text: string, resolve: (path: string) => TFile | null): Map<string, TFile> {
  const targets = new Map<string, TFile>();
  for (const { path } of findLinks(text)) { const file = targets.get(path) ?? resolve(path); if (file) targets.set(path, file); }
  return targets;
}

/** The note with the links changed that `rewrite` gives a new path. Every other character stays. */
export function rewriteLinks(text: string, rewrite: (path: string, isWiki: boolean) => string | undefined): { text: string; count: number } {
  let result = '', from = 0, count = 0;
  for (const link of findLinks(text)) {
    const path = rewrite(link.path, link.isWiki);
    if (path === undefined) continue;
    result += text.slice(from, link.start) + link.write(path); from = link.end; count++;
  }
  return { text: result + text.slice(from), count };
}

/** Whether two texts are one note, though Obsidian wrote the properties of one again: it adds or drops quotes there. */
export function isSameNote(a: string, b: string): boolean {
  if (a === b) return true;
  const unquoted = (text: string) => {
    const properties = PROPERTIES.exec(text)?.[0] ?? '';
    return properties.split('\n').map((line) => line.trimEnd().replace(/^([^:]+:[ \t]*)(["'])(.*)\2$/, '$1$3')).join('\n') + text.slice(properties.length);
  };
  return unquoted(a) === unquoted(b);
}
