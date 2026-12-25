import type { App, TFile } from 'obsidian';
import type { BrokenRegion, Fault, Geometry } from './types';
import type { PictureChange } from './pictures';
import { isFile, Refused, type RegionStore } from './store';
import { normalizePolygon, normalizeRect } from './geometry';
import { isImage } from './image-paths';
import { fileIn, inFile, isPdf, isPicture, pageIn, pageOfLink, pagePath, sayName, sayPath } from './page-paths';
import { formatShape, linkTarget, linkTo, P, parseShape, propertyText, titleOf } from './region-note';
import { DIGITS } from './pixels';
import { swapLines } from './note-properties';
import { propertiesIn, propertyRepairs, setProperty, type Lines } from './property-repairs';

/** One way to repair every region on a card. Nothing is written until the owner takes it. */
export interface Proposal {
  /** What the button says. */
  action: string;
  /** Why this is likely, so the owner can judge it. */
  why: string;
  /** The image to show, with the outlines of the regions on it. */
  image?: string;
  /** The image that a region goes to, when it is not the same for each: a PDF that is gone is one cause, and each region stays on its page. */
  imageFor?: (region: BrokenRegion) => string;
  outlines: Geometry[];
  /** The lines it changes, when they say more than a picture. */
  lines?: Lines;
  /** It is certain, so it can be taken together with others. A likely one is not: the owner looks at it first. */
  isSure: boolean;
  /** Reads the note at the moment of writing and names the lines to change, or refuses. `show` gives a hidden note a new name. */
  edit: ((region: BrokenRegion) => (text: string) => Lines) | 'show' | 'leave';
  /** For the answer about a picture that changed: the button, and what the card says after it. */
  about?: { button: string; done: string; /** Refuses when the text of its note is not what the list showed. */ check(region: BrokenRegion): (text: string) => void };
}
/** Regions with one cause, repaired by one act. */
export interface Card { key: string; fault: Fault; title: string; reason: string; regions: BrokenRegion[]; imagePath?: string; change?: PictureChange }

