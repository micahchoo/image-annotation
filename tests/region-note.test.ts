import { describe, expect, it } from 'vitest';
import { appendEmbed, embedInsertion, excerpt, formatShape, freeName, noteName, tidyName, newRegionNote, parseShape, readRegion } from '../src/region-note';

describe('the shape property', () => {
  it('writes a rectangle and a polygon so a person can read them, and reads them back', () => {
    const rect = { type: 'rect' as const, x: 0.37, y: 0.29, width: 0.12, height: 0.07 };
    const polygon = { type: 'polygon' as const, points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.3, y: 0.4 }] };
    expect(formatShape(rect)).toBe('rect 0.37 0.29 0.12 0.07');
    expect(formatShape(polygon)).toBe('polygon 0.1,0.1 0.5,0.1 0.3,0.4');
    expect(parseShape(formatShape(rect))).toEqual(rect);
    expect(parseShape(formatShape(polygon))).toEqual(polygon);
  });

  it('keeps four decimals, which is a tenth of a pixel on a 1000-pixel image', () => {
    expect(formatShape({ type: 'rect', x: 1 / 3, y: 0, width: 0.123456, height: 0.5 })).toBe('rect 0.3333 0 0.1235 0.5');
  });

  it('refuses a hand edit that is not a shape inside the image', () => {
    for (const bad of ['rect 0.9 0 0.2 0.1', 'rect 0.1 0.1 0 0.1', 'polygon 0,0 1,1', 'circle 0.5', 'rect a b c d', 42, undefined]) {
      expect(() => parseShape(bad)).toThrow();
    }
  });
});

