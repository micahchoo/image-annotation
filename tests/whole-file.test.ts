import { expect, it } from 'vitest';
import { createWhole } from '../src/whole-file';

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
/** A disk on which a write fails after some letters. `other` is what another program puts there at that moment. */
function disk(room: number, other?: string, has: Record<string, string> = {}) {
  const files = new Map(Object.entries(has));
  const app = { vault: {
    createBinary: async (path: string, data: ArrayBuffer) => { if (files.has(path)) throw new Error('File already exists.'); const text = new TextDecoder().decode(data); files.set(path, other ?? text.slice(0, room)); if (text.length > room) throw new Error('no space left'); return { path }; },
    adapter: { exists: async (path: string) => files.has(path), readBinary: async (path: string) => bytes(files.get(path)!), remove: async (path: string) => { files.delete(path); } },
  } };
  return { app: app as never, files };
}
it('makes the file', async () => { const { app, files } = disk(99); expect((await createWhole(app, 'a.png', bytes('picture'))).path).toBe('a.png'); expect(files.get('a.png')).toBe('picture'); });
it('leaves no part of it when the disk is full, and says why it failed', async () => { for (const room of [0, 3]) { const { app, files } = disk(room); await expect(createWhole(app, 'a.png', bytes('picture'))).rejects.toThrow('no space left'); expect(files.size).toBe(0); } });
it('never removes a file that is not ours', async () => {
  const late = disk(3, 'something else'); await expect(createWhole(late.app, 'a.png', bytes('picture'))).rejects.toThrow(); expect(late.files.get('a.png')).toBe('something else');
  const there = disk(99, undefined, { 'a.png': 'pic' }); await expect(createWhole(there.app, 'a.png', bytes('picture'))).rejects.toThrow('already exists'); expect(there.files.get('a.png')).toBe('pic');
});
