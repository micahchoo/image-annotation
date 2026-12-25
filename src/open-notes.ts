import type { App, MarkdownView, TFile } from 'obsidian';

/** Obsidian needs a moment to see what another program wrote. More than half a second is not that. */
const TRIES = 20, REST = 25;

const openIn = (app: App, file: TFile): Array<Partial<MarkdownView>> => app.workspace.getLeavesOfType('markdown').map(({ view }) => view as Partial<MarkdownView>).filter((view) => view.file?.path === file.path);
/** An editor holds a note without the line ends of Windows, and without the mark that some programs put before the text. */
const plain = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

/**
 * Whether Obsidian, and each open tab of a note, have the file as it is on the disk. Obsidian knows of a change some
 * milliseconds before its tabs have the new words, so the words that a tab read or saved last are compared too. Their name
 * is not declared; without it, the date and the size decide.
 */
async function isAsKnown(app: App, file: TFile): Promise<boolean> {
  const stat = await app.vault.adapter.stat(file.path);
  if (stat?.mtime !== file.stat.mtime || stat.size !== file.stat.size) return false;
  const known = openIn(app, file).map((view) => (view as { lastSavedData?: unknown }).lastSavedData).filter((text) => typeof text === 'string');
  if (!known.length) return true;
  const now = plain(await app.vault.read(file));
  return known.every((text) => plain(text) === now);
}

/**
 * Waits until Obsidian has seen what a sync wrote. A tab that has not would write its older text over it at the next save:
 * the line of the sync was gone in 1 of 10 to 20 repairs (0.9.0). A file that never comes to rest is not waited for longer.
 */
export async function outsideSeen(app: App, file: TFile): Promise<void> {
  for (let i = 0; i < TRIES && !await isAsKnown(app, file); i++) await new Promise((done) => { window.setTimeout(done, REST); });
}

/** The text of a note as its owner sees it: what is typed in an open tab and not saved yet is in it. Writes nothing. */
export async function seenText(app: App, file: TFile): Promise<string> {
  const known = await app.vault.read(file), typed = openIn(app, file).filter((view) => view.getMode?.() === 'source').map((view) => view.getViewData?.()).find((text) => text !== undefined && plain(text) !== plain(known));
  return typed ?? known;
}

/** Writes what is typed in the open tabs of a note, so that a change starts from the note as it is seen. A tab with the words of the file writes nothing. */
export async function saveOpen(app: App, file: TFile): Promise<void> {
  const isAhead = async (view: Partial<MarkdownView>) => plain(view.getViewData?.() ?? '') !== plain(await app.vault.read(file));
  for (const view of openIn(app, file)) {
    if (!await isAhead(view)) continue;
    // It has words that the file has not, or the file has words that it has not read yet.
    await outsideSeen(app, file);
    if (await isAhead(view)) await view.save?.();
  }
}

/**
 * Changes a note in one step, and nothing in it but what `change` changes. An editor holds no line ends of Windows. When it
 * reads a file that has them, Obsidian takes that for typing, and puts the next line of a sync together with it wrongly: the
 * line was gone in 1 of 3 tries, also without a plugin. So a note that is open in an editor gets plain ones, as at any save.
 */
export async function changeNote(app: App, file: TFile, change: (text: string) => string): Promise<void> {
  await saveOpen(app, file);
  await app.vault.process(file, (text) => {
    const isEdited = openIn(app, file).some((view) => view.getMode?.() === 'source'), before = isEdited ? text.replace(/\r\n/g, '\n') : text, after = change(before);
    return after === before ? text : after;
  });
}
