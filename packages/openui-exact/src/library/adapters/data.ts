// The default library's data adapters: Table, Chart.
// Views: components/data/Default<Type>.contract.
import { isElementNode } from '@openuidev/lang-core';
import { finite } from '../../runtime/forms.ts';
import type { ChartKind, ChartPoint, ChartProps, ChartSeries, ChartTick, TableColumn } from '../../schema.ts';
import {
  DefaultBadgeColorValues,
  DefaultChartFormatValues,
  DefaultChartTypeValues,
  type DefaultProps,
} from '../generated/default.ts';
import { list, oneOf, text } from '../props.ts';
import type { Adapter, AdapterMap } from '../types.ts';
import { chartColor, paint, CHART_COLORS } from './paint.ts';

export type DataComponent = 'Table' | 'Chart';

// ---------------------------------------------------------------- Table

type Cell = { text: string; kind: string; tone: string; numeric: boolean };

/** The plain text inside a value: a string, a number, or the strings of a mixed inline list. */
const inline = (value: unknown): string =>
  Array.isArray(value) ? value.filter((v) => typeof v === 'string').join('') : text(value);

/** A cell: a value, or a component drawn as what it says (a Badge as a pill, a Text as text). */
export function cellOf(value: unknown): Cell {
  if (typeof value === 'number')
    return { text: Number.isFinite(value) ? String(value) : '', kind: '', tone: '', numeric: true };
  if (!isElementNode(value))
    return { text: text(value), kind: '', tone: '', numeric: value === null || value === undefined };
  const p = value.props as Record<string, unknown>;
  const label = inline(p.text ?? p.label ?? p.title ?? p.name ?? '');
  if (value.typeName === 'Badge')
    return {
      text: label,
      kind: 'badge',
      tone: paint(oneOf(p.color, DefaultBadgeColorValues, 'neutral'), '-exact-secondary-label'),
      numeric: false,
    };
  const color = paint(p.color, '');
  const muted = color === '-exact-secondary-label' || color === '-exact-tertiary-label';
  return { text: label, kind: muted ? 'muted' : '', tone: muted ? '' : color, numeric: false };
}

// Every snapshot converts every row: lang-core hands each snapshot new row
// objects, and comparing rows to reuse earlier cells measured slower than
// converting them (bench/data.ts; 5,000 rows: about 0.2 ms per snapshot).
const table: Adapter<DefaultProps['Table']> = {
  adapt: ({ props }) => {
    const rows = list(props.rows).map(list);
    const labels = list(props.columns).map(text);
    const columns: TableColumn[] = labels.map((label, i) => {
      const column = rows.map((row) => cellOf(row[i]));
      return {
        key: `col-${i}`,
        label,
        // A column of numbers (empty cells aside) aligns to the end.
        numeric: column.some((c) => c.text !== '') && column.every((c) => c.numeric),
        cells: column.map((c) => c.text),
        kinds: column.map((c) => c.kind),
        tones: column.map((c) => c.tone),
      };
    });
    return { family: { name: 'table', row: { columns, rows: rows.length } } };
  },
};

// ---------------------------------------------------------------- Chart

/** Space above the plot and the band below it for the x labels, in px. */
const TOP_PX = 8;
const AXIS_PX = 22;
const DEFAULT_HEIGHT = 200;
/** Category labels get about this many px each. */
const LABEL_PX = 56;
/**
 * A label character's width in rem: about 0.55em of the caption2 text the
 * labels use, which is 0.76 of the root (body) size at iOS's largest text size.
 */
const LABEL_REM = 0.42;
/** Line and area points draw as dots up to this many rows; past it only isolated points do. */
const MAX_DOTS = 24;

/** Maximum ticks niceTicks emits before falling back to [min, max]. */
const MAX_TICKS = 32;

/** Rounds a coordinate to 0.01, so the props stay short and equal across equal inputs. */
const r2 = (v: number) => Math.round(v * 100) / 100;

const trim = (n: number) => String(Math.round(n * 10) / 10);

