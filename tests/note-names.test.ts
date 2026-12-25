import { expect, it, vi } from 'vitest';
vi.mock('obsidian', async () => ({ parseYaml: (await import('yaml')).parse }));
import type { App } from 'obsidian';
import { freeFileName, publicAddress } from '../src/note-names';
import { RegionStore } from '../src/store';
import { eyes, fakeApp } from './fake-app';

const world = async (notes: Record<string, string> = {}) => { const fake = fakeApp({ 'Regions/Eyes.md': eyes, 'People/deep/Ann.md': 'A person.', ...notes }), store = new RegionStore(fake.app as unknown as App, () => 'Regions'); await store.load(); return { ...fake, store }; };
const shape = { type: 'rect', x: 0.5, y: 0.5, width: 0.2, height: 0.2 } as const;

it('gives a new region no name that a note in another folder has', async () => { const { store } = await world(); expect((await store.create({ path: 'Media/pic.jpg' }, shape, 'ann')).notePath).toBe('Regions/ann 1.md'); });
it('renames no region to the name of a note in another folder', async () => { const { store } = await world(); expect((await store.rename('r-1', 'Ann')).title).toBe('Ann 1'); });
it('lets a region change only the case of its own name', async () => { const { store } = await world(); expect((await store.rename('r-1', 'eyes')).title).toBe('eyes'); });
it('gives a repaired note no name that another note has', async () => { const { store, hidden } = await world({ 'Sizes/0.5 mm.md': 'x' }); hidden['Regions/.5 mm.md'] = eyes.replace('r-1', 'r-2'); expect((await store.showHidden('Regions/.5 mm.md')).to).toBe('Regions/0.5 mm 1.md'); });
it('gives a picture no name that a file in any folder has', async () => { const { app } = await world(); expect(freeFileName(app as unknown as App, 'PIC', 'jpg')).toBe('PIC 1.jpg'); expect(freeFileName(app as unknown as App, 'pic', 'png')).toBe('pic.png'); });
it('gives a picture no name that a folder has', async () => { const { app } = await world({ 'Sea numbered.jpg/x.md': 'x' }); expect(freeFileName(app as unknown as App, 'Sea numbered', 'jpg')).toBe('Sea numbered 1.jpg'); });
it('takes a password and a key out of a web address', () => { expect(publicAddress('https://ann:secret@x.org:8080/a@b/c.jpg?key=1#d')).toBe('https://x.org:8080/a@b/c.jpg'); expect(publicAddress('https://token@x.org/a')).toBe('https://x.org/a'); expect(publicAddress('x@y')).toBe(''); expect(publicAddress('')).toBe(''); });
