import { FuzzySuggestModal, type App } from 'obsidian';
import { once, onePress, type Press } from './one-press';

/** A list to choose from. The key or the click that opened it chooses nothing in it. */
export abstract class OnePressPicker<T> extends FuzzySuggestModal<T> {
  constructor(app: App) { super(app); onePress(this.containerEl); }
  // Obsidian reads Enter for its lists at the window, before any element.
  selectSuggestion(value: Parameters<FuzzySuggestModal<T>['selectSuggestion']>[0], event: Press) { once(event, () => super.selectSuggestion(value, event)); }
}