/** "1.2k", "3.4M", "12", "0.5": short tick and legend numbers. */
export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${trim(v / 1e9)}B`;
  if (a >= 1e6) return `${trim(v / 1e6)}M`;
  if (a >= 1e4) return `${trim(v / 1e3)}k`;
  return String(Math.round(v * 100) / 100);
}

/** A value as the readout and the data table say it: six significant digits, or short past 10,000. */
export function formatValue(v: number): string {
  return Math.abs(v) >= 1e4 ? compact(v) : String(Number(v.toPrecision(6)));
}

/** The decimals a tick step needs, so 0.001 and 0.002 stay apart. */
const decimals = (step: number): number => String(Number(step.toPrecision(6))).split('.')[1]?.length ?? 0;

/** A tick label with as many decimals as its step. */
export const tickLabel = (v: number, step: number): string =>
  Math.abs(v) >= 1e4 ? compact(v) : v.toFixed(Math.min(decimals(step), 10));

const fallbackTick = (min: number, max: number): number[] => {
  const v = Number.isFinite(min) ? min : Number.isFinite(max) ? max : 0;
  return v === 0 ? [0, 1] : v > 0 ? [0, v] : [v, 0];
};

function niceStep(raw: number): number {
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10) * mag;
  return step > 0 && Number.isFinite(step) ? step : 0;
}

function firstTickIndex(min: number, step: number): number {
  const ratio = min / step;
  return Math.floor(ratio) - (min < 0 && ratio === 0 ? 1 : 0);
}

/** Round tick values covering [min, max], about `count` of them. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min) || !Number.isFinite(min) || !Number.isFinite(max)) return fallbackTick(min, max);
  const raw = (max - min) / (Number.isFinite(count) && count > 0 ? count : 4);
  const step = raw > 0 && Number.isFinite(raw) ? niceStep(raw) : 0;
  if (!(step > 0)) return [min, max];
  const first = firstTickIndex(min, step);
  const start = first * step;
  if (!Number.isFinite(start) || !(start + step > start)) return [min, max];
  const ticks: number[] = [];
  for (let k = 0; k < MAX_TICKS; k++) {
    const v = Number(((first + k) * step).toPrecision(12));
    if (!Number.isFinite(v) || (ticks.length > 0 && !(v > ticks.at(-1)!))) return [min, max];
    ticks.push(v);
    if (v >= max) break;
  }
  return ticks.length >= 2 && ticks[0]! <= min && ticks.at(-1)! >= max ? ticks : [min, max];
}

type Row = Record<string, unknown>;

const rowsOf = (data: unknown): Row[] =>
  list(data).filter((r): r is Row => !!r && typeof r === 'object' && !Array.isArray(r) && !isElementNode(r));

/** Values past ±1e15 clamp, so sums and tick steps stay finite. */
const LIMIT = 1e15;

/** A row's number under `key`, or null when it has none yet: a missing sample draws no mark. */
const sample = (row: Row | undefined, key: string): number | null => {
  const v = row?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, -LIMIT), LIMIT) : null;
};

/** The keys that hold a number in some row, in first-seen order: the order rows stream in. */
function numberKeys(rows: Row[], except?: string): string[] {
  const keys: string[] = [];
  for (const row of rows)
    for (const k in row) if (k !== except && Number.isFinite(row[k]) && !keys.includes(k)) keys.push(k);
  return keys;
}

/**
 * The category key: `x` once some row has it (a name still streaming in
 * matches none), else the first key holding text, else none, and rows are
 * numbered.
 */
function categoryKey(rows: Row[], x: unknown): string {
  if (typeof x === 'string' && x && rows.some((row) => row[x] !== undefined && row[x] !== null)) return x;
  for (const row of rows) for (const k in row) if (typeof row[k] === 'string') return k;
  return '';
}

/**
 * The series to plot, each with its index among the rows' number keys, which
 * keys and colours it: a series keeps both when `series` reorders or arrives
 * after the rows. A named series no row holds yet (a name still streaming in)
 * is left out; with none left, every number key plots.
 */
function seriesKeys(rows: Row[], xKey: string, series: unknown): { name: string; index: number }[] {
  const all = numberKeys(rows, xKey);
  const named = list(series).filter((s): s is string => typeof s === 'string' && all.includes(s));
  return [...new Set(named.length ? named : all)].map((name) => ({ name, index: all.indexOf(name) }));
}

const empty = (kind: ChartKind, height: number, summary: string): Omit<ChartProps, 'node'> => ({
  kind,
  labels: [],
  series: [],
  height,
  empty: true,
  xTicks: [],
  yTicks: [],
  baseline: 100,
  summary,
  points: [],
  headers: [],
  minWidth: 0,
  labelWidth: 0,
});

const seriesBase = (name: string, index: number, key = `s-${index}`): ChartSeries => ({
  key,
  name,
  values: [],
  color: chartColor(index),
  d: '',
  area: '',
  bars: [],
  dots: [],
  share: '',
  point: -1,
});

const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${r2(x)} ${r2(y)}`).join(' ');