const nameOf = sayName;
const alike = (path: string) => nameOf(fileIn(path)).normalize('NFC').toLowerCase();
const stem = (path: string) => alike(path).replace(/\.[^.]+$/, '');
export const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** The shapes that a text which is not a shape can have meant. */
export function shapesNear(text: string): Array<{ shape: string; why: string }> {
  const plain = /\d,\d/.test(text) && !text.includes('.') ? text.replace(/(\d),(\d)/g, '$1.$2') : text;
  const numbers = (plain.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
  const points = numbers.flatMap((x, index) => (index % 2 ? [] : [{ x, y: numbers[index + 1] }]));
  const isIn = (value: number) => value >= 0 && value <= 1 + 1e-9;
  let meant: Geometry | undefined, inside: Geometry;
  if (/^\W*poly/i.test(text) && numbers.length >= 6 && numbers.length % 2 === 0) { meant = { type: 'polygon', points }; inside = normalizePolygon(points); }
  else if (/^\W*(rect|[\d.])/i.test(text) && numbers.length === 4) {
    const [x, y, width, height] = numbers;
    if ([x, y, x + width, y + height].every(isIn)) meant = { type: 'rect', x, y, width, height };
    inside = normalizeRect({ x, y }, { x: x + width, y: y + height });
  } else return [];
  for (const [geometry, why] of [[meant, 'It has the same numbers, written as a shape.'], [inside, 'It is the part of the shape that is inside the image.']] as const) {
    if (geometry) try { parseShape(formatShape(geometry)); return [{ shape: formatShape(geometry), why }]; } catch { /* Not inside the image. */ }
  }
  return [];
}

/** The page of a broken region, or the image, as far as its note tells. */
function pathOf({ imagePath, found = '' }: BrokenRegion): string { const link = linkTarget(found), page = pageOfLink(found); return imagePath ?? (isPdf(link) && page ? pagePath(link, page) : link); }
const the = (count: number, one = 'region') => (count === 1 ? `the ${one}` : `${count} ${one}s`);

/** By the note's path. The store has them in the order in which it heard of them, and after a start that is another one. */
const byNote = (a: { notePath: string }, b: { notePath: string }) => (a.notePath < b.notePath ? -1 : a.notePath > b.notePath ? 1 : 0);

/** What is broken now, sorted into cards, with the repairs to propose for each. It reads the vault's lists once, and no note until a card asks. */
export class RepairPlan {
  readonly cards: Card[] = [];
  private files?: { byName: Map<string, TFile[]>; byStem: Map<string, TFile[]>; bySize: Map<number, TFile[]>; uses: Map<string, number> };

  constructor(private readonly app: App, private readonly store: RegionStore, changes: PictureChange[] = []) {
    const byKey = new Map<string, Card>();
    for (const region of [...store.brokenRegions()].sort(byNote)) {
      const card = this.cardFor(region), held = byKey.get(card.key);
      if (held) held.regions.push(region); else { byKey.set(card.key, card); this.cards.push(card); }
    }
    for (const card of this.cards) if (card.fault === 'image') {
      const other = card.regions.find(({ takenBy }) => takenBy)?.takenBy;
      if (other && this.fileAt(card.imagePath!)) card.title = `“${nameOf(card.imagePath!)}” is two images now`;
      const pages = new Set(card.regions.map(pathOf)).size, isPage = !!pageIn(card.imagePath!);
      if (pages > 1) card.title = `“${nameOf(fileIn(card.imagePath!))}” is missing`;
      card.reason = `${card.regions.length === 1 ? '1 region is' : `${card.regions.length} regions are`} ${isPage ? (pages > 1 ? `on ${pages} pages of this PDF` : 'on this page') : 'part of this image'}.${card.imagePath?.includes('/') ? ` It ${other && this.fileAt(card.imagePath) ? 'is' : 'was'} at “${pages > 1 ? fileIn(card.imagePath) : sayPath(card.imagePath)}”.` : ' It is not in this vault.'}${other ? ` Its links now find another image with that name, “${sayPath(other)}”.` : ''}`;
    }
    // The image that most regions wait for comes first.
    this.cards.sort((a, b) => b.regions.length - a.regions.length);
    const inOrder = changes.map((change) => ({ ...change, regions: [...change.regions].sort((a, b) => byNote(a.region, b.region)) }));
    inOrder.sort((a, b) => b.regions.length - a.regions.length || byNote({ notePath: a.path }, { notePath: b.path }));
    this.cards.push(...inOrder.map((change) => this.pictureCard(change)));
  }

  private fileAt(path: string) { return this.app.vault.getAbstractFileByPath(fileIn(path)); }
  /** The image, or the page of a PDF, that a link in a note leads to. */
  private leadsTo(link: string, notePath: string): string | undefined {
    const path = this.app.metadataCache.getFirstLinkpathDest(linkTarget(link), notePath)?.path, page = path && isPdf(path) ? pageOfLink(link) : undefined;
    return path && page ? pagePath(path, page) : path;
  }

  private pictureCard(change: PictureChange): Card {
    const { path, from, was, now, isOpen } = change, size = ({ width, height }: { width: number; height: number }) => `${width} × ${height} pixels`;
    const regions = change.regions.map((one): BrokenRegion => ({ id: one.region.id, notePath: one.region.notePath, fault: 'picture', problem: '', found: one.shape, imagePath: path, geometry: one.region.geometry }));
    const one = regions.length === 1, sizes = was.width ? (size(was) === size(now) ? ` Its size is the same, ${size(now)}.` : ` It was ${size(was)}. Now it is ${size(now)}.`) : '';
    return { key: `picture:${path}:${was.hash}:${from ?? ''}`, fault: 'picture', title: from ? `“${nameOf(path)}” is another picture` : `“${nameOf(path)}” changed`, reason: `${from ? `The ${one ? 'link of 1 region' : `links of ${regions.length} regions`} led to “${nameOf(from)}” before.` : `The file holds another picture than the one that ${the(regions.length)} on it ${one ? 'was' : 'were'} on.`}${sizes} ${isOpen ? 'It changed again since the plugin last read it. Wait until the plugin reads it.' : `The plugin cannot tell if ${regions.length === 1 ? 'the region is' : 'the regions are'} still on the same part.`}`, regions, imagePath: path, change };
  }

  /** What the owner can answer. The plugin offers no new place: on a page that repeats, a wrong one looks right. */
  private pictureProposals({ change, regions }: Card): Proposal[] {
    if (!change || change.isOpen) return [];
    const { path: image } = change, count = regions.length;
    // From the text itself: Obsidian can be a moment late, and an answer about this picture says nothing of another one.
    const check = (region: BrokenRegion) => (text: string): void => {
      const held = propertiesIn(text);
      if (!held) throw new Refused('its properties cannot be read now');
      if (this.leadsTo(propertyText(held[P.image]), region.notePath) !== image) throw new Refused('its image was changed somewhere else');
      // The same shape can be written in another way, such as “0.10”.
      let shape: string | undefined;
      try { shape = formatShape(parseShape(propertyText(held[P.shape])), DIGITS); } catch { /* It is no shape now. */ }
      if (shape !== region.found) throw new Refused('its shape was changed somewhere else');
    };
    return [{
      image, outlines: regions.slice(0, 200).flatMap(({ geometry }) => geometry ?? []), isSure: false, action: 'leave', edit: 'leave',
      why: `The outlines show where ${count === 1 ? 'the region is' : 'the regions are'} on the new picture. Look if they fit.`,
      about: { button: `Leave ${the(count)} as ${count === 1 ? 'it is' : 'they are'}`, check, done: `Left ${the(count)} as ${count === 1 ? 'it was' : 'they were'}.` },
    }];
  }

  private cardFor(region: BrokenRegion): Card {
    const { fault, notePath, problem } = region, title = titleOf(notePath);
    if (fault !== 'image') return { key: `${fault}:${notePath}`, fault, title, reason: problem, regions: [region], imagePath: region.imagePath };
    const imagePath = pathOf(region);
    return { key: `image:${fileIn(imagePath)}`, fault, title: `“${nameOf(imagePath)}” is missing`, reason: '', regions: [region], imagePath };
  }

  /** The repairs for a card, the likeliest first. Empty when only the owner can say. */
  async proposals(card: Card): Promise<Proposal[]> {
    const [region] = card.regions;
    if (card.fault === 'image') return this.imageProposals(card);
    if (card.fault === 'picture') return this.pictureProposals(card);
    if (card.fault === 'link') return this.writable(region, this.linkProposals(card));
    if (card.fault === 'shape') return this.writable(region, this.shapeProposals(region));
    if (card.fault === 'properties') return this.propertyProposals(region);
    return card.fault === 'id' ? this.writable(region, [this.plainProposal(region)]) : [this.plainProposal(region)];
  }

  /** Those that can be written into the note as it is now. */
  private async writable(region: BrokenRegion, proposals: Proposal[]): Promise<Proposal[]> {
    const file = this.app.vault.getAbstractFileByPath(region.notePath);
    if (!isFile(file)) return [];
    const text = await this.app.vault.cachedRead(file);
    return proposals.filter(({ edit }) => { try { return typeof edit === 'string' || edit(region)(text); } catch { return false; } });
  }

  /** The cards whose repair is certain, with it. Never one that takes another image: the same name and size do not prove the same picture. Reads no note. */
  sure(): Array<{ card: Card; proposal: Proposal }> {
    return this.cards.flatMap((card) => {
      const proposals = card.fault === 'link' ? this.linkProposals(card) : card.fault === 'id' || card.fault === 'hidden' ? [this.plainProposal(card.regions[0])] : [];
      return proposals[0]?.isSure ? [{ card, proposal: proposals[0] }] : [];
    });
  }

  /** The repair with an image that the owner chose. */
  chosen(card: Card, path: string): Proposal { return this.onImage(card, path, `You chose this ${pageIn(path) ? 'PDF' : 'image'}.${this.others(card, path)}`, false); }

  private plainProposal(region: BrokenRegion): Proposal {
    const { imagePath: image, geometry } = region, shown = { image, outlines: geometry ? [geometry] : [], isSure: !!image && !!geometry };
    if (region.fault === 'hidden') return { ...shown, isSure: true, action: 'Give it a name that shows', why: 'Only the name of the note changes.', edit: 'show' };
    const last = this.store.lastKnown(region.notePath)?.id, isFree = last && !this.store.getRegion(last) && !this.store.brokenRegions().some(({ id, holds, notePath }) => notePath !== region.notePath && (id === last || holds === last));
    const id = isFree ? last : `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return { ...shown, action: region.found ? 'Keep the region_id' : 'Add the region_id', why: region.found ? 'It is the same id, in quotation marks.' : isFree ? 'It is the one that the note had before.' : 'It is a new one.', edit: () => (text) => setProperty(text, P.id, region.found ?? '', (written) => written || id) };
  }

  private index() {
    if (this.files) return this.files;
    const byName = new Map<string, TFile[]>(), byStem = new Map<string, TFile[]>(), bySize = new Map<number, TFile[]>(), uses = new Map<string, number>();
    const add = <K>(map: Map<K, TFile[]>, key: K, file: TFile) => { const held = map.get(key); if (held) held.push(file); else map.set(key, [file]); };
    for (const file of this.app.vault.getFiles()) if (isImage(file.path) || isPdf(file.path)) { add(byName, alike(file.path), file); add(byStem, stem(file.path), file); add(bySize, file.stat.size, file); }
    for (const { source } of this.store.allRegions()) uses.set(source.path, (uses.get(source.path) ?? 0) + 1);
    return this.files = { byName, byStem, bySize, uses };
  }

  private others(card: Card, path: string): string {
    const count = this.index().uses.get(path) ?? 0;
    return count && path !== card.imagePath ? ` ${count === 1 ? '1 other region is' : `${count} other regions are`} already on it.` : '';
  }

  /** The image that a link without quotation marks names. With a comma in it that can be two: the text of the note tells which. */
  private linkProposals(card: Card): Proposal[] {
    const [{ found = '', notePath }] = card.regions, to = this.app.metadataCache.getFirstLinkpathDest(linkTarget(found), notePath)?.path;
    if (to && isPdf(to) && pageOfLink(found) === undefined) return [this.onImage(card, pagePath(to, 1), 'The note names this PDF, but no page. This is its first page. Look if the outline fits.', false)];
    const [region] = card.regions, link = linkTarget(region.found ?? ''), leads = (to: string) => this.app.metadataCache.getFirstLinkpathDest(to, region.notePath)?.path;
    const named = link ? [region.imagePath, leads(link), leads(link.replace(/, /g, ','))].flatMap((path) => { const page = pageOfLink(region.found ?? ''), named = path && isPdf(path) && page ? pagePath(path, page) : path; return named && isPicture(named) ? [named] : []; }) : [];
    return [...new Set(named)].map((path) => this.onImage(card, path, 'The note names this image.', !link.includes(','), true));
  }

  private imageProposals(card: Card): Proposal[] {
    const kind = card.imagePath && pageIn(card.imagePath) ? 'PDF' : 'image', [region] = card.regions, { byName, byStem, bySize } = this.index(), found = new Map<string, Proposal>();
    const page = card.imagePath && pageIn(card.imagePath);
    // A page can only be a page, and an image an image: the outlines fit nothing else.
    const add = (file: string, why: string) => { const path = card.imagePath ? inFile(card.imagePath, fileIn(file)) : file; if (isPdf(fileIn(path)) !== !!page) return; if (!found.has(path)) found.set(path, this.onImage(card, path, `${why}${this.others(card, path)}`, false)); };
    const last = this.store.lastKnown(region.notePath)?.image;
    if (card.imagePath) {
      if (this.fileAt(card.imagePath)) add(card.imagePath, `It is the ${kind} that the regions were on.`);
      const size = this.store.sizeOf(card.imagePath), named = byName.get(alike(card.imagePath)) ?? [], same = named.filter((file) => size !== undefined && file.stat.size === size);
      for (const { path } of same) add(path, 'It has the same name and the same size in bytes. Look if the outlines fit.');
      if (card.regions.length === 1 && last && this.fileAt(last)) add(last, `It is the ${kind} that the note had before.`);
      const sized = (size && bySize.get(size)) || [];
      const addSized = () => { for (const { path } of sized) add(path, sized.length === 1 ? `It has the same size in bytes. It can be the same ${kind} with a new name. Look if the outlines fit.` : `It is one of ${sized.length} ${kind}s with the same size in bytes.`); };
      // One image of that size says more than a name; many say less.
      if (sized.length === 1) addSized();
      for (const { path } of named) add(path, size === undefined ? 'It has the same name. Look if the outlines fit.' : 'It has the same name, but it is a different file. Look if the outlines fit.');
      addSized();
      for (const { path } of byStem.get(stem(card.imagePath)) ?? []) add(path, 'It has the same name, but another file type.');
    }
    return [...found.values()].slice(0, 3);
  }

  private onImage(card: Card, path: string, why: string, isSure: boolean, isNamed = false): Proposal {
    const isPage = !!pageIn(path), imageFor = (region: BrokenRegion) => (isPage && card.fault === 'image' && pageIn(pathOf(region)) ? inFile(pathOf(region), fileIn(path)) : path), shown = card.regions.filter((region) => imageFor(region) === path), pages = new Set(card.regions.map(imageFor)).size;
    return {
      action: pages > 1 ? 'Use this PDF' : isPage ? 'Use this page' : 'Use this image', why: pages > 1 ? `${why} Each region stays on its page. You see one of the ${pages} pages.` : why, image: path, imageFor, isSure, outlines: shown.flatMap(({ geometry }) => (geometry ? [geometry] : [])).slice(0, 200),
      edit: (region) => (text) => setProperty(text, P.image, region.found ?? '', (old) => {
        const path = imageFor(region);
        if (!this.fileAt(path)) throw new Refused(`“${sayPath(path)}” is not in the vault any more. Choose an image again`);
        const leadsTo = (link: string) => this.leadsTo(link, region.notePath) === path;
        if (isNamed && !leadsTo(old)) throw new Refused('its link names another image');
        if (region.fault === 'link' && leadsTo(old)) return pageIn(path) ? old : linkTo(old, linkTarget(old));
        const lead = (to: string) => linkTo(linkTarget(old) ? old : '', to);
        // The same link again would say nothing. With its folder it says that the owner means this image.
        const links = [this.store.linkText(path, region.notePath), ...(region.fault === 'image' ? [path, `/${path}`] : [])].map(lead), link = links.find((next) => region.fault !== 'image' || next !== old) ?? links[0];
        if (!leadsTo(link)) throw new Refused(`a link cannot lead to “${path}”. If its name has a character such as # or |, rename the image first`);
        return link;
      }),
    };
  }

  private shapeProposals(region: BrokenRegion): Proposal[] {
    const last = this.store.lastKnown(region.notePath), near = shapesNear(region.found ?? '');
    const isExact = near[0]?.why.includes('same numbers'), before = last && last.image === region.imagePath ? [{ shape: formatShape(last.geometry), why: 'It is the shape that the region had before.' }] : [];
    const all = [...(isExact ? near : []), ...before, ...(isExact ? [] : near), { shape: 'rect 0 0 1 1', why: 'It is the whole image. You can then drag it to size in the editor.' }];
    return all.filter(({ shape }, index) => all.findIndex((other) => other.shape === shape) === index).map(({ shape, why }) => ({
      action: 'Use this shape', why, image: region.imagePath, outlines: [parseShape(shape)], isSure: false,
      edit: () => (text) => setProperty(text, P.shape, region.found ?? '', () => shape),
    }));
  }

  private async propertyProposals(region: BrokenRegion): Promise<Proposal[]> {
    const file = this.app.vault.getAbstractFileByPath(region.notePath);
    if (!isFile(file)) return [];
    const text = await this.app.vault.cachedRead(file);
    /** The repairs of a text that leave a region note Obsidian can read. */
    const repairs = (now: string) => propertyRepairs(now).flatMap(({ before, after, why }) => {
      const next = swapLines(now, before, after)?.text, read = next === undefined ? undefined : this.store.readText(next, region.notePath);
      return !read || ('problem' in read && ['properties', 'id'].includes(read.fault)) ? [] : [{ before, after, why, read }];
    });
    return repairs(text).map(({ before, after, why, read }) => ({
      action: 'Change these lines', why, image: 'problem' in read ? read.imagePath : read.source.path, outlines: read.geometry ? [read.geometry] : [], lines: { before, after }, isSure: false,
      edit: () => (now) => { if (!repairs(now).some((other) => other.before === before && other.after === after)) throw new Refused('its properties were changed somewhere else'); return { before, after }; },
    }));
  }
}
