import type { App, TFile } from 'obsidian';

/**
 * Makes a file, or leaves none. When the disk is full, Obsidian's `createBinary` fails and leaves the part that it wrote, which looks like
 * a picture and cannot be opened. That part is removed only when it is surely ours: the beginning of our bytes, and not all of them.
 */
export async function createWhole({ vault }: App, path: string, bytes: ArrayBuffer): Promise<TFile> {
  const wasThere = await vault.adapter.exists(path);
  try { return await vault.createBinary(path, bytes); }
  catch (error) {
    try {
      const part = !wasThere && await vault.adapter.exists(path) ? new Uint8Array(await vault.adapter.readBinary(path)) : undefined, whole = new Uint8Array(bytes);
      if (part && part.length < whole.length && part.every((byte, at) => byte === whole[at])) await vault.adapter.remove(path);
    } catch { /* The first failure says more. */ }
    throw error;
  }
}