/** Thin category labels to about one per LABEL_PX of the plot, keeping the first. */
function categoryTicks(labels: string[], at: (i: number) => number, room: number): ChartTick[] {
  const every = Math.ceil(labels.length / Math.max(room, 1));
  return labels.flatMap((label, i) => (i % every ? [] : [{ key: `x-${i}`, label, at: r2(at(i)) }]));
}

type Plot = Pick<
  ChartProps,
  'labels' | 'series' | 'xTicks' | 'yTicks' | 'baseline' | 'points' | 'headers' | 'minWidth' | 'labelWidth'
>;

type SeriesKey = { name: string; index: number };

type CartesianContext = {
  n: number;
  keys: SeriesKey[];
  values: (number | null)[][];
  band: number;
  xAt: (i: number) => number;
  y: (v: number) => number;
  points: ChartPoint[];
};

function stackBounds(v: number, i: number, above: number[], below: number[]): [number, number] {
  const from = v >= 0 ? above[i]! : below[i]!;
  const to = from + v;
  if (v >= 0) above[i] = to;
  else below[i] = to;
  return [from, to];
}

function barMarks(ctx: CartesianContext, stack: boolean): ChartSeries[] {
  const { n, keys, values, band, y, points } = ctx;
  const below = Array.from({ length: n }, () => 0);
  const above = Array.from({ length: n }, () => 0);
  return keys.map(({ name, index }, s) => {
    const out = seriesBase(name, index);
    out.values = values[s]!.map((v) => v ?? 0);
    for (let i = 0; i < n; i++) {
      const v = values[s]![i];
      if (v === null || v === undefined) continue;
      const [from, to] = stack ? stackBounds(v, i, above, below) : [0, v];
      // Grouped bars share 80% of the band; stacked ones take 60%, one per band.
      const width = stack ? band * 0.6 : (band * 0.8) / keys.length;
      const x = stack ? (i + 0.2) * band : i * band + band * 0.1 + width * s;
      const [ya, yb] = [y(from), y(to)];
      // A thin gap between neighbouring bars, so touching fills stay apart.
      const gap = width * 0.15;
      out.bars.push({
        key: `${i}`,
        x: r2(x + gap / 2),
        y: r2(Math.min(ya, yb)),
        width: r2(width - gap),
        height: r2(Math.abs(yb - ya)),
        label: points[i]!.label,
      });
    }
    return out;
  });
}

function scatterMarks(ctx: CartesianContext, xKey: string, xs: (number | null)[]): ChartSeries[] {
  const { n, keys, values, xAt, y, points } = ctx;
  return keys.map(({ name, index }, s) => {
    const out = seriesBase(name, index);
    out.values = values[s]!.map((v) => v ?? 0);
    for (let i = 0; i < n; i++) {
      const v = values[s]![i];
      const x = xs[i];
      if (v === null || v === undefined || x === null || x === undefined) continue;
      const label = `${name}: ${xKey} ${formatValue(x)}, ${formatValue(v)}`;
      points.push({
        key: `${out.key}/${i}`,
        x: 0,
        width: 0,
        label,
        cells: [formatValue(x), ...keys.map((_, k) => (k === s ? formatValue(v) : ''))],
      });
      out.dots.push({ key: `${i}`, x: r2(xAt(i)), y: r2(y(v)), label, point: points.length - 1 });
    }
    return out;
  });
}

