import { Platform, type App } from 'obsidian';
import type { ImageFiles } from './region-crops';
import { fileIn, pageIn } from './page-paths';
import type { PdfPages } from './pdf-pages';
import { isFile } from './store';

/** Pixels of an image that a phone opens for its regions. 200 MB, as in the editor. */
const PHONE_PIXELS = 50e6;

/** The images of the vault, for what cuts regions out of them. `size` tells how large one is without opening it. */
export function vaultImages(app: App, pages: () => PdfPages, size: (path: string) => Promise<{ width: number; height: number }>): ImageFiles {
  const file = (path: string) => { const found = app.vault.getAbstractFileByPath(fileIn(path)); return isFile(found) ? found : undefined; };
  return {
    stamp: (path) => { const image = file(path); return image && `${image.stat.mtime} ${image.stat.size}`; },
    bytes: (path) => file(path)?.stat.size ?? 0,
    read: async (path) => (pageIn(path) ? { size: await size(path), draw: (cut) => pages().draw(path, cut) } : new Blob([await app.vault.readBinary(file(path)!)])),
    points: async (path) => { if (pageIn(path)) return 0; const { width, height } = await size(path); return width * height; },
    most: Platform.isMobile ? PHONE_PIXELS : Infinity,
  };
}
