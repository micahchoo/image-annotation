import type { Place } from './sight';
import type { EditorAmount, Opener } from './scan-parts';
import type { TFile } from 'obsidian';

export interface Point { x: number; y: number }
/** `digits` is there only when four decimals are too coarse for the shape: a note then holds this many. */
export type Geometry = ({ type: 'rect'; x: number; y: number; width: number; height: number } | { type: 'polygon'; points: Point[] }) & { digits?: number };
/** An image in the vault, the note it came from, and the web address it was saved from. A page of a PDF is an image too, with a path such as “paper.pdf#page=3”: see page-paths.ts. */
export interface ImageRef { path: string; articlePath?: string; originalUrl?: string }
/** An image with its size in pixels, read when it is opened. */
export interface MediaSource extends ImageRef { width: number; height: number }
/** A region, as read from its region note. The note's name is the title. */
export interface Region { id: string; title: string; notePath: string; source: ImageRef; geometry: Geometry }
/**
 * A region and its note, kept so the note can be brought back exactly. `links` holds the file each
 * link led to: Obsidian changes links when a file moves, but not in a note that is not there.
 */
export interface KeptNote { region: Region; bytes: ArrayBuffer; dates: { ctime: number; mtime: number }; image?: TFile; article?: TFile; links: Map<string, TFile> }
/** A note brought back. `region` is undefined when its image is not in the vault; `followed` counts the links changed. */
export interface RestoredNote { note: KeptNote; region?: Region; followed: number }
/**
 * What keeps a region from being shown, named for the part that is wrong:
 * - `image`: the image is not in the vault, or the link now finds another image with its name;
 * - `link`: the image property names no image;
 * - `shape`: the shape is not one inside the image;
 * - `id`: there is no region_id;
 * - `properties`: the properties cannot be read at all;
 * - `hidden`: the note's name starts with a dot, so Obsidian does not show it;
 * - `picture`: it is shown, but its file holds another picture now, and it can be on the wrong part.
 */
export type Fault = 'image' | 'link' | 'shape' | 'id' | 'properties' | 'hidden' | 'picture';
/** A region note that cannot be read as a region, and why. It is shown, never guessed at. */
export interface BrokenRegion {
 /** Its region_id. Made from its path when it has none, or when it cannot be read. */
 id: string; notePath: string; fault: Fault;
 /** The reason, in words for the owner. */
 problem: string;
 /** What the property that is wrong holds, as read. A repair goes on only while it still does. */
 found?: string;
 /** Its image: where it is, or where it was when it was last there. */
 imagePath?: string;
 /** The region_id that the note had, or still has in lines that cannot be read. No other note may take it. */
 holds?: string;
 /** Another image with the name of its own, which its link finds now though nobody changed the link. */
 takenBy?: string;
 /** Its shape, when that can be read. */
 geometry?: Geometry;
}
/** What a region note held when it could last be read. It is what a repair proposes from. */
export interface LastKnown { id: string; image: string; geometry: Geometry; /** The link that led to the image, as the note held it. */ link?: string }
/** One or more whole lines of a note's properties, as they were and as they are now, with the line ends of the file. */
export interface LineChange { file: TFile; id: string; before: string; after: string; /** What was known of the note before, so that an undo brings the question back too. */ last?: LastKnown; /** The regions were led to another image: that they are right on the picture in it. */ answer?: Answer }
/** A hidden note given a name that Obsidian shows. */
export interface NoteMove { from: string; to: string }
/** What the owner said about a picture that changed: that the shapes are right on it. Taken back and said again with the change it came with. */
export interface Answer { undo(): void; redo(): void }
/** An answer that changed no note. */
export interface AnswerOnly { answer: Answer }
export type NoteChange = LineChange | NoteMove | AnswerOnly;
/**
 * Every image path the regions use, frozen, from the store. Media cleanup may
 * hold one across a whole operation and read it once: the store hands over a
 * new object when the regions change and the same one until then.
 */
export interface PathSnapshot { readonly paths: readonly string[] }
/** What an undo or a redo did: the region to show, when there still is one, and what to tell the owner. */
export interface HistoryStep { region?: Region; message: string }
export interface EditorHistory {
 /** What the next step is about, such as “move of “Eyes””. Undefined when there is none. */
 next(way: 'undo' | 'redo'): string | undefined;
 /** Takes the step. Undefined when there was none. Throws the reason when it is not safe; then nothing changed. */
 undo(): Promise<HistoryStep | undefined>;
 redo(): Promise<HistoryStep | undefined>;
}
/**
 * What the owner has begun in an editor and not saved: a shape, a name, numbers. It is kept on this
 * device at each step, so that a closed tab or the end of Obsidian does not take it away.
 * Places are fractions of the image.
 */
