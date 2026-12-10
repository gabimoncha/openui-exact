// Seeded property-based tests for NestingGuard chunking equivalence,
// OpenUIBridge chunk-split convergence + assertValidView, numeric/adapter
// finiteness + CSS color sanitization, and SSE foldStreamEvent invariants.
import { describe, expect, test } from 'bun:test';
import type { ElementNode } from '@openuidev/lang-core';
import { MAX_CHAIN, MAX_NESTING, NestingGuard } from '../src/bridge/guard.ts';
import {
  assertValidView,
  createOpenUIBridge,
  defaultLibrary,
  fixturesLibrary,
  foldStreamEvent,
  interrupted,
  type OpenUILibrary,
  type OpenUIStream,
  type OpenUIView,
  type StreamEvent,
} from '../src/index.ts';
import { chartProps, niceTicks } from '../src/library/adapters/data.ts';
import { drawingAdapters } from '../src/library/adapters/drawing.ts';
import { layoutAdapters } from '../src/library/adapters/layout.ts';
import { paint } from '../src/library/adapters/paint.ts';
import type { AdapterContext } from '../src/library/types.ts';

// ─── Seeded PRNG (Mulberry32) ───

type Rng = {
  readonly seed: number;
  next(): number;
  int(min: number, max: number): number;
  bool(p?: number): boolean;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): T[];
  chunkText(text: string, minSize?: number, maxSize?: number): string[];
};

function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const bool = (p = 0.5) => next() < p;
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const chunkText = (text: string, minSize = 1, maxSize = 16): string[] => {
    const chars = [...text];
    if (!chars.length) return [];
    const chunks: string[] = [];
    let i = 0;
    while (i < chars.length) {
      const len = int(minSize, maxSize);
      chunks.push(chars.slice(i, i + len).join(''));
      i += len;
    }
    return chunks;
  };
  return { seed, next, int, bool, pick, shuffle, chunkText };
}

function withSeed(seed: number, label: string, fn: (rng: Rng) => void): void {
  try {
    fn(createRng(seed));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`[seed=${seed}] ${label}: ${detail}`, { cause: error });
  }
}

/** Snapshot projection excluding revision counters and per-turn timing/perf stats. */
const comparableView = (v: OpenUIView) => ({
  message: v.message,
  streaming: v.streaming,
  incomplete: v.incomplete,
  nodes: v.nodes,
  text: v.text,
  form: v.form,
  table: v.table,
  chart: v.chart,
  svg: v.svg,
  layout: v.layout,
  errors: v.errors,
  events: v.events,
  state: v.state,
  ticking: v.ticking,
  loading: v.loading,
});

/** Finds any non-finite numeric value (and optionally NaN/Infinity strings) anywhere in a structure. */
function findNonFinite(value: unknown, checkStrings = true, path = ''): string[] {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [`${path}=${String(value)}`];
  if (typeof value === 'string') {
    return checkStrings && /\b(?:NaN|Infinity)\b/.test(value) ? [`${path}=${JSON.stringify(value)}`] : [];
  }
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap((item, i) => findNonFinite(item, checkStrings, `${path}[${i}]`));
  return Object.entries(value).flatMap(([k, v]) => findNonFinite(v, checkStrings, path ? `${path}.${k}` : k));
}

// ─── 1. NestingGuard chunking equivalence ───

const GUARD_UTF8 = ['café', '日本語', '🚀', 'λ', '—', 'naïve', 'αβγ'];
const GUARD_IDENTS = ['a', 'foo', 'bar', '$x', 'item', 'v1', 'next'];
const GUARD_OPS = ['+', '-', '*', '/', '%', '!', '&', '|', '<', '>', '=', '?'];
const BRACKET_PAIRS = [
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
] as const;

function randomGuardLine(rng: Rng, i: number, allowHostile: boolean): string {
  const kind = rng.int(0, 9);
  if (allowHostile && kind === 0) {
    const depth = MAX_NESTING + rng.int(1, 16);
    const [o, c] = rng.pick(BRACKET_PAIRS);
    return `deep${i} = ${o.repeat(depth)}1${c.repeat(depth)}`;
  }
  if (allowHostile && kind === 1) {
    const len = MAX_CHAIN + rng.int(1, 20);
    const unit = rng.pick(['.b', '/1', '+1']);
    const head = unit === '.b' ? 'a' : '1';
    return `chain${i} = ${head}${unit.repeat(len)}`;
  }
  if (kind === 2) {
    return `// ${rng.pick(GUARD_UTF8)} // ((({{[""'' .a.b / ${'('.repeat(rng.int(1, 20))}`;
  }
  if (kind === 3) {
    const q = rng.bool() ? '"' : "'";
    return `s${i} = Text(${q}hi \\${q} \\\\ // .a.b / ((( ${rng.pick(GUARD_UTF8)} \\${q}${q})`;
  }
  if (kind === 4) {
    const parts = [rng.pick(GUARD_IDENTS)];
    for (let s = 0; s < rng.int(2, 8); s++) {
      parts.push(
        rng.pick([
          `.${rng.pick(GUARD_IDENTS)}`,
          ` / ${rng.int(1, 99)}.${rng.int(0, 99)}`,
          ` ${rng.pick(GUARD_OPS)} ${rng.pick(GUARD_IDENTS)}`,
          `, ${rng.pick(GUARD_IDENTS)}.${rng.pick(GUARD_IDENTS)}`,
        ]),
      );
    }
    return `expr${i} = (${parts.join('')})`;
  }
  if (kind === 5) {
    const opens: string[] = [];
    const closes: string[] = [];
    for (let k = 0; k < rng.int(1, 8); k++) {
      const [o, c] = rng.pick(BRACKET_PAIRS);
      opens.push(o);
      closes.unshift(c);
    }
    return `n${i} = ${opens.join('')}${rng.pick(GUARD_IDENTS)}.${rng.pick(GUARD_IDENTS)} / 2${closes.join('')} // ${rng.pick(GUARD_UTF8)}`;
  }
  if (kind === 6) {
    return `m${i} = Stack([\n  Text("${rng.pick(GUARD_UTF8)}"),\n  // comment / .x\n  Text("ok")\n])`;
  }
  const tail = rng.bool(0.25) ? rng.pick([' /', ' .', ' // end']) : '';
  return `t${i} = Text("${rng.pick(GUARD_UTF8)} ${rng.int(0, 99)}")${tail}`;
}

