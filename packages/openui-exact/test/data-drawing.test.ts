// The data and drawing adapters (Table, Chart, Svg) through the bridge, as the
// views read them: chart geometry that is finite at every stream prefix,
// tables that follow @Sort and @Filter state, and drawings whose groups
// flatten into one shape list.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readRecording } from '../../../apps/server/server.ts';
import { chartProps, formatValue, niceTicks } from '../src/library/adapters/data.ts';
import { diagramOf } from '../src/library/adapters/diagram.ts';
import { drawingAdapters, drawingOf, transformList } from '../src/library/adapters/drawing.ts';
import { paint } from '../src/library/adapters/paint.ts';
import {
  createOpenUIBridge,
  defaultLibrary,
  fixturesLibrary,
  type OpenUIBridge,
  type OpenUIView,
} from '../src/index.ts';

const EXAMPLES = resolve(import.meta.dir, '../../../fixtures/upstream/openui/intelligent-ui/Examples');
const example = (name: string) =>
  readFileSync(resolve(EXAMPLES, `${name}.oui`), 'utf8')
    .split('\n')
    .filter((line) => !line.startsWith('//'))
    .join('\n');

/** Every number inside a value, with its path, for the NaN and Infinity checks. */
function numbers(value: unknown, path = ''): [string, number][] {
  if (typeof value === 'number') return [[path, value]];
  if (typeof value === 'string') return /NaN|Infinity/.test(value) ? [[path, Number.NaN]] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => numbers(v, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => numbers(v, `${path}.${k}`));
  return [];
}
const notFinite = (value: unknown) => numbers(value).filter(([, n]) => !Number.isFinite(n));

/** Streams `text` through a fresh bridge in `step`-character chunks; returns every snapshot. */
function stream(text: string, library = defaultLibrary, step = 7): OpenUIView[] {
  const bridge = createOpenUIBridge({ library });
  const views: OpenUIView[] = [];
  for (let i = step; i < text.length + step; i += step) views.push(bridge.view('m', text.slice(0, i), false));
  views.push(bridge.view('m', text, true));
  return views;
}

