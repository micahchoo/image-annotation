import { describe, expect, it } from 'vitest';
import { cutWords, piecesOf, readWords } from '../src/legend-words';

const seen = (note: string) => readWords(note).text;
/** What the breaker of the first build found, and more: a sign of a comment that Obsidian does not read as one. */
const SHIFTS = ['# ==%%a==%% ==%%HIDDEN==%% **b** %%HIDDEN%%', '[x](https://a.example/%%20) SEEN %%HIDDEN%% b', 'https://a.example/%%20 SEEN %%HIDDEN%% b', '<https://a.example/%%20> SEEN %%HIDDEN%% b', '$5%%$ SEEN %%HIDDEN%% b', '$$\na %% b\n$$\nSEEN %%HIDDEN%% b', 'SEEN \\%% and %%HIDDEN%% b', 'SEEN\n\n    a %% b\n\ntext %%HIDDEN%% b', '[[a%%b]] SEEN %%HIDDEN%% b', '<span title="%%">SEEN</span> %%HIDDEN%% b', '- ```\n  a %% b\n  ```\n- SEEN %%HIDDEN%% c', '1. ```js\n   a %% b\n   ```\n\nSEEN %%HIDDEN%% c', 'It is 100%% intact.\n\nThe seal. %%HIDDEN%% The cord.', '`a %%` b %%HIDDEN%% c', '```\na\n``` x\n%%HIDDEN%%', '%%\nHIDDEN\n%% sure HIDDEN', 'a <!-- x %% --> %%HIDDEN%% c', '| a %%HIDDEN \\| x%% | b |\n|---|---|', 'a %%HIDDEN%%% b', '%%%% b %%HIDDEN%% c'];
/** What the reading view does not show, though it is no comment. */
const BEHIND = ['a #b^HIDDEN', '$a\n100% HIDDEN $5$', '![a](https://a.example/b.png)^HIDDEN', 'It cost $5, 100% HIDDEN $x$', 'It cost $5\n100% HIDDEN $', '| a | b |\n|---|---|\n| c | d |\ne\n===\n[r]: https://a.example/HIDDEN', 'a ^HIDDEN\n```\nb\n```', '[r]: https://a.example/x\n\n(HIDDEN)\n\nb', '$a\n100% HIDDEN$', '<b>\n<b>a</b> <HIDDEN@a.example> b', '[a][1] b\n\n[1]: https://a.example/HIDDEN', '| a | b |\n|---|---|\n| [[HIDDEN name\\|the witness]] | c |', '[![HIDDEN](https://a.example/HIDDEN)](https://a.example/HIDDEN) b', 'a [b [c] d](https://a.example/HIDDEN) e', '[a](https://a.example/x_(b_(c))_HIDDEN) c', '[a](https://a.example/x "HIDDEN") c', "[a](https://a.example/x 'it (HIDDEN)') c", '[a\nb](https://a.example/HIDDEN) c', '[a](https://a.example/x HIDDEN y) c', '![a](<HIDDEN b.png>) d', '| a | b |\n|---|---|\n| c | d | HIDDEN |', '<details><summary>a</summary>HIDDEN</details>', '<span style="display:none">HIDDEN</span>', '$\\phantom{HIDDEN}$', '> [!note]- a\n> HIDDEN', 'a\n\n[^x]: HIDDEN', '[a]: https://a.example/HIDDEN "HIDDEN"'];