function lineAreaMarks(ctx: CartesianContext, filled: boolean, stack: boolean): ChartSeries[] {
  const { n, keys, values, xAt, y, points } = ctx;
  const below = Array.from({ length: n }, () => 0);
  const above = Array.from({ length: n }, () => 0);
  return keys.map(({ name, index }, s) => {
    const out = seriesBase(name, index);
    out.values = values[s]!.map((v) => v ?? 0);
    // Runs of consecutive samples: a missing one breaks the line.
    const runs: { top: [number, number][]; floor: [number, number][] }[] = [];
    let run: (typeof runs)[number] | null = null;
    for (let i = 0; i < n; i++) {
      const v = values[s]![i];
      if (v === null || v === undefined) {
        run = null;
        continue;
      }
      const [from, to] = stack ? stackBounds(v, i, above, below) : [0, v];
      if (!run) runs.push((run = { top: [], floor: [] }));
      run.top.push([xAt(i), y(to)]);
      run.floor.push([xAt(i), y(from)]);
      out.dots.push({ key: `${i}`, x: r2(xAt(i)), y: r2(y(to)), label: points[i]!.label, point: i });
    }
    const lines = runs.filter((r) => r.top.length > 1);
    out.d = lines.map((r) => path(r.top)).join(' ');
    if (filled) out.area = lines.map((r) => `${path([...r.top, ...r.floor.toReversed()])} Z`).join(' ');
    // Past MAX_DOTS rows only a point with no neighbour keeps its dot, since no line shows it.
    if (n > MAX_DOTS) {
      const alone = new Set(runs.filter((r) => r.top.length === 1).map((r) => r2(r.top[0]![0])));
      out.dots = out.dots.filter((d) => alone.has(d.x));
    }
    return out;
  });
}

function valueDomain(
  n: number,
  seriesCount: number,
  values: (number | null)[][],
  shown: (s: number, i: number) => boolean,
  scatter: boolean,
  stack: boolean,
): [number, number] | null {
  let lo = scatter ? Infinity : 0;
  let hi = scatter ? -Infinity : 0;
  for (let i = 0; i < n; i++) {
    let up = 0;
    let down = 0;
    for (let s = 0; s < seriesCount; s++) {
      if (!shown(s, i)) continue;
      const v = values[s]![i]!;
      if (scatter) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      } else if (stack && v >= 0) up += v;
      else if (stack) down += v;
      else {
        up = Math.max(up, v);
        down = Math.min(down, v);
      }
    }
    if (!scatter) {
      hi = Math.max(hi, up);
      lo = Math.min(lo, down);
    }
  }
  return lo > hi ? null : [lo, hi];
}

function scatterXAxis(xs: (number | null)[]): { xAt: (i: number) => number; xTicks: ChartTick[] } {
  const present = xs.filter((v): v is number => v !== null);
  const ticks = niceTicks(Math.min(...present), Math.max(...present));
  const [a, b] = [ticks[0]!, ticks.at(-1)!];
  const step = ticks.length > 1 ? ticks[1]! - a : 1;
  const pad = 3;
  const sx = (v: number) => pad + ((v - a) / (b - a)) * (100 - 2 * pad);
  return {
    xAt: (i) => sx(xs[i]!),
    xTicks: ticks.map((t, i) => ({ key: `x-${i}`, label: tickLabel(t, step), at: r2(sx(t)) })),
  };
}

function categoryPoints(
  n: number,
  band: number,
  labels: string[],
  keys: SeriesKey[],
  values: (number | null)[][],
  shown: (s: number, i: number) => boolean,
): ChartPoint[] {
  const points: ChartPoint[] = [];
  for (let i = 0; i < n; i++) {
    const said = keys.flatMap(({ name }, s) => (shown(s, i) ? [`${name} ${formatValue(values[s]![i]!)}`] : []));
    points.push({
      key: `p-${i}`,
      x: r2(i * band),
      width: r2(band),
      label: `${labels[i]}: ${said.length ? said.join(', ') : 'no value'}`,
      cells: [labels[i]!, ...keys.map((_, s) => (shown(s, i) ? formatValue(values[s]![i]!) : ''))],
    });
  }
  return points;
}

