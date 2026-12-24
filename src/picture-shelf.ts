import type { App } from 'obsidian';

/** `claims` holds what the owner said and what is not settled yet, so that an end of Obsidian does not lose it. */
export type ShelfName = 'images' | 'regions' | 'copies' | 'claims' | 'drafts';
/** Where a device keeps what it remembers of pictures. Records are plain objects, found by a key. */
export interface Shelf {
  all<T>(name: ShelfName): Promise<T[]>;
  keys(name: ShelfName): Promise<string[]>;
  get<T>(name: ShelfName, key: string): Promise<T | undefined>;
  put(name: ShelfName, key: string, record: object): Promise<void>;
  drop(name: ShelfName, key: string): Promise<void>;
  /** Removes everything, and the place itself. */
  destroy(): Promise<void>;
  close(): void;
}

const NAMES: ShelfName[] = ['images', 'regions', 'copies', 'claims'];

/**
 * A database of this device, outside the vault. What a picture looked like is no part of the notes: two devices that
 * wrote it to one file would each overwrite what the other knows. Each vault has its own, named by the id that Obsidian
 * gives the vault on this device. A name that had to be stored somewhere else could be lost, and the database with it.
 */
export class DeviceShelf implements Shelf {
  private opened?: Promise<IDBDatabase>;
  private isClosed = false;
  /** `kind` names a second database, for what must stay when the owner lets the plugin forget the pictures. */
  constructor(private readonly app: App, private readonly kind = '', private readonly names = NAMES) {}

  async all<T>(name: ShelfName): Promise<T[]> { return this.ask(name, 'readonly', (store) => store.getAll() as IDBRequest<T[]>); }
  async keys(name: ShelfName): Promise<string[]> { return (await this.ask(name, 'readonly', (store) => store.getAllKeys())).map(String); }
  async get<T>(name: ShelfName, key: string): Promise<T | undefined> { return this.ask(name, 'readonly', (store) => store.get(key) as IDBRequest<T | undefined>); }
  async put(name: ShelfName, key: string, record: object): Promise<void> { await this.ask(name, 'readwrite', (store) => store.put(record, key)); }
  async drop(name: ShelfName, key: string): Promise<void> { await this.ask(name, 'readwrite', (store) => store.delete(key)); }
  close(): void { this.isClosed = true; this.letGo(); }
  private letGo(): void { void this.opened?.then((database) => database.close(), () => undefined); this.opened = undefined; }

  async destroy(): Promise<void> {
    this.close();
    await new Promise<void>((resolve, reject) => { const asked = window.indexedDB.deleteDatabase(this.name()); asked.onsuccess = () => resolve(); asked.onblocked = () => resolve(); asked.onerror = () => reject(failure(asked)); });
  }

  // Obsidian keeps what it stores for one vault under this id, but does not declare it.
  private name(): string { return `image-annotation-${this.kind}${(this.app as unknown as { appId?: string }).appId ?? this.app.vault.getName()}`; }
  private open(): Promise<IDBDatabase> {
    if (this.isClosed) return Promise.reject(new Error('The memory of pictures is closed.'));
    return this.opened ??= new Promise((resolve, reject) => {
      const asked = window.indexedDB.open(this.name(), 2);
      asked.onupgradeneeded = () => { for (const name of this.names) if (!asked.result.objectStoreNames.contains(name)) asked.result.createObjectStore(name); };
      asked.onsuccess = () => { asked.result.onclose = () => { this.opened = undefined; }; resolve(asked.result); };
      asked.onerror = () => { this.opened = undefined; reject(failure(asked)); };
    });
  }
  /** A system can end the connection while Obsidian is in the background. Then it is opened again. */
  private async begin(name: ShelfName, mode: IDBTransactionMode): Promise<IDBObjectStore> {
    const at = async () => (await this.open()).transaction(name, mode).objectStore(name);
    try { return await at(); } catch (error) { if (this.isClosed) throw error; this.letGo(); return at(); }
  }
  private async ask<T>(name: ShelfName, mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const store = await this.begin(name, mode);
    return new Promise((resolve, reject) => { const asked = act(store); asked.onsuccess = () => resolve(asked.result); asked.onerror = () => reject(failure(asked)); });
  }
}
const failure = (asked: IDBRequest) => new Error(`This device could not keep data of the plugin. ${asked.error?.message ?? ''}`.trim());