describe('the words of a note for a reader without Obsidian', () => {
  it('never shows what is hidden, also when it is not sure', () => { for (const note of [...SHIFTS, ...BEHIND]) expect(seen(note), note).not.toContain('HIDDEN'); });
  it('says so when it gives no words', () => { for (const note of SHIFTS) expect(readWords(note), note).toEqual({ text: '', lacks: 'unsure' }); });
  it('says so where Obsidian reads a line in a way of its own', () => { expect(readWords('It cost $5 then\n![[a.png]]$x$').lacks).toBe('unsure'); expect(readWords('[r]: https://x.org\n\na\n\n[r]: https://y.org').lacks).toBe('unsure'); expect(readWords('$5https://x.org/a![[b.png]]c').lacks).toBe('unsure'); });
  it('leaves out a comment that is plain', () => {
    expect(seen('Seen. %%not this%% More. <!-- or this --> End')).toBe('Seen.  More.  End'); expect(seen('Seen.\n\n%%\nnor this\n\nnor [[that]]\n%%\n\nEnd\n\n<!--\nx\n-->')).toBe('Seen.\n\nEnd');
    expect(seen('- [[Hands]] and `code` %%see [[Lena]], **not** a_b_c%%\n\t- [a](https://x.org/a%20b) %%x%%')).toBe('• Hands and code\n• a');
  });
  it('shows a link as Obsidian shows it, and no address', () => {
    expect(seen('[[Hands]] [[Hands|her sail]] [[Notes/Log#March]] [the log](https://x.org/a_(b)?key=1) ![[pic.png]]![alt](a.png)!')).toBe('Hands her sail Notes/Log > March the log !');
    expect(seen('A claim.[^1]\n\n[^1]: The proof.')).toBe('A claim.\n\nThe proof.'); expect(seen('[the letter][1] and [1] [sic]\n\n[1]: https://x.org "t"')).toBe('the letter and 1 [sic]');
    expect(seen('a [b [c] d](https://x.org) [![e](f)](https://x.org) <https://x.org/a_b_c> <anna@example.com>')).toBe('a b [c] d  https://x.org/a_b_c anna@example.com');
  });
  it('takes the signs away, and keeps what only looks like one', () => {
    expect(seen('# Head\n**bold *and more*** _so_ ~~old~~ ==new== `a*b*c` 2 * 3 * 4 snake_case_name \\*not\\*')).toBe('Head\nbold and more so old new a*b*c 2 * 3 * 4 snake_case_name *not*');
    expect(seen('- one\n- [ ] two\n- [x] three\n1. four\n\n---\n\n> [!note] Title\n> quoted ^id1')).toBe('• one\n☐ two\n☑ three\n1. four\n\nTitle\nquoted');
    expect(seen('| a | b |\n| --- | :-: |\n| 1 | [[c\\|2]] |')).toBe('a | b\n1 | 2'); expect(seen('Costs $5, not $6, 100% sure, a < b. [sic]\n\n$x^2$')).toBe('Costs $5, not $6, 100% sure, a < b. [sic]\n\n$x^2$');
  });
  it('keeps a quotation in a code block, and says that a block with a language is left out', () => { expect(readWords('```\n**as it is**\n```\n\n```dataview\nTABLE secret\n```\nend')).toEqual({ text: '**as it is**\n\nend', lacks: 'code' }); });
  it('takes no long time for strange text', () => { const from = performance.now(); for (const sign of ['*', '_', '[', '[[', '`', '%', '<', '(', '|', '> ', '~~', '==a ', '![](', '$a ', '<!--', '%%a', '- ', '\\', '[a](']) readWords(sign.repeat(2000)); expect(performance.now() - from).toBeLessThan(1000); });
});

describe('the start of a text', () => {
  it('ends after a word, without the sign behind it', () => { expect(cutWords('One two, three four', 9)).toEqual({ text: 'One two…', isCut: true }); expect(cutWords('One', 3)).toEqual({ text: 'One', isCut: false }); });
  it('cuts a word that is longer than all of it, and no letter in two', () => { expect(cutWords('a'.repeat(50), 10).text).toBe(`${'a'.repeat(10)}…`); expect(cutWords('👩‍👩‍👧'.repeat(9), 12).text).toBe('👩‍👩‍👧…'); });
  it('finds the words of Japanese, and keeps signs with their word', () => { expect(piecesOf('港の後ろにある丘。冬').length).toBeGreaterThan(3); expect(piecesOf('港の丘。冬').some((piece) => piece.startsWith('。'))).toBe(false); expect(piecesOf('Say “yes, no” (now).')).toEqual(['Say ', '“yes, ', 'no” ', '(now).']); });
});
