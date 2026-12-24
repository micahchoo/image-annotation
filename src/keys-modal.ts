import { Modal, Platform } from 'obsidian';
import { KEY_TABLE } from './editor-keys';

/** The keys of the editor, as a table. Escape closes it, and the focus goes back to where it was. */
export class KeysModal extends Modal {
  onOpen() {
    this.setTitle('Keys in the image editor');
    this.contentEl.addClass('ia-keys');
    for (const { title, keys } of KEY_TABLE) {
      const table = this.contentEl.createEl('table'); table.createEl('caption', { text: title });
      const body = table.createEl('tbody');
      for (const [key, does] of keys) {
        const row = body.createEl('tr'); row.createEl('th', { text: Platform.isMacOS ? key.replace(/Ctrl/g, 'Cmd') : key, attr: { scope: 'row' } }); row.createEl('td', { text: does });
      }
    }
    // A table has nothing to press. With the focus on it, the arrow keys scroll it and a screen reader reads it.
    this.contentEl.tabIndex = 0; this.contentEl.focus({ preventScroll: true });
  }
  onClose() { this.contentEl.empty(); }
}