/** A bar, line, area or scatter chart: the plot spans 0–100 on x, and TOP..bottom on y, in percent. */
function cartesian(
  kind: ChartKind,
  rows: Row[],
  xKey: string,
  keys: SeriesKey[],
  stacked: boolean,
  height: number,
): Plot | null {
  const top = (TOP_PX / height) * 100;
  const bottom = ((height - AXIS_PX) / height) * 100;
  const n = rows.length;
  const labels = rows.map((row, i) => (xKey ? text(row[xKey]) : '') || `${i + 1}`);
  const values = keys.map(({ name }) => rows.map((row) => sample(row, name)));
  const scatter = kind === 'scatter';
  const stack = stacked && (kind === 'bar' || kind === 'area');
  const xs = scatter ? rows.map((row) => sample(row, xKey)) : [];
  // A scatter point needs both numbers; a row missing either draws nothing.
  const shown = (s: number, i: number) => values[s]![i] !== null && (!scatter || xs[i] !== null);

  // The value domain: stacked charts stack positives up and negatives down from 0.
  const domain = valueDomain(n, keys.length, values, shown, scatter, stack);
  if (!domain) return null;
  const yTickValues = niceTicks(domain[0], domain[1]);
  const y0 = yTickValues[0]!;
  const y1 = yTickValues.at(-1)!;
  const yStep = yTickValues.length > 1 ? yTickValues[1]! - y0 : 1;
  const y = (v: number) => bottom - ((v - y0) / (y1 - y0)) * (bottom - top);

  // Dense bars widen the plot, which then scrolls, so each bar keeps a few px.
  const minWidth = kind === 'bar' ? n * (stack ? 6 : keys.length * 4 + 4) : 0;
  const band = 100 / Math.max(n, 1);
  const { xAt, xTicks } = scatter
    ? scatterXAxis(xs)
    : {
        xAt: (i: number) => (i + 0.5) * band,
        xTicks: categoryTicks(labels, (i) => (i + 0.5) * band, Math.max(8, Math.floor(minWidth / LABEL_PX))),
      };
  const points = scatter ? [] : categoryPoints(n, band, labels, keys, values, shown);
  const ctx: CartesianContext = { n, keys, values, band, xAt, y, points };
  const series =
    kind === 'bar'
      ? barMarks(ctx, stack)
      : scatter
        ? scatterMarks(ctx, xKey, xs)
        : lineAreaMarks(ctx, kind === 'area', stack);

  const yTicks = yTickValues.map((t, i) => ({ key: `y-${i}`, label: tickLabel(t, yStep), at: r2(y(t)) }));
  return {
    labels,
    series,
    xTicks,
    yTicks,
    baseline: r2(y(Math.max(y0, Math.min(0, y1)))),
    points,
    headers: [xKey || '#', ...keys.map((k) => k.name)],
    minWidth,
    labelWidth: r2(xTicks.length * (Math.max(0, ...xTicks.map((t) => t.label.length)) * LABEL_REM + 0.4)),
  };
}

/** The point at radius r and angle t (radians, clockwise from 12 o'clock) around 50,50. */
const pt = (r: number, t: number) => `${r2(50 + r * Math.sin(t))} ${r2(50 - r * Math.cos(t))}`;

/** A slice from angle a to b of a ring centred at 50,50. */
function slice(a: number, b: number, outer: number, inner: number): string {
  // A whole ring is two half arcs, since one arc cannot end where it starts.
  if (b - a >= 2 * Math.PI - 1e-6) {
    const ring = `M${pt(outer, 0)} A${outer} ${outer} 0 1 1 ${pt(outer, Math.PI)} A${outer} ${outer} 0 1 1 ${pt(outer, 0)} Z`;
    return inner > 0
      ? `${ring} M${pt(inner, 0)} A${inner} ${inner} 0 1 0 ${pt(inner, Math.PI)} A${inner} ${inner} 0 1 0 ${pt(inner, 0)} Z`
      : ring;
  }
  const large = b - a > Math.PI ? 1 : 0;
  const outerArc = `M${pt(outer, a)} A${outer} ${outer} 0 ${large} 1 ${pt(outer, b)}`;
  return inner > 0
    ? `${outerArc} L${pt(inner, b)} A${inner} ${inner} 0 ${large} 0 ${pt(inner, a)} Z`
    : `${outerArc} L50 50 Z`;
}

