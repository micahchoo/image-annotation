import { ItemView, Modal, type App, type Workspace } from 'obsidian';
import { onePress } from './one-press';

/**
 * The page that a person sees most of in Obsidian's PDF view. Obsidian has no public way to ask, so it is read from what is on the screen:
 * each page is an element with its number. When a later version of Obsidian draws them in another way, this gives nothing, and the owner is asked for the page.
 */
export function pageInFront(view: HTMLElement): number | undefined {
  const box = (view.querySelector('.pdf-viewer-container') ?? view).getBoundingClientRect(); let most = 0, seen: number | undefined;
  for (const page of Array.from(view.querySelectorAll<HTMLElement>('.page[data-page-number]'))) {
    const { left, right, top, bottom } = page.getBoundingClientRect(), number = Number(page.dataset.pageNumber);
    const part = Math.max(0, Math.min(right, box.right) - Math.max(left, box.left)) * Math.max(0, Math.min(bottom, box.bottom) - Math.max(top, box.top));
    if (part > most && Number.isInteger(number) && number > 0) { most = part; seen = number; }
  }
  return seen;
}

/** Puts a button in the header of each PDF view of Obsidian, next to its own. */
export class PdfButtons {
  private readonly made = new Map<ItemView, HTMLElement>();
  constructor(private readonly workspace: Workspace, private readonly press: (view: ItemView) => void) {}
  /** Looks for views that came or went. */
  look() {
    const open = new Set<ItemView>();
    for (const { view } of this.workspace.getLeavesOfType('pdf')) if (view instanceof ItemView) { open.add(view); if (!this.made.has(view)) { const button = view.addAction('scan', 'Mark a region on this page', () => this.press(view)); onePress(button); this.made.set(view, button); } }
    for (const [view, button] of this.made) if (!open.has(view)) { button.remove(); this.made.delete(view); }
  }
  end() { for (const button of this.made.values()) button.remove(); this.made.clear(); }
}

/** Asks for a page of a PDF. */
export class PageModal extends Modal {
  constructor(app: App, private readonly name: string, private readonly count: number, private readonly choose: (page: number) => void, private readonly closed: (modal: Modal) => void) { super(app); onePress(this.containerEl); }
  onOpen() {
    this.setTitle('Which page?'); this.modalEl.addClass('ia-page');
    const form = this.contentEl.createEl('form'), label = form.createEl('label'); label.createDiv({ text: `Page of “${this.name}”, 1 to ${this.count}` });
    const field = label.createEl('input', { type: 'number', value: '1', attr: { min: '1', max: String(this.count), step: '1', inputmode: 'numeric', required: '' } });
    form.createDiv({ cls: 'modal-button-container' }).createEl('button', { text: 'Open the page', cls: 'mod-cta', type: 'submit' });
    // The browser itself says what is wrong with a number that is too large.
    form.addEventListener('submit', (event) => { event.preventDefault(); const page = Number(field.value); if (!Number.isInteger(page) || page < 1 || page > this.count) return; this.close(); this.choose(page); });
    field.focus(); field.select();
  }
  onClose() { this.contentEl.empty(); this.closed(this); }
}
