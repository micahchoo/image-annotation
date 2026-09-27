// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', () => ({ requestUrl: vi.fn(), normalizePath: (path: string) => path, TFile: class TFile {} }));

import { requestUrl, TFile } from 'obsidian';
import { prepareImage, snapshotName } from '../src/media';

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
async function sha(buffer: ArrayBuffer) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))).map((b) => b.toString(16).padStart(2, '0')).join(''); }

/** A vault that stores binaries by path, with files that pass `instanceof TFile`. */
function fakeVault(existing: Record<string, ArrayBuffer> = {}) {
  const files = new Map(Object.entries(existing));
  const file = (path: string) => Object.assign(new (TFile as unknown as new () => object)(), { path, name: path.split('/').pop()!, extension: path.split('.').pop()! });
  const vault = {
    getAbstractFileByPath: (path: string) => (files.has(path) ? file(path) : path === 'Image Annotation/Media' || path === 'Image Annotation' ? { path, children: [] } : null),
    getFiles: () => [...files.keys()].map(file),
    createFolder: vi.fn(async () => undefined),
    createBinary: vi.fn(async (path: string, data: ArrayBuffer) => { files.set(path, data); return file(path); }),
    readBinary: async (f: { path: string }) => files.get(f.path)!,
    getResourcePath: (f: { path: string }) => `app://${f.path}`,
  };
  return { app: { vault, metadataCache: { getFirstLinkpathDest: () => null } } as never, files, vault };
}

function serve(body: ArrayBuffer) {
  const request = vi.mocked(requestUrl); request.mockReset();
  request.mockResolvedValueOnce({ status: 405, headers: {} } as never);
  request.mockResolvedValueOnce({ headers: { 'content-type': 'image/jpeg' }, arrayBuffer: body } as never);
}

beforeEach(() => {
  (globalThis as unknown as { Image: unknown }).Image = class { naturalWidth = 40; naturalHeight = 30; onload?: () => void; set src(_: string) { setTimeout(() => this.onload?.(), 0); } };
});

describe('the name of a snapshot', () => {
  it('is the source note, then "image", then four characters of the content hash', () => {
    expect(snapshotName('Clippings/Sydney Smith on Low Spirits.md', 'b2df573da602', 'jpg')).toBe('Sydney Smith on Low Spirits - image - b2df.jpg');
  });

  it('says "Web image" when there is no source note, and never runs past a file name’s length', () => {
    expect(snapshotName(undefined, 'b2df573da602', 'png')).toBe('Web image - image - b2df.png');
    expect(snapshotName(`${'x'.repeat(300)}.md`, 'b2df573da602', 'png').length).toBeLessThanOrEqual(170);
  });
});

describe('saving a web image', () => {
  const article = 'Clippings/Sydney Smith.md';

  it('names the snapshot after the note it came from', async () => {
    const picture = bytes('portrait'); serve(picture);
    const { app, files } = fakeVault();
    const source = await prepareImage(app, { value: 'https://example.org/p.jpg', label: 'p', articlePath: article });
    expect(source.path).toBe(`Image Annotation/Media/Sydney Smith - image - ${(await sha(picture)).slice(0, 4)}.jpg`);
    expect(files.size).toBe(1);
  });

  it('reuses the snapshot when a second note shows the same picture', async () => {
    const picture = bytes('portrait');
    const first = `Image Annotation/Media/Sydney Smith - image - ${(await sha(picture)).slice(0, 4)}.jpg`;
    serve(picture);
    const { app, vault } = fakeVault({ [first]: picture });
    const source = await prepareImage(app, { value: 'https://example.org/p.jpg', label: 'p', articlePath: 'Clippings/Another essay.md' });
    expect(source.path).toBe(first);
    expect(vault.createBinary).not.toHaveBeenCalled();
  });

  it('reuses an old snapshot named with the whole hash', async () => {
    const picture = bytes('portrait');
    const old = `Image Annotation/Media/${await sha(picture)}.jpg`;
    serve(picture);
    const { app, vault } = fakeVault({ [old]: picture });
    expect((await prepareImage(app, { value: 'https://example.org/p.jpg', label: 'p', articlePath: article })).path).toBe(old);
    expect(vault.createBinary).not.toHaveBeenCalled();
  });

  it('keeps two different pictures apart when their four characters agree', async () => {
    const picture = bytes('portrait');
    const hash = await sha(picture);
    const taken = `Image Annotation/Media/Sydney Smith - image - ${hash.slice(0, 4)}.jpg`;
    serve(picture);
    const { app } = fakeVault({ [taken]: bytes('a different picture') });
    expect((await prepareImage(app, { value: 'https://example.org/p.jpg', label: 'p', articlePath: article })).path).toBe(`Image Annotation/Media/Sydney Smith - image - ${hash.slice(0, 8)}.jpg`);
  });
});
