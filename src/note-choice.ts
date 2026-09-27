/** What the note field names: a note that exists, a note to create, or nothing usable yet. */
export type NoteChoice = { kind: 'existing'; path: string } | { kind: 'new'; name: string } | { kind: 'ambiguous' } | { kind: 'empty' };

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');

export function chooseNote(paths: readonly string[], typed: string): NoteChoice {
  const text = typed.trim();
  if (!text) return { kind: 'empty' };
  const exact = paths.find((path) => path === text || path === `${text}.md`);
  if (exact) return { kind: 'existing', path: exact };
  const named = paths.filter((path) => nameOf(path).toLowerCase() === text.toLowerCase());
  if (named.length === 1) return { kind: 'existing', path: named[0] };
  if (named.length > 1) return { kind: 'ambiguous' };
  return { kind: 'new', name: text.replace(/\.md$/i, '').replace(/[\\/:*?"<>|#[\]^]/g, '-') };
}

/** Notes whose path holds the query, those whose name starts with it first; then the note to create, if it is new. */
export function suggestNotes(paths: readonly string[], query: string, limit = 50): Array<Extract<NoteChoice, { kind: 'existing' | 'new' }>> {
  const text = query.trim().toLowerCase();
  const matches = text ? paths.filter((path) => path.toLowerCase().includes(text)) : [...paths];
  if (text) {
    const rank = (path: string) => (nameOf(path).toLowerCase().startsWith(text) ? 0 : 1);
    matches.sort((a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b));
  }
  const found: Array<Extract<NoteChoice, { kind: 'existing' | 'new' }>> = matches.slice(0, limit).map((path) => ({ kind: 'existing', path }));
  const choice = chooseNote(paths, query);
  if (choice.kind === 'new') found.push(choice);
  return found;
}
