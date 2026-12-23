import { describe, expect, it } from 'vitest';
import { blocksOf, lineWith, propertyLine, swapLines } from '../src/note-properties';

const note = (...lines: string[]) => ['---', ...lines, '---', '```image-region', '```', 'image: not a property', ''].join('\n');
const value = (line: string, key = 'image') => { const found = propertyLine(note(line, 'other: 1'), key); return typeof found === 'string' ? found : found.value; };

describe('reading one property from a note’s text', () => {
  it.each([
    ['image: "[[a.png]]"', '[[a.png]]'], ["image: '[[it''s.png]]' # mine", "[[it's.png]]"], ['"image":  [[a.png|b]]   # mine', '[[a.png|b]]'],
    ['image: Media/a #1.png', 'Media/a'], ['image: Media/a#1.png', 'Media/a#1.png'], ['image: ""', ''], ['image:', ''], ['image: "a \\"b\\".png"', 'a "b".png'],
  ])('%s', (line, expected) => { expect(value(line)).toBe(expected); });

  it('says when it is absent, and when only a YAML parser can read it', () => {
    expect(value('source: x')).toBe('absent');
    for (const line of ['image: |\n  a.png', 'image:\n  - a.png', 'image:\n- a.png', 'image: {a: b}', 'image: &x a', 'image: a\n  b', 'image: a\nimage: b', 'image: "a']) expect(value(line)).toBe('unusual');
    expect(propertyLine('image: "a"', 'image')).toBe('absent');
  });
});

describe('the lines of each property', () => {
  it('takes lists and texts whole, and comments between properties for nobody', () => {
    const lines = ['a: 1', '# mine', 'tags:', '- x', '  # in', '- y', '', '"note": |', '  # text', '', '  more', 'b:'];
    expect(blocksOf(lines)?.map(({ key, first, last }) => [key, first, last])).toEqual([['a', 0, 0], ['tags', 2, 5], ['note', 7, 10], ['b', 11, 11]]);
    for (const line of ['words', '<<<<<<< HEAD', '? x']) expect(blocksOf(['a: 1', line])).toBeUndefined();
  });
});

describe('writing one property', () => {
  it.each([
    ['image: "[[a.png]]" # mine', '[[b.png]]', 'image: "[[b.png]]" # mine'], ["image:   'a'", "it's", "image:   'it''s'"], ['shape: rect 0 0 1 1', 'rect 0 0 0.5 1', 'shape: rect 0 0 0.5 1'],
    ['image: [[a.png]] # mine', '[[b.png]]', 'image: "[[b.png]]" # mine'], ['image:', '[[b.png]]', 'image: "[[b.png]]"'], ['image: # mine', '[[b.png]]', 'image: "[[b.png]]" # mine'], ['shape: null', '12', 'shape: "12"'],
  ])('%s to %s', (line, next, expected) => { expect(lineWith(line, next)).toBe(expected); });

  it('changes those lines and no other byte, with either line end', () => {
    for (const eol of ['\n', '\r\n']) {
      const text = `\uFEFF${note('image: "a" # x', 'tags: [q]').replace(/\n/g, eol)}`;
      const added = swapLines(text, 'tags: [q]', 'tags: [q]\nregion_id: "r"')!.text;
      expect(added).toBe(text.replace('tags: [q]', `tags: [q]${eol}region_id: "r"`));
      expect(swapLines(added, 'tags: [q]\nregion_id: "r"', 'tags: [q]')?.text).toBe(text);
    }
  });

  it('refuses when the lines are not there, are there twice, are only part of a line, or are only in the text', () => {
    const text = note('image: "a"', 'b: |', '  image: "a"', '  c', '  c');
    expect(swapLines(text, 'image: "x"', 'y')).toBeUndefined(); expect(swapLines(text, '  c', 'y')).toBeUndefined();
    expect(swapLines(text, 'mage: "a"', 'y')).toBeUndefined(); expect(swapLines(text, 'image: not a property', 'y')).toBeUndefined();
    expect(swapLines(text, 'image: "a"', '$&')?.text).toContain('$&\nb: |');
  });
});
