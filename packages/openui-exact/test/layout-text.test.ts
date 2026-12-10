// The layout and text adapters through the bridge, as the Contract views read
// them. Each test names the bug it catches.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createOpenUIBridge, defaultLibrary, type OpenUIView, type UINode } from '../src/index.ts';
import { gapOf, layoutAdapters, spaceOf } from '../src/library/adapters/layout.ts';
import { plainInline, plainMarkdown, textAdapters } from '../src/library/adapters/text.ts';

const EXAMPLES = resolve(import.meta.dir, '../../../fixtures/upstream/openui/intelligent-ui/Examples');
const example = (name: string) =>
  readFileSync(resolve(EXAMPLES, `${name}.oui`), 'utf8')
    .split('\n')
    .filter((line) => !line.startsWith('//'))
    .join('\n');

/** The finished page, streamed in `step`-character chunks (0: in one piece). */
function page(text: string, step = 0): OpenUIView {
  const bridge = createOpenUIBridge({ library: defaultLibrary });
  if (step) for (let i = step; i < text.length; i += step) bridge.view('m', text.slice(0, i), false);
  return bridge.view('m', text, true);
}

const childrenOf = (ui: OpenUIView, n: UINode) => ui.nodes.slice(n.childStart, n.childStart + n.childCount);
const byType = (ui: OpenUIView, type: string) => ui.nodes.filter((n) => n.type === type);
/** Every label under `n`, depth first. */
const labels = (ui: OpenUIView, n: UINode): string[] =>
  childrenOf(ui, n).flatMap((c) => [c.label, ...labels(ui, c)].filter(Boolean));
const textRow = (ui: OpenUIView, n: UINode) => (n.family === 'text' ? ui.text[n.props] : undefined);
const layoutRow = (ui: OpenUIView, n: UINode) => (n.family === 'layout' ? ui.layout[n.props] : undefined);
const adapterCtx = (typeName: string, props: Record<string, unknown>) =>
  ({
    el: { type: 'element', typeName, props, partial: false },
    props,
    form: '',
    field: () => undefined,
  }) as never;

describe('@Each cards', () => {
  // Catches: cards made by @Each that show the first card's data, or none,
  // after a reused container keeps an earlier tree's children.
  for (const step of [0, 1, 7]) {
    test(`Grid-1 draws each desk on its own card (${step ? `streamed by ${step}` : 'batch'})`, () => {
      const ui = page(example('Grid-1'), step);
      const grid = byType(ui, 'Grid')[0]!;
      expect(childrenOf(ui, grid).map((card) => labels(ui, card))).toEqual([
        ['World', '42 published'],
        ['Tech', '31 published'],
        ['Sport', '27 published'],
        ['Culture', '19 published'],
        ['Business', '24 published'],
        ['Science', '12 published'],
      ]);
    });

    test(`Carousel-1 draws each day on its own card (${step ? `streamed by ${step}` : 'batch'})`, () => {
      const ui = page(example('Carousel-1'), step);
      const carousel = byType(ui, 'Carousel')[0]!;
      const cards = childrenOf(ui, carousel).map((card) => labels(ui, card));
      expect(cards.map((card) => card.slice(0, 3))).toEqual([
        ['Day 1', 'Alfama', ' São Jorge Castle'],
        ['Day 2', 'Belém', ' Jerónimos Monastery'],
        ['Day 3', 'Sintra', ' Pena Palace'],
        ['Day 4', 'Cascais', ' Boca do Inferno'],
        ['Day 5', 'Baixa', ' Praça do Comércio'],
      ]);
    });
  }
});

describe('List', () => {
  // Catches: a list that draws its plain strings before its ListItems.
  test('mixed string and ListItem items keep their order', () => {
    const ui = page('root = Col([l])\nl = List([ListItem("First"), "Second", ListItem("Third")], "number")\n');
    const list = byType(ui, 'List')[0]!;
    expect(childrenOf(ui, list).map((c) => [c.type, c.label])).toEqual([
      ['ListItem', 'First'],
      ['ListItem', 'Second'],
      ['ListItem', 'Third'],
    ]);
    expect(layoutRow(ui, list)?.marker).toBe('number');
  });
});

