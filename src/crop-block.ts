import { setIcon, setTooltip } from 'obsidian';
import type { BrokenRegion, Region } from './types';
import { cropBox } from './geometry';

/** What the crop block needs from the plugin. */
export interface CropHost {
  regionAt(notePath: string): Region | BrokenRegion | undefined;
  resourceUrl(path: string): string;
  imageSize(url: string): Promise<{ width: number; height: number }>;
  openRegion(id: string): void;
  openRepair(notePath: string): void;
  /** What to say when the image holds another picture than the one the region was on. */
  pictureWord(notePath: string): string | undefined;
}

function message(el: HTMLElement, text: string, cls = 'region-crop-message') {
  el.replaceChildren(); el.createEl('p', { cls, text });
}

/** Says why the crop is not there, and leads to where it can be repaired. */
function broken(host: CropHost, notePath: string, el: HTMLElement, problem: string) {
  message(el, problem, 'region-crop-message ia-error');
  const repair = el.createEl('button', { cls: 'region-crop-repair', text: 'Repair…' });
  repair.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); host.openRepair(notePath); });
}

/**
 * Draws the region of the note at `notePath`: the part of its image inside the shape, and a
 * button that opens it in the editor. Inside an embed, `notePath` is the embedded note, so an
 * embed shows the crop of the region it names.
 */
export async function renderCrop(host: CropHost, notePath: string, el: HTMLElement): Promise<void> {
  const region = host.regionAt(notePath);
  if (!region) { message(el, 'This block shows a region’s crop. It works only in a region note.'); return; }
  if ('problem' in region) { broken(host, notePath, el, region.problem); return; }
  const url = host.resourceUrl(region.source.path);
  if (!url) { broken(host, notePath, el, `The image “${region.source.path}” is not in this vault.`); return; }
  const size = await host.imageSize(url);
  // Another picture was put in the file while this one was opened.
  if (host.resourceUrl(region.source.path) !== url) return renderCrop(host, notePath, el);
  const box = cropBox(region.geometry, size.width, size.height);

  const figure = createEl('figure', { cls: 'region-crop' });
  const svg = figure.createSvg('svg', { cls: 'region-crop-image', attr: { viewBox: `${box.x} ${box.y} ${Math.max(box.width, 1e-6)} ${Math.max(box.height, 1e-6)}`, role: 'img', 'aria-label': region.title, 'data-tooltip-delay': '0' } });
  // Wide enough to read, never taller than a screenful: the aspect ratio does the rest.
  svg.style.aspectRatio = `${box.width} / ${box.height}`;
  const image = svg.createSvg('image', { attr: { href: url, x: 0, y: 0, width: size.width, height: size.height, preserveAspectRatio: 'none' } });
  if (region.geometry.type === 'polygon') {
    const clip = svg.createSvg('defs').createSvg('clipPath', { attr: { id: `region-crop-${region.id}-${Math.random().toString(36).slice(2, 8)}` } });
    clip.createSvg('polygon', { attr: { points: region.geometry.points.map((p) => `${p.x * size.width},${p.y * size.height}`).join(' ') } });
    image.setAttribute('clip-path', `url(#${clip.id})`);
  }
  const open = figure.createEl('button', { cls: 'clickable-icon region-crop-open', attr: { 'aria-label': 'Open in editor' } });
  setIcon(open, 'scan'); setTooltip(open, 'Open in editor');
  open.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); host.openRegion(region.id); });
  el.replaceChildren(figure);
  const word = host.pictureWord(notePath);
  if (!word) return;
  const said = el.createDiv({ cls: 'region-crop-changed' });
  said.createSpan({ text: word });
  said.createEl('button', { text: 'Look…' }).addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); host.openRepair(notePath); });
}
