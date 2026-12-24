import type { Region } from './types';

/** A region as a person has it in hand: its note, and the region_id that the note had then. */
export type RegionRef = Pick<Region, 'id' | 'notePath'>;

const nameOf = (path: string) => path.replace(/\.md$/i, ''), folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
/** Whether a note is named as a copy beside another one: “Eyes 1”, “Eyes.sync-conflict-…”, “Eyes (conflicted copy)”. */
export const isNamedAsCopy = (path: string, of: string): boolean => folderOf(path) === folderOf(of) && nameOf(path) !== nameOf(of) && nameOf(path).startsWith(nameOf(of));

/** The region_id without what `copyId` put behind it. */
const originOf = (id: string): string => { const cut = /^(r-.+)-[0-9a-z]{4}$/.exec(id)?.[1]; return cut === undefined ? id : originOf(cut); };
/** The region_id for a copy. `hash` is made from its path, so that every device gives the same. */
export const copyId = (id: string, hash: string): string => `${id}-${hash}`;
export const isCopyId = (id: string): boolean => originOf(id) !== id;
/** Whether two notes had one region_id before one of them got its own. */
export const haveOneOrigin = (a: string, b: string): boolean => originOf(a) === originOf(b);

/**
 * Which of two notes a person means by a region that they have in hand: `at` is at the path it had, `other` has its region_id now.
 * `isMoved` is true when Obsidian renamed the note to where `other` is. A copy that a sync puts beside a note is never meant in
 * its place. `unsure` when the note is gone and only a note named as its copy is there.
 */
export function whichNote<T extends RegionRef>(ref: RegionRef, at: T | undefined, other: T | undefined, isMoved: boolean): T | 'unsure' | undefined {
  if (at?.id === ref.id) return at;
  if (other && isMoved) return other;
  if (at && haveOneOrigin(at.id, ref.id)) return at;
  return other && isNamedAsCopy(other.notePath, ref.notePath) ? 'unsure' : other;
}