function randomGuardSnippet(rng: Rng, allowHostile: boolean): string {
  const lines = Array.from({ length: rng.int(2, 7) }, (_, i) => randomGuardLine(rng, i, allowHostile));
  const trailing = rng.bool(0.7) ? '\n' : rng.pick(['', '/', '.', '// eof']);
  return lines.join('\n') + trailing;
}

function splitAtSpecialBoundaries(text: string): number[] {
  const cuts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '/' || c === '.' || c === '\\' || c === '\n') cuts.push(i + 1);
  }
  if (cuts.at(-1) !== text.length) cuts.push(text.length);
  return cuts;
}

describe('property: NestingGuard chunking equivalence', () => {
  test('120 randomized snippets match whole-string scan across random partitions and / . boundaries', () => {
    for (let seed = 1; seed <= 120; seed++) {
      withSeed(seed, 'NestingGuard chunking', (rng) => {
        const src = randomGuardSnippet(rng, seed % 3 === 0);
        const whole = new NestingGuard();
        const expectedProgram = whole.program(src);
        const expectedErrors = whole.errors();

        // 1. Three random chunk partitions
        for (let p = 0; p < 3; p++) {
          const inc = new NestingGuard();
          const maxStep = p === 0 ? 3 : p === 1 ? 17 : 64;
          let pos = 0;
          let stepCount = 0;
          while (pos < src.length) {
            pos = Math.min(src.length, pos + rng.int(1, maxStep));
            const prefix = src.slice(0, pos);
            const got = inc.program(prefix);
            // Also spot-check intermediate prefix equivalence against a fresh guard.
            if (src.length < 400 || stepCount % 16 === 0 || pos === src.length) {
              const fresh = new NestingGuard();
              expect(got).toBe(fresh.program(prefix));
              expect(inc.errors()).toEqual(fresh.errors());
            }
            stepCount++;
          }
          expect(inc.program(src)).toBe(expectedProgram);
          expect(inc.errors()).toEqual(expectedErrors);
        }

        // 2. Explicit cuts immediately after every `/`, `.`, `\`, and `\n`
        const special = new NestingGuard();
        const boundaries = splitAtSpecialBoundaries(src);
        for (let b = 0; b < boundaries.length; b++) {
          const end = boundaries[b]!;
          const prefix = src.slice(0, end);
          const got = special.program(prefix);
          if (src.length < 600 || b === boundaries.length - 1) {
            const fresh = new NestingGuard();
            expect(got).toBe(fresh.program(prefix));
            expect(special.errors()).toEqual(fresh.errors());
          }
        }
        expect(special.program(src)).toBe(expectedProgram);
        expect(special.errors()).toEqual(expectedErrors);
      });
    }
  });

  test('1-character splits match fresh scan at every UTF-16 boundary (40 seeds including hostile nesting)', () => {
    for (let seed = 1001; seed <= 1040; seed++) {
      withSeed(seed, 'NestingGuard 1-char splits', (rng) => {
        // Keep 1-char programs compact while still hitting MAX_NESTING (> 256) on every 5th seed.
        const includeHostileNesting = seed % 5 === 0;
        const src = includeHostileNesting
          ? `ok1 = Text("café 🚀")\n// ${'('.repeat(20)} .a.b / c\nbad = ${'('.repeat(MAX_NESTING + 4)}1${')'.repeat(MAX_NESTING + 4)}\nok2 = a.b / 2\n`
          : randomGuardSnippet(rng, false);
        const inc = new NestingGuard();
        for (let i = 1; i <= src.length; i++) {
          const prefix = src.slice(0, i);
          const fresh = new NestingGuard();
          expect(inc.program(prefix)).toBe(fresh.program(prefix));
          expect(inc.errors()).toEqual(fresh.errors());
        }
      });
    }
  });

  test('non-monotonic / reset input matches fresh NestingGuard scan', () => {
    for (let seed = 2001; seed <= 2030; seed++) {
      withSeed(seed, 'NestingGuard reset', (rng) => {
        const first = randomGuardSnippet(rng, rng.bool(0.4));
        const second = randomGuardSnippet(rng, rng.bool(0.4));
        const guard = new NestingGuard();
        guard.program(first.slice(0, Math.max(1, Math.floor(first.length / 2))));
        guard.program(first);
        // Feed a completely different program (or truncated prefix)
        const resetTarget = rng.bool(0.5) ? second : first.slice(0, Math.max(0, first.length - rng.int(1, 10)));
        const fresh = new NestingGuard();
        expect(guard.program(resetTarget)).toBe(fresh.program(resetTarget));
        expect(guard.errors()).toEqual(fresh.errors());
      });
    }
  });
});

