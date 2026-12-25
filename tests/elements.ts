interface Make { cls?: string; text?: string; value?: string; attr?: Record<string, string> }
const make = (tag: string, { cls, text, value, attr = {} }: Make = {}) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; if (value !== undefined) (el as HTMLOptionElement).value = value; for (const [name, says] of Object.entries(attr)) el.setAttribute(name, says); return el; };

/** What Obsidian adds to every element. */
export function obsidianElements() {
  Object.assign(globalThis, { createEl: make, createDiv: (options: Make) => make('div', options) });
  Object.assign(HTMLElement.prototype, {
    createEl(this: HTMLElement, tag: string, options: Make) { const el = make(tag, options); this.append(el); return el; }, createDiv(this: HTMLElement, options: Make) { return this.createEl('div', options); }, createSpan(this: HTMLElement, options: Make) { return this.createEl('span', options); },
    empty(this: HTMLElement) { this.replaceChildren(); }, addClass(this: HTMLElement, name: string) { this.classList.add(name); }, removeClass(this: HTMLElement, name: string) { this.classList.remove(name); }, toggleClass(this: HTMLElement, name: string, on: boolean) { this.classList.toggle(name, on); }, setText(this: HTMLElement, text: string) { this.textContent = text; },
    hide(this: HTMLElement) { this.style.display = 'none'; }, show(this: HTMLElement) { this.style.display = ''; }, toggle(this: HTMLElement, on: boolean) { this.style.display = on ? '' : 'none'; },
  });
}
