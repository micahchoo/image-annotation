import type { App } from 'obsidian';
import { freeName, titleOf } from './region-note';

/** One form of a name: Obsidian finds a file whatever the case of the letters, and however an accent is written. */
const plain = (name: string) => name.normalize('NFC').toLowerCase();

/**
 * The nearest name to `title` that no other note has, in any folder. Obsidian finds a note by its name alone, so a new note with the
 * name of another one would take over the links to that one. A name with a dot can be that of any file: [[Eyes.png]] is the picture.
 * `own` is the path of the note that gets the name: its own name is free for it.
 */
export function freeNoteName(app: App, title: string, own?: string): string {
  const files = app.vault.getFiles(), notes = new Set(app.vault.getMarkdownFiles().filter(({ path }) => path !== own).map(({ path }) => plain(titleOf(path)))), names = new Set(files.map(({ name }) => plain(name)));
  return freeName(title, (name) => notes.has(plain(name)) || (name.includes('.') && names.has(plain(name))));
}
/** The same for a file that is no note: `![[plate 7.jpg]]` must still show the picture that it showed. */
export function freeFileName(app: App, title: string, extension: string): string {
  // A folder with the name stops the writing as well.
  const names = new Set(app.vault.getAllLoadedFiles().map(({ name }) => plain(name)));
  return `${freeName(title, (name) => names.has(plain(`${name}.${extension}`)))}.${extension}`;
}

/** So much of a name that two of them fit in a file name, which has at most 255 bytes. A letter of Hindi has three. */
const NAME_BYTES = 100;
export function shortName(title: string): string {
  const size = new TextEncoder(); let short = '', bytes = 0;
  for (const letter of title) { bytes += size.encode(letter).length; if (short.length >= 50 || bytes > NAME_BYTES) return `${short.trimEnd()}…`; short += letter; }
  return title;
}

/** A web address to show to others: without a name and password for the web site, and without what stands behind a question mark, which can be a key. */
export function publicAddress(address: string): string {
  if (!/^https?:\/\//i.test(address)) return '';
  return address.replace(/[?#].*$/, '').replace(/^(https?:\/\/)[^/]*@/i, '$1');
}
