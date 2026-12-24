import { PluginSettingTab, TFolder, type App, type EventRef, type SettingDefinitionItem, type TAbstractFile } from 'obsidian';
import type ImageAnnotationPlugin from './main';

export interface Settings { regionFolder: string; /** Whether to remember what pictures look like, and to say when one changes. */ watchPictures: boolean }
export const DEFAULT_SETTINGS: Settings = { regionFolder: 'Regions', watchPictures: true };
type ControlKey = keyof Settings;

/**
 * Declared, never drawn: Obsidian renders the definitions and indexes them for settings search.
 * Every folder is a dropdown of the vault's folders, because a typed folder can name nothing.
 */
export class SettingsTab extends PluginSettingTab {
  constructor(app: App, private plugin: ImageAnnotationPlugin) { super(app, plugin); }

  override getSettingDefinitions(): SettingDefinitionItem<ControlKey>[] {
    const current = this.plugin.settings.regionFolder;
    const folders = [...new Set([current, DEFAULT_SETTINGS.regionFolder, ...this.app.vault.getAllFolders(false).map((folder) => folder.path)])].sort();
    return [{
      name: 'Region folder',
      desc: 'New region notes go here. The folder is made with the first region. Moving a note later does not change its region.',
      aliases: ['regions', 'region notes'],
      control: { type: 'dropdown', key: 'regionFolder', defaultValue: DEFAULT_SETTINGS.regionFolder, options: Object.fromEntries(folders.map((folder) => [folder, folder])) },
    }, {
      name: 'Notice changed pictures',
      desc: 'Tells you when an image file holds another picture than the one you marked regions on. It does not see small changes, such as another digit in a table. For this, the plugin keeps a small copy of each image with regions, on this device only. When you turn this off, the copies and your answers about changed pictures are deleted.',
      aliases: ['pictures', 'image changed', 'small copies'],
      control: { type: 'toggle', key: 'watchPictures', defaultValue: DEFAULT_SETTINGS.watchPictures },
    }];
  }

  override getControlValue(key: string): unknown {
    return key === 'regionFolder' || key === 'watchPictures' ? this.plugin.settings[key] : undefined;
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    // An emptied folder falls back to the default rather than storing '' and reaching nothing.
    if (key === 'regionFolder') this.plugin.settings.regionFolder = typeof value === 'string' && value ? value : DEFAULT_SETTINGS.regionFolder;
    if (key === 'watchPictures') this.plugin.settings.watchPictures = value === true;
    await this.plugin.saveData(this.plugin.settings);
    if (key === 'watchPictures') await this.plugin.watchPictures();
  }
}

/**
 * Obsidian reads the definitions once, when the tab is added, before the vault's folders are
 * indexed, and draws that copy on every open. Read them again once the vault is ready and
 * whenever a folder is made, removed or renamed, or the dropdown offers only its current value.
 */
export function keepFoldersFresh(app: App, tab: { update(): void }, register: (ref: EventRef) => void): void {
  app.workspace.onLayoutReady(() => {
    tab.update();
    const refresh = (file: TAbstractFile) => { if (file instanceof TFolder) tab.update(); };
    register(app.vault.on('create', refresh));
    register(app.vault.on('delete', refresh));
    register(app.vault.on('rename', refresh));
  });
}
