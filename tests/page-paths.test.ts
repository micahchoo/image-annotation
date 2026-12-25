import { expect, it } from 'vitest';
import { fileIn, inFile, isDrawn, isPicture, movedPath, openedPath, pageIn, pageOfLink, sayName, sayPath, sayTitle } from '../src/page-paths';

it('takes a page of a PDF for a picture, and a whole PDF for none', () => {
  expect(pageIn('Papers/a b.PDF#page=12')).toEqual({ file: 'Papers/a b.PDF', page: 12 });
  expect(['a.png', 'a.pdf#page=1'].map(isPicture)).toEqual([true, true]);
  expect(['a.pdf', 'a.pdf#page=0', 'a.pdf#page=x', 'a.png#page=1x', 'a.md#page=1'].map((path) => isPicture(path) && !!pageIn(path))).toEqual([false, false, false, false, false]);
  expect([isDrawn('a.svg'), isDrawn('a.pdf#page=2'), isDrawn('a.png')]).toEqual([true, true, false]);
});
it('finds the file, and follows it to another path with the same page', () => {
  expect(fileIn('x/a.pdf#page=3')).toBe('x/a.pdf'); expect(fileIn('x/a.png')).toBe('x/a.png');
  expect(movedPath('x/a.pdf#page=3', 'x/a.pdf', 'y/b.pdf')).toBe('y/b.pdf#page=3'); expect(movedPath('x/a.pdf#page=3', 'x/c.pdf', 'y')).toBe('x/a.pdf#page=3'); expect(movedPath('a.png', 'a.png', 'b.png')).toBe('b.png');
  expect(inFile('a.pdf#page=3', 'b.pdf')).toBe('b.pdf#page=3');
});
it('reads the page from a link as a person or Obsidian writes it', () => {
  expect(['[[a.pdf#page=3]]', '[[a.pdf#page=3&height=400|a figure]]', '[[a.pdf#height=9&page=4]]', '[[a.pdf]]', '[[a.pdf#page=0]]', '[[a.pdf#mypage=4]]', '[[a.pdf#page=3x]]', 'a.pdf#page=7'].map(pageOfLink)).toEqual([3, 3, 4, undefined, undefined, undefined, undefined, 7]);
});
it('opens a tab that an older version saved with a whole PDF on its first page', () => {
  expect(['Papers/scan.pdf', 'Papers/scan.pdf#page=3', 'Pics/boat.png'].map(openedPath)).toEqual(['Papers/scan.pdf#page=1', 'Papers/scan.pdf#page=3', 'Pics/boat.png']);
});
it('says a path in words', () => {
  expect(sayPath('x/a.pdf#page=3')).toBe('x/a.pdf, page 3'); expect(sayName('x/a.pdf#page=3')).toBe('a.pdf, page 3'); expect(sayName('x/a.png')).toBe('a.png');
  expect(sayTitle('x/a.b.pdf#page=3')).toBe('a.b, page 3'); expect(sayTitle('y/x/a.png', 2)).toBe('x/a');
});
