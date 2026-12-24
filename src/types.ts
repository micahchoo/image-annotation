import type { TFile } from 'obsidian';

export interface Point { x: number; y: number }
export type Geometry = { type: 'rect'; x: number; y: number; width: number; height: number } | { type: 'polygon'; points: Point[] };
/** An image in the vault, the note it came from, and the web address it was saved from. */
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
export interface RegionEditorOptions {
 source: MediaSource;
 imageUrl: string;
 regions: Region[];
 selectedId?: string;
 onCreate(geometry: Geometry, title: string): Promise<Region>;
 onOpenNote(region: Region): void;
 onUpdate?(region: Region, geometry: Geometry, title: string): Promise<Region>;
 /** A shape is begun, or changed, on the picture that is on the screen now. It can be saved much later. */
 onBegin?(): void;
 /** Deletes, after a question when it cannot be undone later. Returns what to tell the owner, or undefined when the owner cancelled. */
 onDelete?(region: Region): Promise<string | undefined>;
 /** The changes made in this editor. Without it there is no undo. */
 history?: EditorHistory;
 /** The regions as they are now, read after an undo or a redo. */
 currentRegions?(): Region[];
 /** The region that the owner has in hand, as it is now: its note can be renamed, and a copy of the note can come beside it. */
 currentOf?(region: Pick<Region, 'id' | 'notePath'>): Region | undefined;
 /** Tells the owner something when the editor has no room for its status line. */
 notify?(message: string): void;
 onOpenArticle?: () => void;
 onDuplicate?(region: Region): Promise<Region>;
 onInsert?(region: Region): void;
 /** Asks for a note, and adds the region at its end. */
 onInsertElsewhere?(region: Region): void;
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
 destroy(): void;
 select(id: string): void;
 /** Takes the regions as the plugin now reads them, after a change made outside the editor. */
 setRegions(regions: Region[]): void;
 /** The image was renamed or moved, and is now at this address. With `size` the file was written again. */
 setImage(url: string, path: string, size?: { width: number; height: number }): void;
 /** Discards a drawing in progress. False when there was nothing to discard. */
 cancel(): boolean;
 /** Does what a key means in the editor. True when it is the editor's key, so nothing else may act on it. */
 pressKey(event: KeyboardEvent): boolean;
 /** Redraws the selected region's details, after its note changed. */
 refresh(): void;
}
