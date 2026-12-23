import { vi } from 'vitest';

/** A vault that keeps notes as text and reads properties the way Obsidian's cache does, for the flat YAML a region note uses. */
export function fakeApp(notes: Record<string, string>, given = ['Media/pic.jpg', 'Media/other.jpg']) {
  const images = [...given];
  const files = new Map(Object.entries(notes));
  const known = new Map<string, object>();
  /** One object per path, as Obsidian keeps. */
  const file = (path: string) => { if (!known.has(path)) known.set(path, fresh(path)); return known.get(path) as ReturnType<typeof fresh>; };
  const fresh = (path: string) => ({ path, name: path.split('/').pop()!, basename: path.split('/').pop()!.replace(/\.md$/, ''), extension: path.split('.').pop()!, parent: { path: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/' }, stat: { ctime: 1000, mtime: 2000 } });
  /** Obsidian keeps the object of a file it renames, and makes a new one for a file that comes back. */
  const rename = (from: string, to: string) => { const moved = file(from); known.delete(from); Object.assign(moved, fresh(to)); known.set(to, moved); };
  const moveImage = (from: string, to: string) => { images.splice(images.indexOf(from), 1, to); rename(from, to); };
  const removeImage = (path: string) => { images.splice(images.indexOf(path), 1); known.delete(path); };
  const properties = (text: string) => {
    const match = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!match) return undefined;
    return Object.fromEntries(match[1].split('\n').map((line) => { const at = line.indexOf(': '); const raw = line.slice(at + 2); return [line.slice(0, at), raw.startsWith('"') ? JSON.parse(raw) : raw.replace(/ +#.*$/, '')]; }));
  };
  const trashed: string[] = [];
  const views: object[] = [];
  const app = {
    vault: {
      getMarkdownFiles: () => [...files.keys()].map(file),
      getFiles: () => [...files.keys(), ...images].map(file),
      getAbstractFileByPath: (path: string) => (files.has(path) || images.includes(path) ? file(path) : path === 'Regions' ? { path, children: [] } : null),
      create: vi.fn(async (path: string, text: string) => { files.set(path, text); return file(path); }),
      createFolder: vi.fn(async () => undefined),
      createBinary: vi.fn(async (path: string, bytes: ArrayBuffer, _dates?: { ctime?: number; mtime?: number }) => { files.set(path, new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)); return file(path); }),
      read: async (f: { path: string }) => files.get(f.path)!,
      readBinary: async (f: { path: string }) => new TextEncoder().encode(files.get(f.path)!).buffer,
      process: async (f: { path: string }, edit: (text: string) => string) => { files.set(f.path, edit(files.get(f.path)!)); },
      adapter: { exists: async (path: string) => files.has(path) },
    },
    metadataCache: {
      resolvedLinks: {} as Record<string, Record<string, number>>,
      getFileCache: (f: { path: string }) => {
        const text = files.get(f.path) ?? '', body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
        return { frontmatter: properties(text), embeds: [...body.matchAll(/!\[\[([^\]|]+)/g)].map((m) => ({ link: m[1] })) };
      },
      fileToLinktext: (f: { path: string }, _from: string, omitMd: boolean) => (omitMd ? f.path.replace(/\.md$/, '') : f.path),
      getFirstLinkpathDest: (link: string) => { const path = [...images, ...files.keys()].find((p) => p === link || p === `${link}.md` || p.endsWith(`/${link}`) || p.endsWith(`/${link}.md`)); return path ? file(path) : null; },
    },
    workspace: { getLeavesOfType: () => views.map((view) => ({ view })) },
    fileManager: {
      processFrontMatter: vi.fn(async (f: { path: string }, edit: (p: Record<string, unknown>) => void) => {
        const text = files.get(f.path)!; const p = properties(text)!; edit(p);
        const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
        files.set(f.path, `---\n${Object.entries(p).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n${body}`);
      }),
      renameFile: vi.fn(async (f: { path: string }, to: string) => { const from = f.path; files.set(to, files.get(from)!); files.delete(from); rename(from, to); }),
      trashFile: vi.fn(async (f: { path: string }) => { trashed.push(f.path); files.delete(f.path); known.delete(f.path); }),
    },
  };
  return { app, files, trashed, file, views, moveImage, removeImage };
}

/** A region note with words in it. */
export const eyes = ['---', 'image: "[[pic.jpg]]"', 'shape: "rect 0.1 0.2 0.3 0.4"', 'region_id: "r-1"', '---', '```image-region', '```', '', 'What the eyes show.', ''].join('\n');