function radial(kind: ChartKind, rows: Row[], xKey: string, valueKey: string, format: string) {
  let items = rows
    .map((row, i) => ({
      key: `s-${i}`,
      name: (xKey ? text(row[xKey]) : '') || `${i + 1}`,
      v: sample(row, valueKey) ?? 0,
    }))
    .filter((it) => it.v > 0);
  // Six hues at most: the five largest slices stay, in row order, and the rest fold into "Other".
  if (items.length > CHART_COLORS.length) {
    const largest = new Set(
      items
        .toSorted((a, b) => b.v - a.v)
        .slice(0, CHART_COLORS.length - 1)
        .map((it) => it.key),
    );
    const rest = items.filter((it) => !largest.has(it.key)).reduce((sum, it) => sum + it.v, 0);
    items = [...items.filter((it) => largest.has(it.key)), { key: 's-other', name: 'Other', v: rest }];
  }
  const total = items.reduce((sum, it) => sum + it.v, 0);
  let angle = 0;
  const points: ChartPoint[] = [];
  const series = items.map((it, i) => {
    const out = seriesBase(it.name, i, it.key);
    const sweep = (it.v / total) * 2 * Math.PI;
    out.values = [it.v];
    out.d = slice(angle, angle + sweep, 48, kind === 'donut' ? 30 : 0);
    const share = `${Number(((it.v / total) * 100).toPrecision(3))}%`;
    out.share = format === 'percent' ? share : formatValue(it.v);
    out.point = i;
    points.push({
      key: it.key,
      x: 0,
      width: 0,
      label: `${it.name}: ${formatValue(it.v)}, ${share}`,
      cells: [it.name, formatValue(it.v), share],
    });
    angle += sweep;
    return out;
  });
  return { labels: items.map((it) => it.name), series, points, headers: [xKey || 'Name', valueKey, 'Share'] };
}

export function chartProps(
  props: DefaultProps['Chart'] | Partial<Record<keyof DefaultProps['Chart'], unknown>>,
): Omit<ChartProps, 'node'> {
  const kind: ChartKind = oneOf(props.type, DefaultChartTypeValues, 'bar');
  const rows = rowsOf(props.data);
  const height = Math.min(Math.max(finite(props.height, DEFAULT_HEIGHT), 80), 600);
  const scatterX =
    typeof props.x === 'string' && rows.some((r) => Number.isFinite(r[props.x as string])) ? props.x : undefined;
  const xKey = kind === 'scatter' ? (scatterX ?? numberKeys(rows)[0] ?? '') : categoryKey(rows, props.x);
  const keys = seriesKeys(rows, xKey, props.series);
  const what = `${kind[0]!.toUpperCase()}${kind.slice(1)} chart`;
  const nothing = empty(kind, height, `${what}, no data yet`);
  if (!rows.length || !keys.length) return nothing;

  if (kind === 'pie' || kind === 'donut') {
    const valueKey = keys[0]!.name;
    const pie = radial(kind, rows, xKey, valueKey, oneOf(props.format, DefaultChartFormatValues, 'number'));
    if (!pie.series.length) return nothing;
    return {
      ...nothing,
      ...pie,
      empty: false,
      summary: `${what} of ${valueKey}: ${pie.series.map((s) => `${s.name} ${s.share}`).join(', ')}`,
    };
  }
  const plot = cartesian(kind, rows, xKey, keys, props.stacked === true, height);
  if (!plot) return nothing;
  const by = xKey ? ` by ${xKey}` : '';
  return {
    kind,
    height,
    empty: false,
    ...plot,
    summary: `${props.stacked === true ? `Stacked ${kind} chart` : what} of ${keys.map((k) => k.name).join(', ')}${by}, ${rows.length} ${rows.length === 1 ? 'point' : 'points'}`,
  };
}

const chart: Adapter<DefaultProps['Chart']> = {
  adapt: ({ props }) => ({ family: { name: 'chart', row: chartProps(props) } }),
};

export const dataAdapters: Pick<AdapterMap<DefaultProps>, DataComponent> = {
  Table: table,
  Chart: chart,
};
