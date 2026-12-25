import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { App, TFile } from 'obsidian';
import { changeNote, outsideSeen, saveOpen } from '../src/open-notes';
import { fakeApp } from './fake-app';

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', { setTimeout }); }); afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const PATH = 'Eyes.md';
/** A tab that has read the note, and saves what it holds, as Obsidian does. */
function open(text: string) {
  const fake = fakeApp({ [PATH]: text }), file = fake.file(PATH), tab = { file: { path: PATH }, lastSavedData: text, text: text.replace(/\r\n/g, '\n'), getViewData: () => tab.text, getMode: () => 'source', save: async () => { if (tab.text === tab.lastSavedData) return; tab.lastSavedData = tab.text; fake.files.set(PATH, tab.text); } };
  fake.views.push(tab);
  /** A sync writes. Obsidian knows of the file first, and the tab reads it later. */
  const sync = (now: string, known: number, read: number) => { fake.files.set(PATH, now); fake.app.vault.adapter.stat.mockImplementation(async () => ({ ...file.stat, mtime: 3000 })); setTimeout(() => { file.stat.mtime = 3000; }, known); setTimeout(() => { tab.lastSavedData = now; tab.text = now.replace(/\r\n/g, '\n'); }, read); };
  return { ...fake, app: fake.app as unknown as App, file: file as unknown as TFile, tab, sync };
}

it('does not write a line of a sync over that the tab has not read yet', async () => {
  const { app, file, files, sync } = open('one\r\ntwo\r\n'); sync('one\r\ntwo\r\nfrom the sync\r\n', 60, 140);
  const saved = saveOpen(app, file); await vi.advanceTimersByTimeAsync(1000); await saved; expect(files.get(PATH)).toContain('from the sync');
});
it('saves what is typed at once when nothing came from outside', async () => { const { app, file, files, tab } = open('one\n'); tab.text = 'one\ntyped'; await saveOpen(app, file); expect(files.get(PATH)).toBe('one\ntyped'); });
it('does not wait for ever for a file that is written all the time', async () => { const { app, file, sync } = open('one\n'); sync('two\n', 1e6, 1e6); let isDone = false; void outsideSeen(app, file).then(() => { isDone = true; }); await vi.advanceTimersByTimeAsync(700); expect(isDone).toBe(true); });
it('gives a note that is open in an editor plain line ends in the same step, and leaves those of any other', async () => {
  const add = (text: string) => `${text}more`, one = open('one\r\ntwo\r\n'), save = vi.spyOn(one.tab, 'save'); await changeNote(one.app, one.file, add); expect(one.files.get(PATH)).toBe('one\ntwo\nmore'); expect(save).not.toHaveBeenCalled();
  const closed = fakeApp({ [PATH]: 'one\r\n' }); await changeNote(closed.app as unknown as App, closed.file(PATH) as unknown as TFile, add); expect(closed.files.get(PATH)).toBe('one\r\nmore');
});
it('writes nothing when there is nothing to change', async () => { const { app, file, files } = open('one\r\n'); await changeNote(app, file, (text) => text); expect(files.get(PATH)).toBe('one\r\n'); });
