/** What counts as an image, by path: the one list, with any query or fragment ignored. */
export const isImage = (path: string): boolean => /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(path.split(/[?#]/)[0]);

/** An HTML image tag and its `src`. Read from article text and from notes during cleanup. */
export const IMG_TAG = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;

/** The source note's name inside a snapshot's name, `<source note> - image - b2df.jpg`, or undefined. */
export const snapshotSourceName = (path: string): string | undefined => /^(.+) - image - [0-9a-f]{4,64}\.[a-z]+$/i.exec(path.split('/').pop() ?? '')?.[1];