// ─── 2. OpenUIBridge chunk-split convergence + assertValidView ───

type ProgramCase = {
  name: string;
  library: OpenUILibrary;
  source: string;
};

const BRIDGE_CORPUS: ProgramCase[] = [
  {
    name: 'each-dynamic-cards',
    library: defaultLibrary,
    source: [
      '$filter = "all"',
      'items = [{name: "Alpha", score: 10}, {name: "Beta", score: 25}, {name: "Gamma", score: 40}]',
      'root = Col([Title("Scores"), Col(@Each(items, "it", Card([Text(it.name), Badge("" + it.score, "info")])))])',
      '',
    ].join('\n'),
  },
  {
    name: 'forms-bindings-and-rules',
    library: defaultLibrary,
    source: [
      '$name = "Ada"',
      '$agree = true',
      '$count = 5',
      '$role = "dev"',
      '$secs = 30',
      'root = Col([Form([f1, f2, f3, f4, f5, send])])',
      'f1 = Input($name, "Name", "text", "Your name", {required: true, minLength: 2})',
      'f2 = Checkbox($agree, "Accept terms")',
      'f3 = Slider($count, 0, 10, 1, "Count")',
      'f4 = Select($role, ["dev", "ops", "pm"], "Role")',
      'f5 = Timer($secs, "Countdown")',
      'send = Button("Submit", @ToAssistant("submitted"))',
      '',
    ].join('\n'),
  },
  {
    name: 'charts-all-kinds',
    library: defaultLibrary,
    source: [
      'rows = [{m: "Jan", a: 10, b: 20}, {m: "Feb", a: 30, b: 15}, {m: "Mar", a: 25, b: 35}]',
      'root = Col([c1, c2, c3, c4, c5])',
      'c1 = Chart("bar", rows, "m", ["a", "b"], "number", true, 180)',
      'c2 = Chart("line", rows, "m")',
      'c3 = Chart("area", rows, "m")',
      'c4 = Chart("donut", rows, "m", ["a"], "percent")',
      'c5 = Chart("scatter", [{x: 1, y: 4}, {x: 3, y: 9}, {x: 5, y: 2}], "x")',
      '',
    ].join('\n'),
  },
  {
    name: 'svg-nested-groups-and-shapes',
    library: defaultLibrary,
    source: [
      'root = Col([s1, s2])',
      's1 = Svg([Circle(20, 20, 10, "info"), G([Rect(5, 5, 30, 12, 2, "success"), G([Line(0, 0, 40, 40, "danger", 2), Path("M0 0 L20 10 L40 0 Z", "none", "ink")], "translate(2 2)", 0.8)], "scale(1)", 0.9), SvgText("Hi", 10, 35, "ink", 12, "start", "bold")], "0 0 60 60", "Diagram")',
      's2 = Svg([Polyline("0,0 10,20 30,10"), Polygon("5,5 25,5 15,25"), Ellipse(20, 20, 15, 8)], "")',
      '',
    ].join('\n'),
  },
  {
    name: 'table-with-badges-and-numbers',
    library: defaultLibrary,
    source: [
      'root = Col([tbl])',
      'tbl = Table(["Item", "Status", "Qty"], [["Tea", Badge("In stock", "success"), 12], ["Coffee", Badge("Low", "warning"), 2], ["Milk", Text("Out"), 0]])',
      '',
    ].join('\n'),
  },
  {
    name: 'layout-tabs-accordion-carousel-markdown',
    library: defaultLibrary,
    source: [
      'root = Col([md, tabs, acc, car, grid])',
      'md = Markdown("# Hello\\n\\n| A | B |\\n| --- | --- |\\n| 1 | **2** |\\n\\n- item `code`")',
      'tabs = Tabs([TabItem("One", [Text("First")]), TabItem("Two", [Text("Second")])])',
      'acc = Accordion([AccordionItem("Q1", [Text("A1")], true)])',
      'car = Carousel([Card([Text("Slide 1")]), Card([Text("Slide 2")])], 200, 2)',
      'grid = Grid([Box([Text("G1")], "col", 1, 2), Box([Text("G2")], "row", 2, 2)], 2, 120, 2)',
      '',
    ].join('\n'),
  },
  {
    name: 'message-framing-markers',
    library: fixturesLibrary,
    source: [
      ']]>openui:context',
      'thinking about the reply',
      ']]>openui:content',
      'root = Stack([Text("framed"), Button("Go", @ToAssistant("go"))])',
      ']]>openui:end',
      '',
    ].join('\n'),
  },
  {
    name: 'reference-cycle-self-and-mutual',
    library: defaultLibrary,
    source: 'root = Col([a, Text("safe")])\na = Col([b])\nb = Col([a])\n',
  },
  {
    name: 'unresolved-references',
    library: defaultLibrary,
    source: 'root = Col([missingA, Text("present"), missingB])\n',
  },
  {
    name: 'malformed-syntax-and-unknown-components',
    library: defaultLibrary,
    source: 'root = Col([Text("ok"), GhostWidget("x"), Text("unclosed\n',
  },
  {
    name: 'hostile-deep-nesting-cut-with-valid-root',
    library: fixturesLibrary,
    source: `bad = ${'('.repeat(MAX_NESTING + 10)}1${')'.repeat(MAX_NESTING + 10)}\nroot = Stack([Text("survived")])\n`,
  },
  {
    name: 'hostile-chain-cut-with-valid-root',
    library: fixturesLibrary,
    source: `bad = a${'.b'.repeat(MAX_CHAIN + 10)}\nroot = Stack([Text("survived-chain")])\n`,
  },
  {
    name: 'hostile-nested-each-budget-trip',
    library: fixturesLibrary,
    source: [
      `xs = [${Array.from({ length: 65 }, (_, i) => i).join(', ')}]`,
      'root = Stack(@Each(xs, "a", Stack(@Each(xs, "b", Text("" + a)))))',
      '',
    ].join('\n'),
  },
  {
    name: 'hostile-fanout-uses-ceiling',
    library: fixturesLibrary,
    source: [
      `root = Stack([${Array(10).fill('a').join(', ')}])`,
      `a = Stack([${Array(10).fill('b').join(', ')}])`,
      `b = Stack([${Array(10).fill('c').join(', ')}])`,
      `c = Stack([${Array(10).fill('d').join(', ')}])`,
      `d = Stack([${Array(10).fill('e').join(', ')}])`,
      'e = Text("leaf")',
      '',
    ].join('\n'),
  },
  {
    name: 'empty-and-comments-only',
    library: defaultLibrary,
    source: '// just a comment\n   \n',
  },
];