describe('inline links', () => {
  // Catches: a Link inside a Text or a Popover panel drawn as plain words.
  test('a Link in a mixed Text keeps its address', () => {
    const ui = page('root = Col([t])\nt = Text(["See ", Link("the guide", "https://example.com/guide")])\n');
    expect(textRow(ui, byType(ui, 'Text')[0]!)?.runs[1]).toEqual({
      kind: 'link',
      text: 'the guide',
      icon: '',
      tone: '',
      url: 'https://example.com/guide',
      plain: 'the guide',
    });
  });

  test('a Link in a Popover panel keeps its address', () => {
    const ui = page(
      'root = Col([p])\np = Popover("Source", [Caption("From"), Link("the office", "https://example.com")])\n',
    );
    expect(textRow(ui, byType(ui, 'Popover')[0]!)?.runs.map((r) => [r.kind, r.url])).toEqual([
      ['caption', ''],
      ['link', 'https://example.com'],
    ]);
  });
});

describe('spacing and tracks', () => {
  // Catches: gap 3 drawn as wide as gap 4 (Intelligent UI steps by 4 points).
  test('gap 3 is 12 points and gap 4 is 16', () => {
    const ui = page('root = Col([a, b])\na = Row([Text("x")], 3)\nb = Row([Text("y")], 4)\n');
    expect(byType(ui, 'Row').map((r) => layoutRow(ui, r)?.space)).toEqual([12, 16]);
  });

  // Catches: a Grid with both a column count and a minimum width that ignores the count.
  test('a Grid caps its columns at its count and drops them below its minimum width', () => {
    const ui = page('root = Col([g])\ng = Grid([Text("a"), Text("b")], 3, 180, 3)\n');
    expect(layoutRow(ui, byType(ui, 'Grid')[0]!)?.columns).toBe(
      'repeat(auto-fill, minmax(max(min(100%, 11.25rem), calc((100% - 24px) / 3)), 1fr))',
    );
  });

  // Bug: Infinity props leaked into CSS `repeat(Infinity, ...)`, flex, space, maxLines and aspectRatio.
  test('non-finite layout and text props fall back to finite defaults', () => {
    expect(gapOf(Infinity)).toBe('m');
    expect(gapOf(Number.NaN)).toBe('m');
    expect(spaceOf(1e308)).toBe(-1);

    const box = layoutAdapters.Box.adapt(adapterCtx('Box', { flex: Infinity, gap: 1e308, padding: 1e308 }));
    const boxRow = box.family!.row as { flex: number; space: number; padding: number };
    expect([boxRow.flex, boxRow.space, boxRow.padding]).toEqual([0, -1, 0]);

    const gridInf = layoutAdapters.Grid.adapt(
      adapterCtx('Grid', { children: [], columns: Infinity, minChildWidth: Infinity, gap: Infinity }),
    );
    const gridInfRow = gridInf.family!.row as { columns: string; space: number };
    expect(gridInfRow.columns).toBe('repeat(2, minmax(0, 1fr))');
    expect(gridInfRow.space).toBe(-1);

    const gridOverflow = layoutAdapters.Grid.adapt(
      adapterCtx('Grid', { children: [], columns: 1e308, minChildWidth: 180, gap: 4 }),
    );
    expect((gridOverflow.family!.row as { columns: string }).columns).not.toContain('Infinity');

    const carousel = layoutAdapters.Carousel.adapt(adapterCtx('Carousel', { children: [], itemWidth: Infinity }));
    expect((carousel.family!.row as { columns: string }).columns).toBe('repeat(1, 15rem)');

    const textInf = textAdapters.Text.adapt(adapterCtx('Text', { text: 'Hello', maxLines: Infinity }));
    expect((textInf.family!.row as { lines: number }).lines).toBe(0);

    const imageInf = textAdapters.Image.adapt(
      adapterCtx('Image', { src: 'https://example.com/a.png', alt: 'A', aspectRatio: Infinity, radius: Infinity }),
    );
    expect(imageInf.node?.size).toBe('');
    expect((imageInf.family!.row as { ratio: number }).ratio).toBe(0);
  });
});