/** A region as it was when something was begun on it: which one, and what it held. `shape` is as the note has it. */
export type Origin = Pick<Region, 'id' | 'notePath' | 'title'> & { shape: string };
export interface Draft {
 tool: 'select' | 'rect' | 'polygon';
 /** The points of a polygon that is not finished. */
 points?: Point[];
 /** The first corner of a rectangle that is not finished, and where the crosshair is. */
 corner?: Point; cursor?: Point;
 /** A copy of a shape on its way to its place. */
 carried?: Geometry;
 /** A finished shape that has no name yet, and what was typed as its name. */
 shape?: Geometry; name?: string;
 /** Whether a point came from the keyboard, so that all places are exact. */
 isKeyed?: boolean;
 /** The region that gets this shape, or these numbers. */
 region?: Origin;
 /** What was typed in the field of numbers. */
 numbers?: string;
 /** A new name that was being typed in the list. */
 rename?: Origin & { name: string };
 /** New names that wait in the rows of their regions, because their fields were left before they were saved. */
 names?: Array<Origin & { name: string }>;
 /** The file as it was when the shape was begun. */
 seen?: string;
}
export interface RegionEditorOptions {
 source: MediaSource;
 imageUrl: string;
 regions: Region[];
 selectedId?: string;
 /** Where the owner looked when this tab was seen last. */
 view?: Place;
 /** The owner looks at another place, or from another distance. */
 onView?(): void;
 onCreate(geometry: Geometry, title: string): Promise<Region>;
 onOpenNote(region: Region): void;
 /** Saves with the same `movement` in a row are one step to undo. */
 onUpdate?(region: Region, geometry: Geometry, title: string, movement?: object): Promise<Region>;
 /** A shape is begun, or changed, on the picture that is on the screen now. It can be saved much later. */
 onBegin?(): void;
 /** Deletes, after a question when it cannot be undone later. Returns what to tell the owner, or undefined when the owner cancelled. */
 onDelete?(region: Region): Promise<string | undefined>;
 /** What is begun and not saved, at each step of it. Undefined when there is nothing. */
 onDraft?(draft: Draft | undefined): void;
 /** Shows the table of keys. */
 onKeys?(): void;
 /** Whether the owner, or Obsidian, uses this key for a command. The editor then leaves it alone. */
 isTaken?(event: KeyboardEvent): boolean;
 /** False when the owner is in another tab: then the editor takes no focus. */
 isInFront?(): boolean;
 /** The changes made in this editor. Without it there is no undo. */
 history?: EditorHistory;
 /** The regions as they are now, read after an undo or a redo. */
 currentRegions?(): Region[];
 /** The region that the owner has in hand, as it is now: its note can be renamed, and a copy of the note can come beside it. */
 currentOf?(region: Pick<Region, 'id' | 'notePath'>): Region | undefined;
 /** Tells the owner something when the editor has no room for its status line. */
 notify?(message: string): void;
 onOpenArticle?: () => void;
 /** Draws the parts of an image that no file holds: a page of a PDF. `imageUrl` then only has its size. */
 drawn?: { opener(): Promise<Opener>; amount: EditorAmount };
 /** The PDF that the page is in. */
 pages?: { page: number; count: number; go: (page: number) => void; /** So many pages on from the one that was asked for last. */ step: (by: number) => void; openFile: () => void };
 onDuplicate?(region: Region): Promise<Region>;
 onInsert?(region: Region): void;
 /** Asks for a note, and adds the region at its end. */
 onInsertElsewhere?(region: Region): void;
 /** Lets the owner choose another region, and shows the two beside each other. */
 onCompare?(region: Region): void;
 /** Makes a picture of the image with a number on each region. */
 onNumbered?(): void;
 /** The name of the note an insert would go into, or undefined when no note is open. Never a region's own note. */
 insertTarget?(): string | undefined;
 /** What a region dragged from the list drops into a note as. */
 dragText?(region: Region): string;
 /** Fills the selected region's row in the list. */
 renderDetails?(region: Region, el: HTMLElement): void;
 /** Says above the list what the list cannot show. Asked again when the regions change. */
 renderNotice?(el: HTMLElement): void;
}
export interface RegionEditorHandle {
 /** Returns the save of a drawn shape that is still under way. */
 destroy(): Promise<void> | undefined;
 select(id: string): void;
 /** Takes the regions as the plugin now reads them, after a change made outside the editor. */
 setRegions(regions: Region[]): void;
 /** The image was renamed or moved, and is now at this address. With `size` the file was written again. */
 setImage(url: string, path: string, size?: { width: number; height: number }): void;
 /** The PDF has another number of pages now, or there is something to say about the page that was asked for: that it is being opened, or that it does not come. */
 setPages(news: { count: number } | { says?: string; isOpening: boolean }): void;
 /** Discards a drawing in progress. False when there was nothing to discard. */
 cancel(): boolean;
 /** Does what a key means in the editor. True when it is the editor's key, so nothing else may act on it. */
 pressKey(event: KeyboardEvent): boolean;
 /** Puts back what was begun and not saved. `isChanged`: on another picture than the one now on the screen. False when something else is under way. */
 resume(draft: Draft, isChanged: boolean): boolean;
 /** Where the owner looks. Undefined while the whole image is in view. */
 readonly view: Place | undefined;
 /** The tab has another size, or is in another place of the window. */
 resized(): void;
 /** Shows a region close up, and says how to see the whole image. Not while something is drawn or typed. */
 lookAt(id: string): void;
 /** Saves a step that a held key has not finished. */
 flush(): Promise<void>;
 /** Gives the image the focus, or the field that is open. */
 focus(): void;
 /** Redraws the selected region's details, after its note changed. */
 refresh(): void;
}