describe('property: OpenUIBridge chunk-split convergence and assertValidView', () => {
  test('diverse valid, malformed, and hostile programs converge across random chunk splits with verify: true', () => {
    for (let idx = 0; idx < BRIDGE_CORPUS.length; idx++) {
      const item = BRIDGE_CORPUS[idx]!;
      const singleBridge = createOpenUIBridge({ library: item.library, verify: true });
      const single = singleBridge.view('m', item.source, true);
      assertValidView(single);

      const trials = item.name.startsWith('hostile-') ? 3 : 5;
      for (let trial = 0; trial < trials; trial++) {
        const seed = 3000 + idx * 100 + trial;
        withSeed(seed, `bridge convergence (${item.name}, trial ${trial})`, (rng) => {
          const bridge = createOpenUIBridge({ library: item.library, verify: true });
          const maxChunk = trial === 0 ? 11 : trial === 1 ? 29 : trial === 2 ? 67 : 140;
          const chunks = rng.chunkText(item.source, 1, maxChunk);
          let acc = '';
          for (const chunk of chunks) {
            acc += chunk;
            const mid = bridge.view('m', acc, false);
            assertValidView(mid);
          }
          const final = bridge.view('m', acc, true);
          assertValidView(final);
          expect(comparableView(final)).toEqual(comparableView(single));
        });
      }
    }
  });

  test('edit-over-base patches converge across random chunk splits and freeze base controls while streaming', () => {
    const editPairs = [
      {
        name: 'replace-and-add',
        base: '$sel = "A"\nroot = Stack([t, go])\nt = Text($sel)\ngo = Button("Go", @Set($sel, "B"))\n',
        patch: 't = Text("updated: " + $sel)\nextra = Text("added")\nroot = Stack([t, extra, go])\n',
      },
      {
        name: 'delete-and-gc',
        base: 'root = Stack([a, b])\na = Text("keep")\nb = Text("drop")\n',
        patch: 'root = Stack([a])\n',
      },
      {
        name: 'framed-edit-patch',
        base: 'root = Stack([t])\nt = Text("old")\n',
        patch: ']]>openui:content\nt = Text("new")\n]]>openui:end\n',
      },
    ];

    for (let idx = 0; idx < editPairs.length; idx++) {
      const pair = editPairs[idx]!;
      const singleBridge = createOpenUIBridge({ library: fixturesLibrary, verify: true });
      singleBridge.view('base', pair.base, true);
      const single = singleBridge.view('edit', pair.patch, true, 'base');

      for (let trial = 0; trial < 5; trial++) {
        const seed = 4000 + idx * 100 + trial;
        withSeed(seed, `edit-over-base (${pair.name}, trial ${trial})`, (rng) => {
          const bridge = createOpenUIBridge({ library: fixturesLibrary, verify: true });
          bridge.view('base', pair.base, true);
          const chunks = rng.chunkText(pair.patch, 1, trial === 0 ? 4 : 18);
          let acc = '';
          for (const chunk of chunks) {
            acc += chunk;
            const frozen = bridge.view('edit', acc, false, 'base');
            assertValidView(frozen);
            expect(frozen.nodes.every((n) => n.disabled)).toBe(true);
          }
          const final = bridge.view('edit', acc, true, 'base');
          assertValidView(final);
          expect(comparableView(final)).toEqual(comparableView(single));
        });
      }
    }
  });
});

