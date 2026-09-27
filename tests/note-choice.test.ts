import { describe, expect, it } from 'vitest';
import { chooseNote, suggestNotes } from '../src/note-choice';

const paths = ['Essays/Portraits.md', 'Daily/2026-09-27.md', 'Portrait study.md', 'A/Notes.md', 'B/Notes.md'];

describe('what the owner typed in the note field', () => {
  it('is an existing note when it names a path, with or without the extension', () => {
    expect(chooseNote(paths, 'Essays/Portraits.md')).toEqual({ kind: 'existing', path: 'Essays/Portraits.md' });
    expect(chooseNote(paths, 'Essays/Portraits')).toEqual({ kind: 'existing', path: 'Essays/Portraits.md' });
  });

  it('is an existing note when it names one note by its name alone, in any case', () => {
    expect(chooseNote(paths, ' portraits ')).toEqual({ kind: 'existing', path: 'Essays/Portraits.md' });
  });

  it('is ambiguous when two notes share the name', () => {
    expect(chooseNote(paths, 'Notes')).toEqual({ kind: 'ambiguous' });
  });

  it('is a new note otherwise, with characters a file name cannot hold replaced', () => {
    expect(chooseNote(paths, 'Eyes: a study?')).toEqual({ kind: 'new', name: 'Eyes- a study-' });
    expect(chooseNote(paths, 'Eyes.md')).toEqual({ kind: 'new', name: 'Eyes' });
  });

  it('is nothing when empty', () => {
    expect(chooseNote(paths, '   ')).toEqual({ kind: 'empty' });
  });
});

describe('suggestions while typing', () => {
  it('lists matching notes, names that start with the query first, then offers to create one', () => {
    expect(suggestNotes(paths, 'port')).toEqual([
      { kind: 'existing', path: 'Portrait study.md' },
      { kind: 'existing', path: 'Essays/Portraits.md' },
      { kind: 'new', name: 'port' },
    ]);
  });

  it('does not offer to create a note that exists', () => {
    expect(suggestNotes(paths, 'portraits').some((s) => s.kind === 'new')).toBe(false);
  });

  it('lists notes and offers nothing new for an empty query', () => {
    expect(suggestNotes(paths, '', 2)).toEqual([{ kind: 'existing', path: 'Essays/Portraits.md' }, { kind: 'existing', path: 'Daily/2026-09-27.md' }]);
  });
});
