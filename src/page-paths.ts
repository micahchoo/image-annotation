import { isImage } from './image-paths';

/**
 * A page of a PDF is a picture like an image file, and stands where a path of an image stands: `Papers/paper.pdf#page=3`. That is
 * how Obsidian writes a link to a page. Only this file knows that such a path is a file and a page. Obsidian finds the file with `fileIn`.
 */
const PAGE = /^(.+\.pdf)#page=([1-9]\d{0,5})$/i;

export const isPdf = (path: string): boolean => /\.pdf$/i.test(path);
/** Whether regions can be on this: an image, or one page of a PDF. */
export const isPicture = (path: string): boolean => isImage(path) || PAGE.test(path);
/** Whether a file holds what regions can be on. */
export const holdsPicture = (path: string): boolean => isImage(path) || isPdf(path);
/** Whether it has no pixels of its own, so that it can be drawn sharp at any size. */
export const isDrawn = (path: string): boolean => /\.svg$/i.test(path) || PAGE.test(path);

export const pagePath = (file: string, page: number): string => `${file}#page=${page}`;
export function pageIn(path: string): { file: string; page: number } | undefined { const parts = PAGE.exec(path); return parts ? { file: parts[1], page: Number(parts[2]) } : undefined; }
/** The file that holds a picture: the PDF of a page, or the image itself. */
export const fileIn = (path: string): string => PAGE.exec(path)?.[1] ?? path;
/** The same picture in another file: the same page, when it is a page. */
export function inFile(path: string, file: string): string { const page = pageIn(path)?.page; return page === undefined ? file : pagePath(file, page); }
/** What an editor opens. Up to version 0.11.0 a tab could be saved with a whole PDF, and Obsidian brings that tab back: it gets the first page. */
export const openedPath = (path: string): string => (isPdf(path) ? pagePath(path, 1) : path);
/** The path after its file was renamed, or after its regions were led to another picture. A PDF can be a `.bak` for a while: its page stays with it. */
export const movedPath = (path: string, from: string, to: string): string => (path === from ? to : path.startsWith(from) && /^#page=\d+$/.test(path.slice(from.length)) ? to + path.slice(from.length) : path);

/** The page that a link names, such as `#page=3` or `#page=3&height=400`. Undefined when it names none. */
export function pageOfLink(link: string): number | undefined {
  const page = /#(?:[^\]|]*&)?page=(\d{1,6})(?=[&\]|]|$)/i.exec(link)?.[1];
  return page && Number(page) > 0 ? Number(page) : undefined;
}

/** A path in words: “Papers/paper.pdf, page 3”. */
export function sayPath(path: string): string { const parts = pageIn(path); return parts ? `${parts.file}, page ${parts.page}` : path; }
/** The name of the file, in words: “paper.pdf, page 3”. */
export const sayName = (path: string): string => { const said = sayPath(path), file = fileIn(path); return said.slice(file.lastIndexOf('/') + 1); };
/** The same without the ending of the file: “paper, page 3”. `parts` is how many names of the path it has. */
export function sayTitle(path: string, parts = 1): string {
  const page = pageIn(path)?.page, name = fileIn(path).replace(/\.[^./]+$/, '').split('/').slice(-parts).join('/');
  return page === undefined ? name : `${name}, page ${page}`;
}