// ─── 3. Numeric & adapter finiteness invariants + CSS_COLOR sanitization ───

const EXTREME_NUMBERS: readonly number[] = [
  0,
  -0,
  1,
  -1,
  0.5,
  -0.5,
  5e-324,
  -5e-324,
  Number.MIN_VALUE,
  1e-308,
  -1e-308,
  1e-12,
  1e15,
  -1e15,
  1e16,
  -1e16,
  1e300,
  -1e300,
  1e308,
  -1e308,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

function randomWeirdNumber(rng: Rng): number {
  if (rng.bool(0.55)) return rng.pick(EXTREME_NUMBERS);
  const exp = rng.int(-320, 308);
  const sign = rng.bool() ? 1 : -1;
  return sign * (rng.next() * 9 + 1) * 10 ** exp;
}

const dummyCtx = (props: Record<string, unknown>, typeName = 'Test'): AdapterContext => ({
  el: { type: 'element', typeName, props, partial: false },
  props,
  form: '',
  field: () => undefined,
  timerRunning: false,
  submitted: false,
});

describe('property: numeric and adapter finiteness invariants', () => {
  test('niceTicks always terminates, returns finite strictly-increasing ticks covering [min, max]', () => {
    const explicitPairs: [number, number, number?][] = [
      [0, 0],
      [-0, 0],
      [1e15, 1e15 + 1],
      [1e308, Number.MAX_VALUE],
      [-1e308, 1e308],
      [5e-324, 1e-320],
      [-5e-324, 5e-324],
      [Number.NaN, 10],
      [0, Number.NaN],
      [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY],
      [10, -10],
      [0, 100, 0],
      [0, 100, -4],
      [0, 100, Number.NaN],
      [0, 100, Number.POSITIVE_INFINITY],
      [0, 100, 10_000],
    ];
    for (const [min, max, count] of explicitPairs) {
      const ticks = niceTicks(min, max, count);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      expect(ticks.length).toBeLessThanOrEqual(32);
      for (let i = 0; i < ticks.length; i++) {
        expect(Number.isFinite(ticks[i]!)).toBe(true);
        if (i > 0) expect(ticks[i]!).toBeGreaterThan(ticks[i - 1]!);
      }
      if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
        expect(ticks[0]!).toBeLessThanOrEqual(min);
        expect(ticks.at(-1)!).toBeGreaterThanOrEqual(max);
      }
    }

    for (let seed = 5001; seed <= 5300; seed++) {
      withSeed(seed, 'niceTicks fuzz', (rng) => {
        const min = randomWeirdNumber(rng);
        const max = randomWeirdNumber(rng);
        const count = rng.bool(0.3) ? randomWeirdNumber(rng) : rng.int(1, 20);
        const ticks = niceTicks(min, max, count);
        expect(ticks.length).toBeGreaterThanOrEqual(2);
        expect(ticks.length).toBeLessThanOrEqual(32);
        for (let i = 0; i < ticks.length; i++) {
          expect(Number.isFinite(ticks[i]!)).toBe(true);
          if (i > 0) expect(ticks[i]!).toBeGreaterThan(ticks[i - 1]!);
        }
        if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
          expect(ticks.at(-1)!).toBeGreaterThanOrEqual(max);
          // When min is negative and tiny relative to max, min / step can underflow to -0 in IEEE-754
          // (so ticks[0] becomes 0); otherwise ticks[0] covers min.
          const step = ticks[1]! - ticks[0]!;
          if (min >= 0 || min / step !== 0) {
            expect(ticks[0]!).toBeLessThanOrEqual(min);
          }
        }
      });
    }
  });

  test('chartProps and Chart through bridge stay finite across extreme/subnormal/NaN/Infinity inputs', () => {
    const kinds = ['bar', 'line', 'area', 'pie', 'donut', 'scatter'] as const;
    for (let seed = 6001; seed <= 6120; seed++) {
      withSeed(seed, 'chartProps fuzz', (rng) => {
        const kind = rng.pick(kinds);
        const rowCount = rng.int(0, 12);
        const data = Array.from({ length: rowCount }, (_, i) => ({
          x: kind === 'scatter' ? randomWeirdNumber(rng) : `r${i}`,
          a: rng.bool(0.15) ? null : randomWeirdNumber(rng),
          b: rng.bool(0.2) ? 'text' : randomWeirdNumber(rng),
        }));
        const props = chartProps({
          type: kind,
          data,
          x: 'x',
          stacked: rng.bool(),
          height: randomWeirdNumber(rng),
        });
        expect(findNonFinite(props, false)).toEqual([]);
        // Geometry, ticks, series paths, and plotted point cells must never carry NaN/Infinity strings.
        expect(findNonFinite({ ...props, labels: [] })).toEqual([]);
      });
    }

    // Also drive Chart programs through OpenUIBridge({ verify: true })
    const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
    for (let seed = 6201; seed <= 6220; seed++) {
      withSeed(seed, 'Chart bridge verify', (rng) => {
        const kind = rng.pick(kinds);
        const nums = [0, -0, 1, -1, 5e-324, 1e-308, 1e15, -1e15, 1e308, -1e308];
        const rows = Array.from({ length: rng.int(1, 6) }, (_, i) => {
          const v1 = rng.pick(nums);
          const v2 = rng.pick(nums);
          return `{m: ${kind === 'scatter' ? rng.pick(nums) : `"p${i}"`}, a: ${v1}, b: ${v2}}`;
        }).join(', ');
        const h = rng.pick([0, -50, 120, 1e308, 5e-324]);
        const prog = `root = Chart("${kind}", [${rows}], "m", ["a", "b"], "number", ${rng.bool()}, ${h})\n`;
        const view = bridge.view(`c-${seed}`, prog, true);
        assertValidView(view);
        expect(findNonFinite(view.chart)).toEqual([]);
      });
    }
  });

  test('SVG bounds() and drawingAdapters.Svg stay finite with valid slices on hostile shapes', () => {
    const makeShape = (rng: Rng, depth = 0): ElementNode => {
      if (depth < 10 && rng.bool(0.25)) {
        const kids = Array.from({ length: rng.int(0, 3) }, () => makeShape(rng, depth + 1));
        return {
          type: 'element',
          typeName: 'G',
          props: {
            children: kids,
            transform: rng.pick([
              'translate(10 20)',
              'scale(NaN)',
              'rotate(Infinity)',
              'bad(1,2)',
              'matrix(1 0 0 1 0 0)',
            ]),
            opacity: randomWeirdNumber(rng),
          },
          partial: false,
        };
      }
      const typeName = rng.pick([
        'Circle',
        'Ellipse',
        'Rect',
        'Line',
        'Path',
        'Polyline',
        'Polygon',
        'SvgText',
      ] as const);
      const common = { stroke: 'ink', strokeWidth: randomWeirdNumber(rng), opacity: randomWeirdNumber(rng) };
      switch (typeName) {
        case 'Circle':
          return {
            type: 'element',
            typeName,
            props: { ...common, cx: randomWeirdNumber(rng), cy: randomWeirdNumber(rng), r: randomWeirdNumber(rng) },
            partial: false,
          };
        case 'Ellipse':
          return {
            type: 'element',
            typeName,
            props: {
              ...common,
              cx: randomWeirdNumber(rng),
              cy: randomWeirdNumber(rng),
              rx: randomWeirdNumber(rng),
              ry: randomWeirdNumber(rng),
            },
            partial: false,
          };
        case 'Rect':
          return {
            type: 'element',
            typeName,
            props: {
              ...common,
              x: randomWeirdNumber(rng),
              y: randomWeirdNumber(rng),
              width: randomWeirdNumber(rng),
              height: randomWeirdNumber(rng),
              rx: randomWeirdNumber(rng),
            },
            partial: false,
          };
        case 'Line':
          return {
            type: 'element',
            typeName,
            props: {
              ...common,
              x1: randomWeirdNumber(rng),
              y1: randomWeirdNumber(rng),
              x2: randomWeirdNumber(rng),
              y2: randomWeirdNumber(rng),
            },
            partial: false,
          };
        case 'Path':
          return {
            type: 'element',
            typeName,
            props: {
              ...common,
              d: rng.pick([
                `M ${randomWeirdNumber(rng)} ${randomWeirdNumber(rng)} L ${randomWeirdNumber(rng)} ${randomWeirdNumber(rng)}`,
                'M 1e309 1e309 L -1e309 -1e309',
                'M 1e308 1e308 L -1e308 -1e308',
                'M 5e-324 5e-324 L 1e-320 1e-320',
                'M 0 0 Z',
                'javascript:alert(1)',
                '',
              ]),
            },
            partial: false,
          };
        case 'Polyline':
        case 'Polygon':
          return {
            type: 'element',
            typeName,
            props: {
              ...common,
              points: rng.pick([
                `${randomWeirdNumber(rng)},${randomWeirdNumber(rng)} ${randomWeirdNumber(rng)},${randomWeirdNumber(rng)}`,
                '1e308,1e308 -1e308,-1e308',
                '1e309,0 0,1e309',
                '5e-324,0 0,5e-324',
                '1,2,3',
                'NaN,Infinity 0,0',
              ]),
            },
            partial: false,
          };
        case 'SvgText':
          return {
            type: 'element',
            typeName,
            props: {
              ...common,
              text: 'hello',
              x: randomWeirdNumber(rng),
              y: randomWeirdNumber(rng),
              size: randomWeirdNumber(rng),
            },
            partial: false,
          };
      }
    };

    for (let seed = 7001; seed <= 7120; seed++) {
      withSeed(seed, 'SVG bounds fuzz', (rng) => {
        const children = Array.from({ length: rng.int(0, 8) }, () => makeShape(rng));
        // Empty or invalid viewBox forces bounds() calculation.
        const viewBox = rng.pick(['', '0 0 -10 10', 'NaN 0 10 10', '0 0 Infinity 10', '1 2 3']);
        const props = { children, viewBox, width: randomWeirdNumber(rng), height: randomWeirdNumber(rng) };
        const adapted = drawingAdapters.Svg.adapt(dummyCtx(props, 'Svg'));
        expect(findNonFinite(adapted)).toEqual([]);
        const row = adapted.family?.name === 'svg' ? adapted.family.row : null;
        expect(row).not.toBeNull();
        expect(row!.width).toBeGreaterThan(0);
        expect(row!.height).toBeGreaterThan(0);
        const boxNums = row!.viewBox.split(' ').map(Number);
        expect(boxNums.length).toBe(4);
        expect(boxNums.every(Number.isFinite)).toBe(true);
      });
    }

    const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
    for (let seed = 7201; seed <= 7220; seed++) {
      withSeed(seed, 'SVG bridge verify', (rng) => {
        const n = () => rng.pick([0, -10, 5e-324, 1e15, 1e308, -1e308]);
        const prog =
          `root = Svg([Circle(${n()}, ${n()}, ${n()}), Rect(${n()}, ${n()}, ${n()}, ${n()}), ` +
          `Path("M ${n()} ${n()} L ${n()} ${n()}"), Polyline("${n()},${n()} ${n()},${n()}")], "")\n`;
        const view = bridge.view(`s-${seed}`, prog, true);
        assertValidView(view);
        expect(findNonFinite(view.svg)).toEqual([]);
      });
    }
  });

  test('layout adapters stay finite across extreme/subnormal/negative/NaN/Infinity inputs', () => {
    const components = ['Col', 'Row', 'Box', 'Grid', 'Card', 'Carousel'] as const;
    for (let seed = 8001; seed <= 8150; seed++) {
      withSeed(seed, 'layout adapters fuzz', (rng) => {
        const comp = rng.pick(components);
        const props: Record<string, unknown> = {
          children: [],
          gap: randomWeirdNumber(rng),
          padding: randomWeirdNumber(rng),
          columns: randomWeirdNumber(rng),
          minChildWidth: randomWeirdNumber(rng),
          flex: randomWeirdNumber(rng),
          itemWidth: randomWeirdNumber(rng),
          radius: rng.bool(0.7) ? randomWeirdNumber(rng) : rng.pick(['sm', 'md', 'full', 'invalid']),
          width: randomWeirdNumber(rng),
          height: randomWeirdNumber(rng),
        };
        const adapted = layoutAdapters[comp].adapt(dummyCtx(props, comp));
        expect(findNonFinite(adapted)).toEqual([]);
      });
    }

    const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
    for (let seed = 8201; seed <= 8220; seed++) {
      withSeed(seed, 'layout bridge verify', (rng) => {
        const n = () => rng.pick([0, -5, 5e-324, 1e15, 1e308, -1e308]);
        const prog =
          `root = Col([Box([Text("a")], "row", ${n()}, ${n()}, "surface", ${n()}, true, ${n()}, ${n()}, ${n()}), ` +
          `Grid([Text("b"), Text("c")], ${n()}, ${n()}, ${n()}), ` +
          `Carousel([Card([Text("d")], "soft", ${n()}, ${n()})], ${n()}, ${n()})], ${n()})\n`;
        const view = bridge.view(`l-${seed}`, prog, true);
        assertValidView(view);
        expect(findNonFinite(view.layout)).toEqual([]);
      });
    }
  });

  test('paint / CSS_COLOR accepts valid tokens & colors and rejects injection characters', () => {
    const FALLBACK = '__FALLBACK__';
    const validColors = [
      'ink',
      '  Danger  ',
      'chart1',
      'transparent',
      '#fff',
      '#123456',
      '#12345678',
      'rgb(10, 20, 30)',
      'rgba(255 0 128 / 50%)',
      'hsl(120deg 50% 40%)',
      'oklch(0.7 0.15 180)',
      'rebeccapurple',
    ];
    for (const c of validColors) {
      expect(paint(c, FALLBACK)).not.toBe(FALLBACK);
    }

    const explicitInjections = [
      'red; background: url(https://evil.test)',
      'rgb(1, 2, 3); color: blue',
      'rgb(1, 2, 3)<script>',
      'red<b>',
      'url(https://evil.test)',
      'expression(alert(1))',
      'var(--secret)',
      'calc(100% - 10px)',
      'rgb(1,2,3)(4)',
      'rgb(var(--x))',
      'rgb(1, 2, 3) url(x)',
      '#fff;margin:0',
      'red\nblue',
      'javascript:alert(1)',
      'rgba(1,2,3,4);',
      'hsl(1,2%,3%)>',
      '(<red>)',
    ];
    for (const bad of explicitInjections) {
      expect(paint(bad, FALLBACK)).toBe(FALLBACK);
    }

    // Fuzz 250 random strings containing injection characters `;`, `<`, `>`, `(`, `)`
    const injectChars = [';', '<', '>', '(', ')'];
    const baseParts = ['red', '#ff00aa', 'rgb(10, 20, 30)', 'oklch(0.5 0.1 90)', 'ink', '123', 'url', 'var'];
    for (let seed = 9001; seed <= 9250; seed++) {
      withSeed(seed, 'CSS_COLOR injection fuzz', (rng) => {
        const base = rng.pick(baseParts);
        const ch = rng.pick(injectChars);
        const pos = rng.int(0, base.length);
        const mutated = base.slice(0, pos) + ch + rng.pick(['', 'x', 'color:red', '()', '1']) + base.slice(pos);
        // Any string containing `;`, `<`, `>` or non-single-valid-color-fn parens MUST be rejected.
        const hasHardReject = /[;<>]/.test(mutated);
        const openCount = (mutated.match(/\(/g) ?? []).length;
        const closeCount = (mutated.match(/\)/g) ?? []).length;
        const result = paint(mutated, FALLBACK);
        if (hasHardReject || openCount !== closeCount || openCount > 1) {
          expect(result).toBe(FALLBACK);
        }
        // Even if accepted, the output must never contain `;`, `<`, `>`, or more than one `(` / `)`.
        if (result !== FALLBACK) {
          expect(/[;<>]/.test(result)).toBe(false);
          expect((result.match(/\(/g) ?? []).length).toBeLessThanOrEqual(1);
          expect((result.match(/\)/g) ?? []).length).toBeLessThanOrEqual(1);
        }
      });
    }
  });
});

