import { setIcon, setTooltip } from 'obsidian';
import type { BrokenRegion, Region } from './types';
import { cropBox } from './geometry';
import { pageIn, sayPath } from './page-paths';
import { PageProblem } from './pdf-pages';

/** What the crop block needs from the plugin. */
export interface CropHost {
  regionAt(notePath: string): Region | BrokenRegion | undefined;
  resourceUrl(path: string): string;
  imageSize(path: string): Promise<{ width: number; height: number }>;
  /** The region of a page of a PDF, cut out along its shape. No file holds it, so it is drawn. */
  pageCrop(region: Region, isWanted: () => boolean): Promise<Blob>;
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
 * embed shows the crop of the region it names. What it gives back frees the memory of the crop, when the block goes or is drawn again.
 */
export async function renderCrop(host: CropHost, notePath: string, el: HTMLElement, isWanted: () => boolean = () => true): Promise<(() => void) | undefined> {
  const region = host.regionAt(notePath);
  if (!region) { message(el, 'This block shows a region’s crop. It works only in a region note.'); return undefined; }
  if ('problem' in region) { broken(host, notePath, el, region.problem); return undefined; }
  const url = host.resourceUrl(region.source.path);
  if (!url) { broken(host, notePath, el, `The image “${sayPath(region.source.path)}” is not in this vault.`); return undefined; }
  const isPage = !!pageIn(region.source.path);
  let size: { width: number; height: number };
  // A PDF with a password, or without this page: many embeds of it are no reason for many notices.
  try { size = await host.imageSize(region.source.path); } catch (error) { if (!(error instanceof PageProblem)) throw error; message(el, error.message, 'region-crop-message ia-error'); return undefined; }
  // Another picture was put in the file while this one was opened.
  if (host.resourceUrl(region.source.path) !== url) return renderCrop(host, notePath, el, isWanted);
  const box = cropBox(region.geometry, size.width, size.height);

  const figure = createEl('figure', { cls: 'region-crop' });
  const svg = figure.createSvg('svg', { cls: 'region-crop-image', attr: { viewBox: `${box.x} ${box.y} ${Math.max(box.width, 1e-6)} ${Math.max(box.height, 1e-6)}`, role: 'img', 'aria-label': region.title, 'data-tooltip-delay': '0' } });
  // Wide enough to read, never taller than a screenful: the aspect ratio does the rest.
  svg.style.aspectRatio = `${box.width} / ${box.height}`;
  const image = svg.createSvg('image', { attr: { ...(isPage ? box : { href: url, x: 0, y: 0, width: size.width, height: size.height }), preserveAspectRatio: 'none' } });
  if (!isPage && region.geometry.type === 'polygon') {
    const clip = svg.createSvg('defs').createSvg('clipPath', { attr: { id: `region-crop-${region.id}-${Math.random().toString(36).slice(2, 8)}` } });
    clip.createSvg('polygon', { attr: { points: region.geometry.points.map((p) => `${p.x * size.width},${p.y * size.height}`).join(' ') } });
    image.setAttribute('clip-path', `url(#${clip.id})`);
  }
  const open = figure.createEl('button', { cls: 'clickable-icon region-crop-open', attr: { 'aria-label': 'Open in editor' } });
  setIcon(open, 'scan'); setTooltip(open, 'Open in editor');
  open.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); host.openRegion(region.id); });
  el.replaceChildren(figure);
  sayChanged(host, notePath, el);
  if (!isPage) return undefined;
  let crop: Blob;
  try { crop = await host.pageCrop(region, isWanted); } catch (error) { if (isWanted() && figure.isConnected) message(el, error instanceof Error ? error.message : String(error), 'region-crop-message ia-error'); return undefined; }
  const address = URL.createObjectURL(crop); image.setAttribute('href', address);
  return () => URL.revokeObjectURL(address);
}

function sayChanged(host: CropHost, notePath: string, el: HTMLElement) {
  const word = host.pictureWord(notePath);
  if (!word) return;
  const said = el.createDiv({ cls: 'region-crop-changed' });
  said.createSpan({ text: word });
  said.createEl('button', { text: 'Look…' }).addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); host.openRepair(notePath); });
}