describe('Chart', () => {
  const KINDS = ['bar', 'line', 'area', 'pie', 'donut', 'scatter'] as const;
  const DATA: Record<string, unknown> = {
    empty: [],
    'no numbers yet': [{ month: 'Jan' }],
    'single point': [{ month: 'Jan', sales: 30 }],
    'all zero': [
      { month: 'Jan', sales: 0 },
      { month: 'Feb', sales: 0 },
    ],
    partial: [{ month: 'Jan', sales: 30, cost: 22 }, { month: 'Feb', sales: 45 }, { month: 'Mar' }, null, 'x'],
    negative: [
      { month: 'Jan', sales: -5, cost: 3 },
      { month: 'Feb', sales: 8, cost: -2 },
    ],
    huge: [
      { month: 'Jan', sales: 1e300, cost: 1 },
      { month: 'Feb', sales: Number.MAX_VALUE, cost: 2 },
    ],
  };

  // Catches a division by a zero range (one point, all zeros) or a missing
  // value reaching the geometry as NaN, which draws nothing or throws on a host.
  for (const kind of KINDS)
    for (const [name, data] of Object.entries(DATA))
      test(`${kind}, ${name}: every number is finite`, () => {
        for (const stacked of [false, true]) {
          const props = chartProps({ type: kind, data, stacked, x: kind === 'scatter' ? 'sales' : undefined });
          expect(notFinite(props)).toEqual([]);
        }
      });

  test('a chart with no plottable value says so instead of drawing an empty frame', () => {
    expect(chartProps({ type: 'bar', data: [] }).empty).toBe(true);
    expect(chartProps({ type: 'pie', data: [{ name: 'a', value: 0 }] }).empty).toBe(true);
    expect(chartProps({ type: 'line', data: DATA['single point'] }).empty).toBe(false);
  });

  test('Chart-1..Chart-7 give finite geometry with marks at every prefix of their stream', () => {
    for (let i = 1; i <= 7; i++) {
      const views = stream(example(`Chart-${i}`));
      for (const view of views) expect(notFinite(view.chart)).toEqual([]);
      const last = views.at(-1)!;
      expect(last.errors).toEqual([]);
      const chart = last.chart[0]!;
      expect(chart.empty).toBe(false);
      const marks = chart.series.flatMap((s) => [...s.bars, ...s.dots, ...(s.d ? [s.d] : [])]);
      expect(marks.length).toBeGreaterThan(0);
    }
  });

  test('a stacked bar stacks segments; grouped bars sit side by side', () => {
    const data = example('Chart-2');
    const stacked = stream(data).at(-1)!.chart[0]!;
    const [web, app] = stacked.series;
    // The app segment starts where the web one ends, in the same column.
    expect(app!.bars[0]!.x).toBe(web!.bars[0]!.x);
    expect(app!.bars[0]!.y + app!.bars[0]!.height).toBeCloseTo(web!.bars[0]!.y, 0);
    const grouped = stream(example('Chart-1')).at(-1)!.chart[0]!;
    expect(grouped.series[1]!.bars[0]!.x).toBeGreaterThan(grouped.series[0]!.bars[0]!.x);
  });

  test('pie and donut slices close the circle and show their share', () => {
    const pie = stream(example('Chart-6')).at(-1)!.chart[0]!;
    expect(pie.series.map((s) => [s.name, s.share])).toEqual([
      ['Search', '45%'],
      ['Social', '30%'],
      ['Direct', '25%'],
    ]);
    const donut = stream(example('Chart-7')).at(-1)!.chart[0]!;
    expect(donut.series.map((s) => s.share)).toEqual(['42', '18', '11', '7']);
    // A single slice is a whole ring: two half arcs, not one zero-length arc.
    const whole = chartProps({ type: 'donut', data: [{ k: 'a', v: 3 }] });
    expect(whole.series[0]!.d.match(/A/g)?.length).toBe(4);
  });

  test('series keep their key and colour as rows stream in, so the view reuses them', () => {
    const views = stream(example('Chart-1'), defaultLibrary, 3).filter((v) => v.chart[0]?.series.length);
    const first = views[0]!.chart[0]!.series[0]!;
    for (const view of views) {
      const s = view.chart[0]!.series.find((x) => x.name === first.name)!;
      expect([s.key, s.color]).toEqual([first.key, first.color]);
    }
  });

  test('ticks are round numbers that cover the data', () => {
    expect(niceTicks(0, 61)).toEqual([0, 20, 40, 60, 80]);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
    expect(niceTicks(-5, 8)).toEqual([-5, 0, 5, 10]);
  });

  // Bug: a step below float64 ULP at 1e15 stalled `v += step` in an infinite loop;
  // subnormal spans underflowed `raw` to 0 and returned [].
  test('niceTicks handles sub-ULP and subnormal ranges without hanging or returning empty', () => {
    const subUlp = niceTicks(1e15, 1e15 + 0.125);
    expect(subUlp).toEqual([1e15, 1e15 + 0.125]);

    for (const [lo, hi] of [
      [1e-320, 2e-320],
      [5e-324, 1e-323],
    ] as const) {
      const ticks = niceTicks(lo, hi);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      expect(ticks.length).toBeLessThanOrEqual(32);
      expect(ticks.every(Number.isFinite)).toBe(true);
      expect(ticks[0]!).toBeLessThanOrEqual(lo);
      expect(ticks.at(-1)!).toBeGreaterThanOrEqual(hi);
      for (let i = 1; i < ticks.length; i++) expect(ticks[i]!).toBeGreaterThan(ticks[i - 1]!);
    }
  });
});

describe('paint', () => {
  // Bug: unescaped `+-a` in CSS_COLOR matched `;`, `<` and `>` inside rgb(...).
  test('rejects injected punctuation inside CSS colour functions while keeping valid colours', () => {
    expect(paint('rgb(1;2)', '')).toBe('');
    expect(paint('rgb(1<2)', '')).toBe('');
    expect(paint('rgb(1>2)', '')).toBe('');
    expect(paint('rgb(10 20 30 / 50%)', '')).toBe('rgb(10 20 30 / 50%)');
    expect(paint('hsl(-10deg 50% 50%)', '')).toBe('hsl(-10deg 50% 50%)');
  });
});