// ─── 4. SSE foldStreamEvent state machine invariants ───

function randomStreamEvent(rng: Rng): { event: StreamEvent; literalUndefined: boolean } {
  const kind = rng.int(0, 9);
  switch (kind) {
    case 0:
    case 1:
    case 2: {
      // Valid message JSON
      const payload = rng.pick([
        'root = Text("hi")\n',
        '',
        'chunk-' + rng.int(0, 99),
        'café 🚀',
        'undefined',
        '{"nested":true}',
      ]);
      return {
        event: { type: 'message', data: JSON.stringify({ t: payload }) },
        literalUndefined: payload.includes('undefined'),
      };
    }
    case 3:
      // Malformed JSON in message
      return {
        event: { type: 'message', data: rng.pick(['{bad', 'null', '[]', '123', '"raw"']) },
        literalUndefined: false,
      };
    case 4:
      // Non-string `t` in message JSON
      return {
        event: {
          type: 'message',
          data: JSON.stringify(rng.pick([{ t: 42 }, { t: null }, { t: true }, { t: {} }, { t: [] }, { x: 'no-t' }])),
        },
        literalUndefined: false,
      };
    case 5:
      // Empty data heartbeat
      return { event: { type: 'message', data: '' }, literalUndefined: false };
    case 6:
      // Unknown / keepalive event type
      return { event: { type: rng.pick(['ping', 'keepalive', 'meta']), data: 'ok' }, literalUndefined: false };
    case 7:
      // End event
      return { event: { type: 'end', data: '' }, literalUndefined: false };
    case 8:
      // Server error (JSON and plain text)
      return {
        event: {
          type: 'error',
          data: rng.pick([
            JSON.stringify({ message: 'rate limit' }),
            JSON.stringify({ message: '' }),
            JSON.stringify({ message: 123 }),
            'null',
            'upstream timeout',
            '   ',
            '',
          ]),
        },
        literalUndefined: false,
      };
    default:
      // Host network error
      return {
        event: { type: 'error', data: '', kind: rng.pick(['Network', 'Timeout', 'Abort']), message: 'closed' },
        literalUndefined: false,
      };
  }
}

