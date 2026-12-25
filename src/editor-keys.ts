import { Platform } from 'obsidian';

export type Way = 'undo' | 'redo';
export const UNDO_KEYS: Record<Way, string> = Platform.isMacOS ? { undo: '⌘Z', redo: '⇧⌘Z' } : { undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z' };
/** A letter key by what it writes, or by its place when the layout has no Latin letters. */
export const letterOf = ({ key, code }: Pick<KeyboardEvent, 'key' | 'code'>): string => {
  const isOther = key.length <= 2 && /^[\p{L}\p{M}]/u.test(key) && !/^[a-z]$/i.test(key) && /^Key[A-Z]$/.test(code);
  return (isOther ? code.slice(3) : key).toLowerCase();
};
/** The step a key asks for. By its place when the layout has no Latin letters. */
export const wayOf = (event: KeyboardEvent): Way | undefined => {
  if (event.altKey || event.ctrlKey === event.metaKey) return undefined;
  const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace(/^Key/, '').toLowerCase();
  if (letter === 'z') return event.shiftKey ? 'redo' : 'undo';
  return letter === 'y' && !event.shiftKey ? 'redo' : undefined;
};
/** Which way an arrow key goes in the picture. It is the same in an interface that runs from right to left. */
export const ARROWS: Record<string, { x: number; y: number } | undefined> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };

/** The table of keys, as the editor shows it and as the guide prints it. A test compares the two. */
export const KEY_TABLE: Array<{ title: string; keys: Array<[keys: string, does: string]> }> = [
  { title: 'Anywhere in the editor', keys: [
    ['V', 'Select and change regions'],
    ['R', 'Draw a rectangle'],
    ['P', 'Draw a polygon'],
    ['Tab', 'Go to the tools, the image, and the list'],
    ['Esc', 'Discard the drawing, or keep the old name'],
    ['Ctrl+Z', 'Undo. While you draw, take back the last point or corner'],
    ['Ctrl+Shift+Z or Ctrl+Y', 'Redo'],
    ['+ / −', 'Zoom in, zoom out'],
    ['0', 'See the whole image. Again: go back'],
    ['1', 'See the image at 100%, one pixel for one. Again: go back'],
    ['Z', 'See the selected region close up, at 200% or less. Again: go back'],
    ['Page Up / Page Down', 'In a PDF: go to the page before or after, while you see the whole page'],
    ['?', 'Show this table'],
  ] },
  { title: 'While you draw', keys: [
    ['Arrows', 'Move the crosshair by one pixel of the image'],
    ['Shift+arrow', 'Move it by a longer step. The line above the image says how long'],
    ['Space', 'Place a corner or a point. The second corner finishes a rectangle'],
    ['Enter', 'Finish a polygon. With the rectangle tool, the same as Space'],
    ['N', 'Type the numbers of the shape, in pixels'],
  ] },
  { title: 'With a region selected', keys: [
    ['Arrows', 'Move the region, or the corner or point you hold, by one pixel'],
    ['Shift+arrow', 'The same, by a longer step'],
    ['C / Shift+C', 'Hold the next or the previous corner or point, then the whole region again'],
    ['N', 'Type the position and size, in pixels'],
    ['S', 'Draw the same shape again: arrows or a click bring it to its place, and Space puts it there'],
    ['F2', 'Rename the region'],
    ['Delete', 'Delete the region'],
  ] },
  { title: 'In the list', keys: [
    ['Up / Down', 'Select the previous or the next region'],
    ['Home / End', 'Select the first or the last region'],
    ['Enter', 'Go to the selected region in the image'],
  ] },
];
