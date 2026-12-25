import { vi } from 'vitest';
import { parse } from 'yaml';

/** A vault that keeps notes as text and reads properties the way Obsidian's cache does, for the flat YAML a region note uses. */
export function fakeApp(notes: Record<string, string>, given = ['Media/pic.jpg', 'Media/other.jpg'], sizes: Record<string, number> = {}) {
  const images = [...given];
  const files = new Map(Object.entries(notes));
  const known = new Map<string, object>();
  /** One object per path, as Obsidian keeps. */
  const file = (path: string) => { if (!known.has(path)) known.set(path, fresh(path)); return known.get(path) as ReturnType<typeof fresh>; };
  const fresh = (path: string) => ({ path, name: path.split('/').pop()!, basename: path.split('/').pop()!.replace(/\.md$/, ''), extension: path.split('.').pop()!, parent: { path: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/' }, stat: { ctime: 1000, mtime: 2000, size: sizes[path] } });
  /** Obsidian keeps the object of a file it renames, and makes a new one for a file that comes back. */
  const rename = (from: string, to: string) => { const moved = file(from); known.delete(from); Object.assign(moved, fresh(to)); known.set(to, moved); };
  const moveImage = (from: string, to: string) => { images.splice(images.indexOf(from), 1, to); rename(from, to); };
  const removeImage = (path: string) => { images.splice(images.indexOf(path), 1); known.delete(path); };
  const properties = (text: string): Record<string, unknown> | undefined => {
    const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!match) return undefined;
    try { return parse(match[1]) as Record<string, unknown>; } catch { return undefined; }
  };
  /** The first section, as Obsidian's cache names it: enough to tell a note whose properties do not parse. */
  const sections = (text: string) => {
    const lines = text.split(/\r?\n/), found: Array<{ type: string; position: { start: { line: number }; end: { line: number } } }> = [], close = lines.indexOf('---', 1);
    const add = (type: string, start: number, end: number) => found.push({ type, position: { start: { line: start }, end: { line: end } } });
    let line = 0;
    if (lines[0] === '---') { if (close > 0) { add('yaml', 0, close); line = close + 1; } else { add('thematicBreak', 0, 0); line = 1; } }
    for (; line < lines.length; line++) {
      const fence = /^(```+|~~~+)/.exec(lines[line])?.[1];
      if (!fence) { if (lines[line] && found.at(-1)?.type !== 'paragraph') add('paragraph', line, line); continue; }
      const start = line; do line++; while (line < lines.length && !lines[line].startsWith(fence));
      add('code', start, line);
    }
    return found.length ? found : undefined;
  };
  const trashed: string[] = [];
  /** Notes on the disk that Obsidian does not list. */
  const hidden: Record<string, string> = {};
  const views: object[] = [];
  const app = {
    vault: {
      getMarkdownFiles: () => [...files.keys()].map(file),
      getFiles: () => [...files.keys(), ...images].map(file),
      getAllLoadedFiles: () => { const paths = [...files.keys(), ...images], folders = new Set(paths.flatMap((path) => path.split('/').slice(0, -1).map((_, at, parts) => parts.slice(0, at + 1).join('/')))); return [...[...folders].map((path) => ({ path, name: path.split('/').at(-1)! })), ...paths.map(file)]; },
      getAbstractFileByPath: (path: string) => (files.has(path) || images.includes(path) ? file(path) : path === 'Regions' ? { path, children: [] } : null),
      create: vi.fn(async (path: string, text: string) => { files.set(path, text); return file(path); }),
      createFolder: vi.fn(async () => undefined),
      createBinary: vi.fn(async (path: string, bytes: ArrayBuffer, _dates?: { ctime?: number; mtime?: number }) => { files.set(path, new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)); return file(path); }),
      read: async (f: { path: string }) => files.get(f.path)!,
      cachedRead: vi.fn(async (f: { path: string }) => files.get(f.path)!),
      readBinary: async (f: { path: string }) => new TextEncoder().encode(files.get(f.path)!).buffer,
      process: async (f: { path: string }, edit: (text: string) => string) => { files.set(f.path, edit(files.get(f.path)!)); },
      adapter: {
        /** As Obsidian knows it. A test that lets a sync write gives another answer here. */
        stat: vi.fn(async (path: string): Promise<{ mtime: number; size?: number } | null> => (files.has(path) || images.includes(path) ? { ...file(path).stat } : null)),
        exists: async (path: string) => files.has(path) || path in hidden,
        list: vi.fn(async (folder: string) => ({ folders: [], files: Object.keys(hidden).filter((path) => path.startsWith(`${folder}/`)) })),
        read: async (path: string) => hidden[path],
        rename: async (from: string, to: string) => { if (from in hidden) { files.set(to, hidden[from]); delete hidden[from]; } else { hidden[to] = files.get(from)!; files.delete(from); known.delete(from); } },
      },
    },
    metadataCache: {
      resolvedLinks: {} as Record<string, Record<string, number>>,
      getFileCache: (f: { path: string }) => {
        const text = files.get(f.path) ?? '', body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
        return { frontmatter: properties(text), sections: sections(text), embeds: [...body.matchAll(/!\[\[([^\]|]+)/g)].map((m) => ({ link: m[1] })) };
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
  return { app, files, images, trashed, file, views, hidden, moveImage, removeImage };
}

/** A region note with words in it. */
export const eyes = ['---', 'image: "[[pic.jpg]]"', 'shape: "rect 0.1 0.2 0.3 0.4"', 'region_id: "r-1"', '---', '```image-region', '```', '', 'What the eyes show.', ''].join('\n');