describe('Chart while it streams', () => {
  const ROWS = [
    { month: 'Jan', sales: 30, cost: 22 },
    { month: 'Feb', sales: 45, cost: 30 },
  ];

  // Bug: a row cut before its last value drew that value as 0.
  test('a row still missing a value draws no mark for it', () => {
    const chart = chartProps({ type: 'bar', data: [ROWS[0], { month: 'Feb', sales: 45 }], x: 'month' });
    const cost = chart.series.find((s) => s.name === 'cost')!;
    expect(cost.bars.map((b) => b.key)).toEqual(['0']);
    expect(chart.points[1]!.label).toBe('Feb: sales 45');
    const line = chartProps({ type: 'line', data: [ROWS[0], { month: 'Feb', sales: 45 }, ROWS[1]], x: 'month' });
    // The cost line breaks at Feb: two runs of one point, no segment through a false 0.
    expect(line.series.find((s) => s.name === 'cost')!.d).toBe('');
  });

  // Bug: `series: ["co"` while the name streamed plotted an all-zero series.
  test('a series name still streaming in plots nothing false', () => {
    const partial = chartProps({ type: 'bar', data: ROWS, x: 'month', series: ['sales', 'co'] });
    expect(partial.series.map((s) => s.name)).toEqual(['sales']);
    const none = chartProps({ type: 'bar', data: ROWS, x: 'month', series: ['co'] });
    expect(none.series.map((s) => s.name)).toEqual(['sales', 'cost']);
    expect(none.yTicks.at(-1)!.label).not.toBe('1');
  });

  // Bug: a final `series: ["cost", "sales"]` swapped the keys and colours drawn so far.
  test('a series keeps its key and colour when the series list reorders it', () => {
    const before = chartProps({ type: 'bar', data: ROWS, x: 'month' });
    const after = chartProps({ type: 'bar', data: ROWS, x: 'month', series: ['cost', 'sales'] });
    const of = (c: typeof before, name: string) => c.series.find((s) => s.name === name)!;
    for (const name of ['sales', 'cost'])
      expect([of(after, name).key, of(after, name).color]).toEqual([of(before, name).key, of(before, name).color]);
  });

  // Bug: a scatter row missing x or y drew at 0 on that axis.
  test('a scatter row missing a number draws no point', () => {
    const chart = chartProps({ type: 'scatter', data: [{ x: 1, y: 7 }, { x: 2 }, { y: 8 }], x: 'x' });
    expect(chart.series.flatMap((s) => s.dots.map((d) => d.key))).toEqual(['0']);
    expect(chart.points.map((p) => p.label)).toEqual(['y: x 1, 7']);
  });

  // An inline program that names its series after its rows: every prefix keeps
  // each series' key and colour, and no bar stands for a value its row lacks.
  test('every prefix of a program declaring series after rows draws only real values', () => {
    const program = [
      'root = Col([c])',
      'c = Chart("bar", [{month: "Jan", sales: 30, cost: 22}, {month: "Feb", sales: 45, cost: 30}, {month: "Mar", sales: 38, cost: 28}], "month", ["cost", "sales"])',
    ].join('\n');
    const real: Record<string, number[]> = { sales: [30, 45, 38], cost: [22, 30, 28] };
    const seen = new Map<string, string>();
    for (const view of stream(program, defaultLibrary, 1)) {
      const chart = view.chart[0];
      if (!chart || chart.empty) continue;
      for (const s of chart.series) {
        const id = `${s.key} ${s.color}`;
        expect(seen.get(s.name) ?? id).toBe(id);
        seen.set(s.name, id);
        expect(Object.keys(real)).toContain(s.name);
        // Each bar's row holds this series' value: its readout names it.
        for (const b of s.bars) expect(chart.points[Number(b.key)]!.label).toContain(`${s.name} `);
      }
    }
    expect([...seen.keys()].sort()).toEqual(['cost', 'sales']);
  });
});

describe('Chart points and density', () => {
  // Bug: past 24 rows a line chart dropped every dot and with them every way to read a value.
  test('a line of any length keeps one inspectable point per row', () => {
    const data = Array.from({ length: 30 }, (_, i) => ({ day: `d${i}`, visits: i % 7 }));
    const chart = chartProps({ type: 'line', data, x: 'day' });
    expect(chart.points.length).toBe(30);
    expect(chart.points[25]!.label).toBe('d25: visits 4');
    expect(chart.points[25]!.cells).toEqual(['d25', '4']);
    expect(chart.headers).toEqual(['day', 'visits']);
  });

  // Bug: bar widths floored at 0.2% overlapped their neighbours past ~100 categories.
  test('dense grouped bars stay inside their columns, and the plot widens to keep them visible', () => {
    const data = Array.from({ length: 300 }, (_, i) => ({ k: `${i}`, a: 1, b: 2, c: 3 }));
    const chart = chartProps({ type: 'bar', data, x: 'k' });
    const band = 100 / 300;
    for (const s of chart.series)
      for (const b of s.bars) {
        const i = Number(b.key);
        expect(b.x).toBeGreaterThanOrEqual(i * band - 0.01);
        expect(b.x + b.width).toBeLessThanOrEqual((i + 1) * band + 0.01);
      }
    expect(chart.minWidth).toBeGreaterThanOrEqual(300 * 3 * 2);
  });

  // Bug: 0.001 and 0.003 both read "0", on the ticks and in the readout.
  test('small values keep their digits', () => {
    const chart = chartProps({
      type: 'bar',
      data: [
        { k: 'a', v: 0.001 },
        { k: 'b', v: 0.003 },
      ],
      x: 'k',
    });
    expect(chart.points.map((p) => p.label)).toEqual(['a: v 0.001', 'b: v 0.003']);
    const ticks = chart.yTicks.map((t) => t.label);
    expect(new Set(ticks).size).toBe(ticks.length);
    expect(formatValue(1234.5678)).toBe('1234.57');
  });

  // Bug: rows with no text key fell back to the number key as x and showed "No data yet".
  test('rows with only numbers plot by row number', () => {
    const chart = chartProps({ type: 'line', data: [{ sales: 30 }, { sales: 45 }] });
    expect(chart.empty).toBe(false);
    expect(chart.labels).toEqual(['1', '2']);
    expect(chart.series.map((s) => s.name)).toEqual(['sales']);
  });

  // Bug: the slices past the fifth folded into Other by position, hiding the largest.
  test('a pie folds its smallest slices into Other', () => {
    const data = [1, 2, 3, 4, 5, 500, 200].map((v, i) => ({ k: `s${i}`, v }));
    const pie = chartProps({ type: 'pie', data, x: 'k' });
    expect(pie.series.map((s) => s.name)).toEqual(['s2', 's3', 's4', 's5', 's6', 'Other']);
    expect(pie.series.at(-1)!.values).toEqual([3]);
  });
});