describe('reading a region from a note', () => {
  const resolve = (link: string) => ({ 'pic.jpg': 'Media/pic.jpg', 'Sydney Smith': 'Clippings/Sydney Smith.md' } as Record<string, string>)[link];
  const properties = { region_id: 'r-1', image: '[[pic.jpg]]', source: '[[Sydney Smith|the article]]', source_url: 'https://example.org/pic.jpg', shape: 'rect 0.1 0.2 0.3 0.4' };

  it('takes the title from the note name and resolves the links', () => {
    expect(readRegion(properties, resolve, 'Regions/Eyes.md')).toEqual({
      id: 'r-1', title: 'Eyes', notePath: 'Regions/Eyes.md',
      source: { path: 'Media/pic.jpg', articlePath: 'Clippings/Sydney Smith.md', originalUrl: 'https://example.org/pic.jpg' },
      geometry: { type: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });
  });

  it('is not a region when the note has no region id', () => {
    expect(readRegion({ image: '[[pic.jpg]]' }, resolve, 'Essay.md')).toBeUndefined();
  });

  it('is a broken region, not a missing one, when its image or shape cannot be read', () => {
    expect(readRegion({ ...properties, image: '[[gone.jpg]]' }, resolve, 'Regions/Eyes.md')).toEqual({ id: 'r-1', notePath: 'Regions/Eyes.md', fault: 'image', problem: 'The image “gone.jpg” is not in this vault.', found: '[[gone.jpg]]', geometry: { type: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 } });
    expect(readRegion({ ...properties, shape: 'circle' }, resolve, 'Regions/Eyes.md')).toMatchObject({ id: 'r-1', problem: expect.stringMatching(/shape/) });
  });

  it('takes two signs of a region, or one when the note is known as a region', () => {
    for (const one of [{ region_id: 'eu' }, { region_id: 'eu', shape: 'polygon' }, { region_id: 'eu', shape: 'Rect' }, { region_id: 'eu', image: 'https://a.b/c.png' }, { region_id: 12, image: '[[pic.jpg]]' }, { shape: 'rect 0 0 9 9' }]) {
      expect(readRegion(one, resolve, 'France.md')).toBeUndefined(); expect(readRegion(one, resolve, 'France.md', { hasBlock: false, isKnown: true })).toHaveProperty('problem');
    }
    for (const two of [{ region_id: 'a', image: '[[pic.jpg]]' }, { region_id: 'a', shape: '0.1 0.1 0.2 0.2' }, { image: '[[pic.jpg]]', shape: 'rect 0 0 9 9' }]) expect(readRegion(two, resolve, 'Eyes.md')).toHaveProperty('problem');
    expect(readRegion({ region_id: 'a' }, resolve, 'Eyes.md', { hasBlock: true })).toHaveProperty('problem');
    expect(readRegion({ title: 'x' }, resolve, 'Eyes.md', { hasBlock: false, isKnown: true })).toBeUndefined();
  });
});

describe('a new region note', () => {
  it('holds the links and the shape as properties, then the crop block', () => {
    const note = newRegionNote({ id: 'r-1', source: { path: 'Media/pic.jpg', articlePath: 'Clippings/Sydney Smith.md', originalUrl: 'https://example.org/pic.jpg' }, geometry: { type: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 } }, (path) => `[[${path}]]`);
    expect(note).toBe([
      '---',
      'image: "[[Media/pic.jpg]]"',
      'source: "[[Clippings/Sydney Smith.md]]"',
      'source_url: "https://example.org/pic.jpg"',
      'shape: "rect 0.1 0.2 0.3 0.4"',
      'region_id: "r-1"',
      '---',
      '```image-region',
      '```',
      '',
      '',
    ].join('\n'));
  });
});

describe('a new region note whose source note is not known', () => {
  it('still holds an empty source property, for the owner to fill', () => {
    const note = newRegionNote({ id: 'r-1', source: { path: 'Media/pic.jpg' }, geometry: { type: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 } }, (path) => `[[${path}]]`);
    expect(note).toContain('\nsource: ""\n');
  });

  it('reads an empty source as no source', () => {
    expect(readRegion({ region_id: 'r-1', image: '[[pic.jpg]]', source: '', shape: 'rect 0.1 0.2 0.3 0.4' }, (l) => (l === 'pic.jpg' ? 'Media/pic.jpg' : undefined), 'Regions/Eyes.md')).toMatchObject({ source: { path: 'Media/pic.jpg' } });
  });
});

describe('naming a region note', () => {
  it('follows Obsidian: the name, then the name with 1, 2 and on', () => {
    const taken = new Set(['Eyes', 'Eyes 1']);
    expect(freeName('Lips', (name) => taken.has(name))).toBe('Lips');
    expect(freeName('Eyes', (name) => taken.has(name))).toBe('Eyes 2');
  });

  it('replaces characters a note name cannot hold', () => {
    expect(freeName('Eyes: left/right?', () => false)).toBe('Eyes- left-right-');
    expect(freeName('   ', () => false)).toBe('Untitled region');
  });

  it('gives the nearest name that every system shows, holds and links to', () => {
    for (const [typed, name] of [['.5 mm', '0.5 mm'], ['.name', '-name'], ['... and so', '- and so'], ['NUL', 'NUL-'], ['com1.old', 'com1-.old'], ['a/b', 'a-b'], ['  .x', '-x']]) expect(noteName(typed)).toBe(name);
    for (const fine of ['0.5 mm', 'Dr.', 'v1.2', 'a & b', '50% $x$', 'Console', 'आँख']) expect(noteName(fine)).toBe(fine);
    expect(tidyName('e\u0301t\u00a0é ')).toBe('ét é');
  });
});

describe('the start of what the owner wrote', () => {
  it('skips the properties and the crop block, and joins the lines', () => {
    expect(excerpt('---\nshape: "rect 0 0 1 1"\n---\n```image-region\n```\n\nThe eyes\nlook away.\n')).toBe('The eyes look away.');
  });

  it('is empty when nothing is written yet', () => {
    expect(excerpt('---\nshape: "rect 0 0 1 1"\n---\n```image-region\n```\n\n')).toBe('');
  });

  it('stops at a word, with an ellipsis', () => {
    expect(excerpt(`${'word '.repeat(60)}`, 22)).toBe('word word word word…');
  });
});

describe('where an inserted embed goes', () => {
  it('at the cursor, on an empty line', () => {
    expect(embedInsertion('', 0, '![[Eyes]]')).toEqual({ ch: 0, text: '![[Eyes]]' });
  });

  it('on a new line after the cursor’s line, when that line has text', () => {
    expect(embedInsertion('Start.', 0, '![[Eyes]]')).toEqual({ ch: 6, text: '\n![[Eyes]]' });
  });
});

describe('an embed added at the end of a note', () => {
  it('follows the last line after a blank line', () => {
    expect(appendEmbed('Some writing.\n', '![[Eyes]]')).toBe('Some writing.\n\n![[Eyes]]\n');
    expect(appendEmbed('Some writing.', '![[Eyes]]')).toBe('Some writing.\n\n![[Eyes]]\n');
  });

  it('keeps every blank that is there', () => {
    for (const [text, more] of [['a\n\n\n', ''], ['a  \n', '\n'], ['a\n\n    ', '\n'], ['a\r\nb\r\n', '\r\n'], ['\n\n', ''], ['  ', '\n'], ['a  ', '\n\n']]) expect(appendEmbed(text, '![[E]]')).toBe(`${text}${more}![[E]]${text.includes('\r') ? '\r\n' : '\n'}`);
  });

  it('is the whole note when the note is empty', () => {
    expect(appendEmbed('', '![[Eyes]]')).toBe('![[Eyes]]\n');
  });
});