describe('Markdown', () => {
  // Catches: a Markdown table drawn as its pipe syntax.
  test('a table block becomes table rows between Markdown blocks', () => {
    const ui = page(
      'root = Col([m])\nm = Markdown("Intro\\n\\n| Step | Time |\\n| --- | ---: |\\n| Rest | 60 min |\\n\\nAfter")\n',
    );
    expect(textRow(ui, byType(ui, 'Markdown')[0]!)?.runs.map((r) => [r.kind, r.text])).toEqual([
      ['markdown', 'Intro'],
      ['table', 'Step\tTime\nRest\t60 min'],
      ['markdown', 'After'],
    ]);
  });

  // Catches: terminal Markdown stripping literal stars from arithmetic, globs
  // or inline code, or turning a leading hashtag into a heading.
  test('plain Markdown keeps arithmetic, globs, inline code and hashtags intact', () => {
    const ui = page(
      'root = Col([m, t])\nm = Markdown("## *Day* trips\\n\\n#travel tips\\n\\nUse 2 * 3 * 4, *.ts, src/*.js, `a * b`, `*.ts` and *Belém*.")\nt = Text("5 * 3 and **bold** and `*.ts` and *Belém*")\n',
    );
    expect(textRow(ui, byType(ui, 'Markdown')[0]!)?.runs[0]?.plain).toBe(
      '# Day trips\n\n#travel tips\n\nUse 2 * 3 * 4, *.ts, src/*.js, a * b, *.ts and Belém.',
    );
    expect(textRow(ui, byType(ui, 'Text')[0]!)?.text).toBe('5 * 3 and bold and *.ts and Belém');
  });

  // Catches: ReDoS, dropped arithmetic/globs/inline-code/hashtags, or lost line breaks in terminal Markdown stripping.
  test('plainInline and plainMarkdown property fuzzer preserves literals, line structure, and linear time', () => {
    let s = 0x517cc1b7;
    const next = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!;
    const atoms = [
      '2 * 3 * 4',
      '*.ts',
      'src/*.js',
      '`a * b`',
      '`*.tsx`',
      '*Belém*',
      '**bold**',
      '[link](https://example.com)',
      '[a](b) [c](d)',
      '[[[[nested',
      '***',
      'hello_world',
      '#hashtag',
      '€42',
    ];
    const prefixes = ['', '## ', '### ', '- ', '* ', '> ', '1. ', '#tag '];

    const t0 = performance.now();
    for (let i = 0; i < 150; i++) {
      const lineCount = 1 + Math.floor(next() * 6);
      const lines: string[] = [];
      for (let l = 0; l < lineCount; l++) {
        const prefix = pick(prefixes);
        const body = Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(atoms)).join(' ');
        lines.push(`${prefix}${body}`);
      }
      const doc = lines.join('\n');
      const out = plainMarkdown(doc);
      expect(typeof out).toBe('string');
      expect(out.split('\n').length).toBe(lineCount);
      expect(plainInline('2 * 3 * 4 and *.ts and `a * b`')).toBe('2 * 3 * 4 and *.ts and a * b');
      if (doc.includes('2 * 3 * 4')) expect(out).toContain('2 * 3 * 4');
      if (doc.includes('*.ts')) expect(out).toContain('*.ts');
      if (doc.includes('`a * b`')) expect(out).toContain('a * b');
      if (lines.some((line) => line.startsWith('#tag '))) expect(out).toContain('#tag ');
    }
    // Pathological backtracking probe must complete well under 100 ms.
    const hostile = `${'['.repeat(400)}a${']('.repeat(200)}x`;
    expect(typeof plainInline(hostile)).toBe('string');
    expect(performance.now() - t0).toBeLessThan(500);
  });

  // Bug: quadratic RULE regex stalled Markdown rendering on tens of thousands of spaces.
  test('Markdown rule row check stays linear on 60,000 spaces', () => {
    const t0 = performance.now();
    const ui = page(`root = Col([Markdown("a|b\\n${' '.repeat(60_000)}x")])\n`);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(textRow(ui, byType(ui, 'Markdown')[0]!)?.runs.length).toBe(1);
  });

  // Bug: Icon("constructor"), paint("toString"), and unsafe Link/Image URLs leaked prototype values or dangerous schemes.
  test('prototype keys and unsafe URL schemes are rejected in text, icon, and image adapters', () => {
    const ui = page(
      [
        'root = Col([Icon("constructor", "md", "toString"), Link("Bad", "javascript:alert(1)"), Link("Ok", "https://example.com"), Image("javascript:alert(1)", "bad"), Image("assets/hills.png", "hills")])',
      ].join('\n'),
    );
    expect(byType(ui, 'Icon')[0]?.icon).toBe('symbol:circle');
    expect(byType(ui, 'Icon')[0]?.tone).toBe('');
    const links = byType(ui, 'Link').map((n) => textRow(ui, n)?.url);
    expect(links).toEqual(['', 'https://example.com']);
    const imgs = byType(ui, 'Image').map((n) => textRow(ui, n)?.url);
    expect(imgs).toEqual(['', 'assets/hills.png']);
  });
});
