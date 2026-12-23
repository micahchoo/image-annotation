export interface Point { x: number; y: number }
export type Geometry = { type: 'rect'; x: number; y: number; width: number; height: number } | { type: 'polygon'; points: Point[] };
/** An image in the vault, the note it came from, and the web address it was saved from. */
export interface ImageRef { path: string; articlePath?: string; originalUrl?: string }
/** An image with its size in pixels, read when it is opened. */
export interface MediaSource extends ImageRef { width: number; height: number }
/** A region, as read from its region note. The note's name is the title. */
export interface Region { id: string; title: string; notePath: string; source: ImageRef; geometry: Geometry }
/** A region note whose image or shape cannot be read. It is shown, never guessed at. */
export interface BrokenRegion { id: string; notePath: string; problem: string }
/**
 * Every image path the regions use, frozen, from the store. Media cleanup may
 * hold one across a whole operation and read it once: the store hands over a
 * new object when the regions change and the same one until then.
 */
export interface PathSnapshot { readonly paths: readonly string[] }
export interface RegionEditorOptions {
 source: MediaSource;
 imageUrl: string;
 regions: Region[];
 selectedId?: string;
 onCreate(geometry: Geometry, title: string): Promise<Region>;
 onOpenNote(region: Region): void;
 onUpdate?(region: Region, geometry: Geometry, title: string): Promise<Region>;
 /** Asks the owner, then deletes. False when the owner cancelled. */
 onDelete?(region: Region): Promise<boolean>;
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
}
export interface RegionEditorHandle {
 destroy(): void;
 select(id: string): void;
 /** Takes the regions as the plugin now reads them, after a change made outside the editor. */
 setRegions(regions: Region[]): void;
 /** Discards a drawing in progress. False when there was nothing to discard. */
 cancel(): boolean;
 /** Does what a key means in the editor. True when it is the editor's key, so nothing else may act on it. */
 pressKey(event: KeyboardEvent): boolean;
 /** Redraws the selected region's details, after its note changed. */
 refresh(): void;
}
