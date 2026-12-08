// The data and drawing adapters (Table, Chart, Svg) through the bridge, as the
// views read them: chart geometry that is finite at every stream prefix,
// tables that follow @Sort and @Filter state, and drawings whose groups
// flatten into one shape list.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chartProps, niceTicks } from '../src/library/adapters/data.ts';
import { transformList } from '../src/library/adapters/drawing.ts';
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

describe('Svg', () => {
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
    expect([inner!.id, inner!.transform, inner!.opacity]).toEqual(['8.0.0', 'translate(10 0) rotate(30 5 5)', 0.4]);
    expect([grouped!.id, grouped!.transform]).toEqual(['8.1', 'translate(10 0)']);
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

  test('Svg-1, Svg-2 and SvgText-1 draw every shape at every prefix of their stream', () => {
    for (const name of ['Svg-1', 'Svg-2', 'SvgText-1']) {
      const views = stream(example(name));
      for (const view of views) expect(notFinite(view.svg)).toEqual([]);
      const last = views.at(-1)!;
      expect(last.errors).toEqual([]);
      expect(last.svg[0]!.shapes.length).toBeGreaterThan(3);
    }
  });

  test('a state change moves a grouped shape through its transform', async () => {
    // Svg-2's dial, turned by a Button (the Input's binding is the forms adapters' job).
    const program = [
      'root = Col([Button("Turn", @Set($angle, 90)), Svg([Circle(100, 100, 80), G([Line(100, 100, 100, 34, "danger", 4)], "rotate(" + $angle + " 100 100)")], "0 0 200 200", "A dial")])',
      '$angle = 45',
    ].join('\n');
    const bridge = createOpenUIBridge({ library: defaultLibrary });
    const view = bridge.view('s', program, true);
    const needle = () => bridge.view('s', program, true).svg[0]!.shapes.find((s) => s.id === '1.0')!;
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