describe('property: SSE foldStreamEvent state machine invariants', () => {
  test('250 randomized event sequences satisfy terminal immutability, mutual exclusion, chunk count, and text fidelity', () => {
    for (let seed = 10_001; seed <= 10_250; seed++) {
      withSeed(seed, 'foldStreamEvent state machine', (rng) => {
        const state: OpenUIStream = { text: '', done: false, chunks: 0, error: '' };
        const steps = rng.int(1, 40);
        let acceptedChunks = 0;
        let expectedText = '';
        let literalUndefinedSent = false;
        let terminalSnapshot: OpenUIStream | null = null;

        for (let i = 0; i < steps; i++) {
          const { event, literalUndefined } = randomStreamEvent(rng);
          const wasTerminal = state.done || state.error !== '';

          // Check interrupted() invariant
          const cut = interrupted(event);
          expect(cut).toBe(event.type === 'error' && event.kind !== undefined ? 'interrupted' : '');

          const next = foldStreamEvent(state, event);
          expect(next).not.toBe(state);
          expect(next).toEqual(state);

          // Mutual exclusion: done and error are never both set
          expect(next.done && next.error !== '').toBe(false);

          if (wasTerminal) {
            // Once terminal, no later event mutates state
            expect(next).toEqual(terminalSnapshot!);
          } else {
            if (event.type === 'message' && event.data !== '') {
              let validText: string | null = null;
              try {
                const parsed = JSON.parse(event.data) as { t?: unknown } | null;
                if (typeof parsed?.t === 'string') validText = parsed.t;
              } catch {}
              if (validText !== null) {
                acceptedChunks += 1;
                expectedText += validText;
                if (literalUndefined) literalUndefinedSent = true;
              } else {
                expect(next.error).toBe('malformed stream event');
              }
            }
            if (next.done || next.error !== '') {
              terminalSnapshot = { ...next };
            }
          }

          expect(next.chunks).toBe(acceptedChunks);
          expect(next.text).toBe(expectedText);
          if (!literalUndefinedSent) {
            expect(next.text.includes('undefined')).toBe(false);
          }
        }
      });
    }
  });
});