const cells = (view: OpenUIView) => view.table[0]!.columns.map((c) => c.cells);

/** Presses the node labelled `label`, then reads the page again. */
async function pressLabel(bridge: OpenUIBridge, view: OpenUIView, program: string, label: string) {
  const node = view.nodes.find((n) => n.label === label)!;
  expect((await bridge.act(view.message, node.id, 'press', '')).ok).toBe(true);
  return bridge.view(view.message, program, true);
}

describe('Table', () => {
  test('default: component cells draw as what they say, numbers align to the end', () => {
    const table = stream(example('Table-1')).at(-1)!.table[0]!;
    expect(table.columns.map((c) => [c.label, c.numeric])).toEqual([
      ['Fruit', false],
      ['Qty', true],
      ['Price', true],
      ['Status', false],
    ]);
    const status = table.columns[3]!;
    expect(status.cells).toEqual(['In stock', 'Low', 'Sold out', 'Ask at the counter']);
    expect(status.kinds).toEqual(['badge', 'badge', 'badge', 'muted']);
    expect(status.tones[2]).toBe('-exact-system-red');
  });

  const ITEMS =
    '[{name: "Tea", qty: 2, kind: "drink"}, {name: "Cake", qty: 5, kind: "food"}, {name: "Juice", qty: 1, kind: "drink"}]';

  // Catches a table whose memo keeps the rows of an earlier state: sorting or
  // filtering changes the evaluated rows, never the statement text.
  test('default: rows follow @Sort and @Filter when state changes', async () => {
    const program = [
      '$key = "name"',
      '$kind = ""',
      'root = Col([Button("By qty", @Set($key, "qty")), Button("Drinks", @Set($kind, "drink")), Table(["Name", "Qty"], @Each(sorted, "r", [r.name, r.qty]))])',
      `items = ${ITEMS}`,
      'shown = $kind == "" ? items : @Filter(items, "kind", "==", $kind)',
      'sorted = @Sort(shown, $key)',
    ].join('\n');
    const bridge = createOpenUIBridge({ library: defaultLibrary });
    let view = bridge.view('t', program, true);
    expect(view.errors).toEqual([]);
    expect(cells(view)[0]).toEqual(['Cake', 'Juice', 'Tea']);
    view = await pressLabel(bridge, view, program, 'By qty');
    expect(cells(view)).toEqual([
      ['Juice', 'Tea', 'Cake'],
      ['1', '2', '5'],
    ]);
    view = await pressLabel(bridge, view, program, 'Drinks');
    expect(cells(view)[0]).toEqual(['Juice', 'Tea']);
    expect(view.table[0]!.rows).toBe(2);
  });

  test('fixtures: Col data follows @Sort and @Filter when state changes', async () => {
    const program = [
      '$key = "name"',
      'root = Stack([Button("By qty", @Set($key, "qty")), Table([Col("Name", sorted.name), Col("Qty", sorted.qty)])])',
      `items = ${ITEMS}`,
      'sorted = @Sort(@Filter(items, "qty", ">", 1), $key)',
    ].join('\n');
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    let view = bridge.view('f', program, true);
    expect(view.errors).toEqual([]);
    expect(cells(view)).toEqual([
      ['Cake', 'Tea'],
      ['5', '2'],
    ]);
    view = await pressLabel(bridge, view, program, 'By qty');
    expect(cells(view)).toEqual([
      ['Tea', 'Cake'],
      ['2', '5'],
    ]);
  });
});

async function recordingDiagram(name: string): Promise<string> {
  const { chunks } = await readRecording(resolve(import.meta.dir, `../../../fixtures/streams/${name}.jsonl`));
  const bridge = createOpenUIBridge({ library: defaultLibrary });
  const view = bridge.view(name, chunks.map(({ text }) => text).join(''), true);
  expect(view.errors).toEqual([]);
  expect(view.svg).toHaveLength(1);
  return view.svg[0]!.ascii.join('\n');
}

function shapeDiagram(typeName: string, props: Record<string, unknown>): string {
  const { layers, groups, shapes } = drawingOf([{ type: 'element', typeName, props, partial: false }]);
  return diagramOf([0, 0, 72, 22], layers, groups, shapes).join('\n');
}

describe('Svg', () => {
  test('changing the lap time preserves the orbit on both clocks with a centered viewBox', async () => {
    const src = `root = Col([wheel, faster])
$speed = 4900
wheel = Motion(face, [{layer:0, effect:"orbit", durationMs:$speed}], true)
face = Svg([Circle(0,-70,9,"chart1")], "-90 -90 180 180", "Orbit", 180)
faster = Button("Pit", @Set($speed, 3700))
`;
    for (const terminal of [true, false]) {
      let now = 100;
      const b = createOpenUIBridge({ library: defaultLibrary, verify: true, now: () => now });
      const view = () => b.view('m', src, true);
      const id = view().nodes.find((n) => n.label === 'Pit')!.id;
      if (terminal) for (let i = 0; i < 50; i++) await b.act('m', '', 'edit', 'frame');
      const before = view().svg[0]!;
      now += 5000;
      await b.act('m', id, 'press', '');
      const after = view().svg[0]!;
      expect(after.origin).toBe('0px 0px');
      const track = after.tracks[0]!;
      expect(track.durationMs).toBe(3700);
      expect(((after.elapsedMs + track.offsetMs) % 3700) / 3700).toBeCloseTo(100 / 4900, 6);
      if (terminal) expect(after.ascii).toEqual(before.ascii);
    }
  });

  test('terminal frames move the orbit without reparsing, and pause preserves the exact frame', async () => {
    const b = createOpenUIBridge({ library: defaultLibrary, verify: true });
    const src = `root = Col([wheel, toggle])
$run = true
wheel = Motion(face, [{layer:1, effect:"orbit", durationMs:3000}], $run)
face = Svg([Circle(90,90,70,"none","muted",2), Circle(90,20,9,"chart1")], "0 0 180 180", "Orbit", 180)
toggle = Button($run ? "Pause" : "Resume", @Set($run, $run == false))
`;
    const view = () => b.view('m', src, true);
    const initial = view();
    const step = () => b.act('m', '', 'edit', 'frame');
    await step();
    const moved = view();
    expect(moved.nodes).toBe(initial.nodes);
    expect(moved.svg[0]!.ascii).not.toEqual(initial.svg[0]!.ascii);
    const toggle = initial.nodes.find((n) => n.label === 'Pause')!.id;
    await b.act('m', toggle, 'press', '');
    await step();
    expect(view().svg[0]!.ascii).toEqual(moved.svg[0]!.ascii);
    await b.act('m', toggle, 'press', '');
    await step();
    expect(view().svg[0]!.elapsedMs).toBe(200);

    // The frame fast path reuses these nodes. Corruption must still trip
    // verify, just as it would when the bridge renders a new program.
    view().nodes[0]!.parent = 'missing';
    await expect(step()).rejects.toThrow('root node');
  });

  test('removing a festival set leaves the other sets pressed, not the last one picked', async () => {
    const { chunks } = await readRecording(resolve(import.meta.dir, '../../../fixtures/streams/festival.jsonl'));
    const src = chunks.map((c) => c.text).join('');
    const b = createOpenUIBridge({ library: defaultLibrary });
    const view = () => b.view('festival', src, true);
    const id = view().svg[0]!.node;
    await b.act('festival', id, 'edit', 'Ember');
    await b.act('festival', id, 'edit', 'Aster');
    expect(view().svg[0]!.active).toEqual(['Ember', 'Mica']);
    expect(view().table[0]!.columns[0]!.cells).toEqual(['Ember', 'Mica']);
  });

  test('selecting a shape runs its action with the new label and ignores decorative layers', async () => {
    const b = createOpenUIBridge({ library: defaultLibrary, verify: true });
    const src = `root = Col([panel, Text($note)])
$part = "Cabin"
$note = "Pick a system"
panel = InteractiveSvg($part, station, ["", "Radio"], @Set($note, "Inspecting " + $part))
station = Svg([Rect(25,30,100,60,"chart1"), G([Circle(215,60,30,"chart2"), Circle(215,60,12,"ink")])], "0 0 300 120", "Station")
`;
    const view = () => b.view('m', src, true);
    const id = view().svg[0]!.node;
    expect((await b.act('m', id, 'edit', '')).ok).toBe(false);
    expect((await b.act('m', id, 'edit', 'Radio')).ok).toBe(true);
    expect(view().nodes.at(-1)?.label).toBe('Inspecting Radio');
    expect(view().events).toEqual([]);
  });

  test('adjacent loose shapes remain separate and selection alone never asks the model', async () => {
    const b = createOpenUIBridge({ library: defaultLibrary });
    const src =
      'root = Col([InteractiveSvg($x, Svg([Circle(1,1,1), Circle(5,5,1)], "0 0 6 6"), ["A","B"])])\n$x = "A"\n';
    const view = () => b.view('m', src, true);
    const row = view().svg[0]!;
    expect(row.parts).toEqual(['A', 'B']);
    await b.act('m', row.node, 'edit', 'B');
    expect(view().svg[0]!.selected).toBe('B');
    expect(view().events).toEqual([]);
  });

  test('a stream split inside a Path coordinate never sends a dangling command to the host', () => {
    const bridge = createOpenUIBridge({ library: defaultLibrary });
    const part = 'root = Col([Svg([Path("M149 0H213L17';
    const partial = bridge.view('m', part, false);
    expect(partial.svg[0]?.shapes[0]?.d).toBe('M149 0H213');
    const ready = bridge.view('m', part + '1 68")], "0 0 300 100")])', true);
    expect(ready.svg[0]?.shapes[0]?.d).toBe('M149 0H213L171 68');
  });

  test('a Map accepts only its own markers after streaming and redraws the selection', async () => {
    const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
    const text = `root = Col([trip, Text($stop)])
$stop = "Pier"
trip = Map($stop, [{label:"Pier", lon:-73.99, lat:40.73}, {label:"Park", lon:-73.97, lat:40.74}], [[-73.99,40.73],[-73.97,40.74]], "road")
`;
    const view = (done = true) => bridge.view('m', text, done);
    const id = view(false).svg[0]!.node;
    expect((await bridge.act('m', id, 'edit', 'Park')).ok).toBe(false);
    expect(view().svg[0]!.selected).toBe('Pier');
    expect((await bridge.act('m', id, 'edit', 'Port')).ok).toBe(false);
    expect((await bridge.act('m', id, 'edit', 'Park')).ok).toBe(true);
    const selected = view().svg[0]!;
    expect(selected.selected).toBe('Park');
    const points = selected.targets.map(({ u, v }) => `${Math.round(u * 540)},${Math.round(v * 300)}`);
    expect(selected.shapes[0]?.points).toBe(points.join(' '));
    expect(selected.ascii.join('')).toContain('●Park');
    expect(selected.detail.join('')).toContain('●Park');
  });

  test('Map drops invalid stops and never joins across an invalid route point', () => {
    const row = stream(`root = Col([trip])
$stop = "Pier"
trip = Map($stop, [{label:"Pier",lat:2,lon:179.9},{label:"Pier",lat:5,lon:0},{label:"Null",lat:91,lon:3},{label:"Bay",lat:2,lon:-179.9}], [[179.9,2],[5,100],[-179.9,2]], "rail")
`).at(-1)!.svg[0]!;
    expect(JSON.parse(row.geography)).toEqual({
      markers: [
        { label: 'Pier', lat: 2, lon: 179.9 },
        { label: 'Bay', lat: 2, lon: -179.9 },
      ],
      route: [],
      mode: 'rail',
    });
    expect(row.targets[1]!.x).toBeCloseTo(0.2);
    expect(row.shapes).toEqual([]);
  });

  test('a single stop stays centered without a route', () => {
    const row = stream('root = Col([Map($s, [{label:"Pier",lat:40,lon:-73}])])\\n$s = "Pier"').at(-1)!.svg[0]!;
    expect(row.targets[0]!.u).toBeCloseTo(0.5);
    expect(row.targets[0]!.v).toBeCloseTo(0.5);
  });

  test('the Showcase recordings expose native terminal frames, labels, continents and pins', async () => {
    const hosts = await recordingDiagram('showcase');
    expect(hosts).toMatch(/╭─+╮/);
    expect(hosts).toContain('OpenUI Lang');
    expect(hosts).toContain('6 native hosts');
    const map = await recordingDiagram('showcase-map');
    expect(map).toMatch(/░{4,}/);
    expect(map).toContain('●London');
    expect(map).toContain('San Francisco');
  });

  test('terminal wires at half opacity are dotted', () => {
    const view = stream('root = Svg([Line(3, 5, 65, 5, "ink", 2, 0.5)], "0 0 72 22")').at(-1)!;
    expect(view.svg[0]!.ascii).toHaveLength(1);
    expect(view.svg[0]!.ascii[0]).toMatch(/^ {3}┄+$/);
  });

  test('terminal rasterization keeps the drawable prefix of long paths and polygons', () => {
    const path = shapeDiagram('Path', { d: `M2 5H30${'H30'.repeat(12_000)}V15` });
    expect(path).toContain('────');
    expect(path).not.toContain('│');
    const polygon = shapeDiagram('Polygon', { points: `2,5 30,5 30,15 ${'2,15 '.repeat(12_000)}60,12` });
    const prefix = shapeDiagram('Polygon', { points: '2,5 30,5 30,15 2,15' });
    expect(prefix).toContain('░░░░');
    expect(polygon).toBe(prefix);
  });

  test('terminal rows follow a large finite viewBox and omit invalid geometry', () => {
    const { layers, groups, shapes } = drawingOf([
      { type: 'element', typeName: 'Line', props: { x1: 0, y1: 0, x2: 9e307, y2: 9e306 }, partial: false },
      { type: 'element', typeName: 'Line', props: {}, partial: false },
    ]);
    const box: [number, number, number, number] = [0, 0, 1e308, 1e307];
    const expected = diagramOf(box, layers, groups, [shapes[0]!]);
    expect(expected).toHaveLength(4);
    shapes[1]!.x = Infinity;
    shapes[1]!.y = NaN;
    expect(diagramOf(box, layers, groups, shapes)).toEqual(expected);
    expect(diagramOf([0, 0, NaN, Infinity], layers, groups, shapes)).toEqual([]);
    expect(diagramOf(box, [], [], [])).toEqual([]);
  });

  test('groups flatten into one shape list with their transforms and opacity', () => {
    const program = [
      'root = Svg([Circle(10, 10, 5), Ellipse(30, 10, 6, 4, "info"), Rect(0, 20, 10, 8, null, "ink", 1, 1, 2), Line(0, 0, 40, 40), Path("M0 0 L10 10"), Polyline("0,0 5,5 10,0"), Polygon("0,0 5,5 10,0", "chart2"), SvgText("Hi", 20, 30, 11, "muted", "middle", "semibold"), G([G([Circle(1, 2, 3)], "rotate(30 5 5)", 0.5), Rect(1, 1, 2, 2)], "translate(10 0)", 0.8)], "0 0 40 40", "Shapes")',
    ].join('\n');
    const view = stream(program).at(-1)!;
    expect(view.errors).toEqual([]);
    const svg = view.svg[0]!;
    expect(svg.viewBox).toBe('0 0 40 40');
    expect(svg.shapes.map((s) => s.kind)).toEqual([
      'circle',
      'ellipse',
      'rect',
      'line',
      'path',
      'polyline',
      'polygon',
      'text',
      'circle',
      'rect',
    ]);
    const [circle, ellipse, rect, line, path, , polygon, label, inner, grouped] = svg.shapes;
    expect([circle!.fill, ellipse!.fill, polygon!.fill]).toEqual([
      '-exact-label',
      '-exact-system-blue',
      '-exact-system-orange',
    ]);
    // A stroke alone leaves a closed shape unfilled; an open shape strokes with ink.
    expect([rect!.fill, rect!.stroke, rect!.rx]).toEqual(['none', '-exact-label', 2]);
    expect([line!.stroke, line!.strokeWidth, path!.fill]).toEqual(['-exact-label', 2, 'none']);
    expect([label!.anchor, label!.weight, label!.size]).toEqual(['middle', 'semibold', 11]);
    // The outer G is a layer and the G inside it a group, each with its own transform and opacity.
    expect(svg.layers.map((l) => [l.id, l.transform, l.opacity, l.count])).toEqual([
      ['r0', '', 1, 1],
      ['g8', 'translate(10 0)', 0.8, 2],
    ]);
    expect(svg.groups.map((g) => [g.id, g.transform, g.opacity, g.start, g.count])).toEqual([
      ['r0', '', 1, 0, 8],
      ['g8.0', 'rotate(30 5 5)', 0.5, 8, 1],
      ['r8.1', '', 1, 9, 1],
    ]);
    expect([inner!.id, inner!.transform, inner!.opacity]).toEqual(['8.0.0', '', 1]);
    expect([grouped!.id, grouped!.transform, grouped!.opacity]).toEqual(['8.1', '', 1]);
    // The Svg is one node: its shapes are rows of its table, not nodes.
    expect(view.nodes.length).toBe(1);
  });

  test('a malformed transform function, path or points list draws nothing instead of failing', () => {
    expect(transformList('rotate(30 50) translate(10 0) scale(2)')).toBe('translate(10 0) scale(2)');
    const view = stream('root = Svg([Path("<script>"), Polygon("1,2,3"), Circle(1, 1, -4)], "0 0 x 10")').at(-1)!;
    const [path, polygon, circle] = view.svg[0]!.shapes;
    expect([path!.d, polygon!.points, circle!.r]).toEqual(['', '', 0]);
    expect(notFinite(view.svg)).toEqual([]);
  });

  // Bug: overflowing path coordinates or shapes at ±1e308 produced Infinity width/height in fallback bounds.
  test('overflowing path numbers and ±1e308 shapes never emit Infinity bounds', () => {
    const children = [
      { type: 'element', typeName: 'Line', props: { x1: -1e308, y1: -1e308, x2: 1e308, y2: 1e308 }, partial: false },
      { type: 'element', typeName: 'Circle', props: { cx: 1e308, cy: 1e308, r: 1e308 }, partial: false },
      { type: 'element', typeName: 'Path', props: { d: 'M 0 0 L 1e500 10' }, partial: false },
    ];
    const extreme = drawingAdapters.Svg.adapt({
      el: { type: 'element', typeName: 'Svg', props: {}, partial: false },
      props: { children, viewBox: '' },
      form: '',
      field: () => undefined,
    } as never);
    expect(notFinite(extreme)).toEqual([]);
    const row = extreme.family!.row as { viewBox: string; width: number; height: number };
    expect(row.viewBox).toBe('0 0 24 24');
    expect([row.width, row.height]).toEqual([24, 24]);
  });

  test('Svg-1, Svg-2 and SvgText-1 draw every shape at every prefix of their stream', () => {
    for (const name of ['Svg-1', 'Svg-2', 'SvgText-1']) {
      const views = stream(example(name));
      for (const view of views) expect(notFinite(view.svg)).toEqual([]);
      const last = views.at(-1)!;
      expect(last.errors).toEqual([]);
      expect(last.svg[0]!.shapes.length).toBeGreaterThan(3);
    }
  });

  // Bug: lang-core dropped the Svg, and every shape, until its viewBox (after the shapes) arrived.
  test('shapes draw while the viewBox has not arrived, and a finished Svg still needs one', () => {
    const program = 'root = Svg([Circle(10, 10, 5), Rect(0, 20, 10, 8), Line(0, 0, 40, 40)], "0 0 40 40", "Shapes")';
    const bridge = createOpenUIBridge({ library: defaultLibrary });
    const cut = program.indexOf('Line(');
    const early = bridge.view('v', program.slice(0, cut), false);
    expect(early.svg[0]!.shapes.map((s) => s.kind)).toEqual(['circle', 'rect']);
    // Boxed by the shapes so far: the circle spans 5–15, the rect 0–10 by 20–28.
    expect(early.svg[0]!.viewBox).toBe('0 5 15 23');
    const done = bridge.view('v', program, true);
    expect([done.svg[0]!.viewBox, done.svg[0]!.shapes.length, done.errors]).toEqual(['0 0 40 40', 3, []]);
    const missing = createOpenUIBridge({ library: defaultLibrary }).view('w', 'root = Svg([Circle(10, 10, 5)])', true);
    expect(missing.svg).toEqual([]);
    expect(missing.errors.map((e) => e.code)).toContain('missing-required');
  });

  // Bug: a G's opacity went onto each shape, so two overlapping shapes in G(…, 0.5) showed 0.75 where they overlap.
  test("a group's opacity belongs to its layer, not to each shape, and an Svg forwards its height", () => {
    const view = stream(
      'root = Svg([G([Rect(0, 0, 10, 10), Rect(5, 5, 10, 10)], null, 0.5)], "0 0 20 20", "Squares", null, 120)',
    ).at(-1)!;
    const svg = view.svg[0]!;
    expect(svg.layers.map((l) => l.opacity)).toEqual([0.5]);
    expect(svg.shapes.map((s) => s.opacity)).toEqual([1, 1]);
    expect(svg.cssHeight).toBe('120px');
  });

  test('a state change moves a grouped shape through its transform', async () => {
    // Svg-2's dial, turned by a Button (the Input's binding is the forms adapters' job).
    const program = [
      'root = Col([Button("Turn", @Set($angle, 90)), Svg([Circle(100, 100, 80), G([Line(100, 100, 100, 34, "danger", 4)], "rotate(" + $angle + " 100 100)")], "0 0 200 200", "A dial")])',
      '$angle = 45',
    ].join('\n');
    const bridge = createOpenUIBridge({ library: defaultLibrary });
    const view = bridge.view('s', program, true);
    const needle = () => bridge.view('s', program, true).svg[0]!.layers.find((l) => l.id === 'g1')!;
    expect(needle().transform).toBe('rotate(45 100 100)');
    const button = view.nodes.find((n) => n.label === 'Turn')!;
    expect((await bridge.act('s', button.id, 'press', '')).ok).toBe(true);
    expect(needle().transform).toBe('rotate(90 100 100)');
  });
});

test('every Chart, Svg and Table example is covered above', () => {
  const covered = /^(Chart-[1-7]|Svg-[12]|SvgText-1|Table-1)\.oui$/;
  const ours = readdirSync(EXAMPLES).filter((f) => /^(Chart|Svg|SvgText|Table)-\d+\.oui$/.test(f));
  // Chart-8 and Chart-9 are deliberate-error examples (tools/oui-lint.ts allow-list).
  expect(ours.filter((f) => !covered.test(f)).sort()).toEqual(['Chart-8.oui', 'Chart-9.oui']);
});

// Bug: tiny negative subnormal min underflowed min/step to -0, yielding ticks[0] === 0 > min.
test('niceTicks covers a tiny negative subnormal lower bound', () => {
  const ticks = niceTicks(-1e-320, 1);
  expect(ticks[0]!).toBeLessThanOrEqual(-1e-320);
  expect(ticks.at(-1)!).toBeGreaterThanOrEqual(1);
});
