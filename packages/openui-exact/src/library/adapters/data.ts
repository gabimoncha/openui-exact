// The default library's data adapters: Table, Chart.
// Views: components/data/Default<Type>.contract.
import { isElementNode } from '@openuidev/lang-core';
import type { ChartProps, ChartSeries, ChartTick, TableColumn } from '../../schema.ts';
import type { DefaultProps } from '../generated/default.ts';
import { list, text } from '../props.ts';
import type { Adapter, AdapterMap } from '../types.ts';
import { chartColor, paint, CHART_COLORS } from './paint.ts';

export type DataComponent = 'Table' | 'Chart';

// ---------------------------------------------------------------- Table

const BADGE_TONES: Record<string, string> = {
  neutral: '-exact-secondary-label',
  info: '-exact-system-blue',
  success: '-exact-system-green',
  warning: '-exact-system-orange',
  danger: '-exact-system-red',
  purple: '-exact-system-purple',
  pink: '-exact-system-pink',
};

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
    return { text: label, kind: 'badge', tone: BADGE_TONES[text(p.color)] ?? BADGE_TONES.neutral!, numeric: false };
  const color = paint(p.color, '');
  const muted = color === '-exact-secondary-label' || color === '-exact-tertiary-label';
  return { text: label, kind: muted ? 'muted' : '', tone: muted ? '' : color, numeric: false };
}

const table: Adapter<DefaultProps['Table']> = {
  adapt: ({ props }) => {
    const rows = list(props.rows).map(list);
    const labels = list(props.columns).map(text);
    const width = Math.max(labels.length, 0);
    const columns: TableColumn[] = Array.from({ length: width }, (_, i) => {
      const cells = rows.map((row) => cellOf(row[i]));
      return {
        key: `col-${i}`,
        label: labels[i] ?? '',
        // A column of numbers (empty cells aside) aligns to the end.
        numeric: cells.some((c) => c.text !== '') && cells.every((c) => c.numeric),
        cells: cells.map((c) => c.text),
        kinds: cells.map((c) => c.kind),
        tones: cells.map((c) => c.tone),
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
const MAX_X_LABELS = 8;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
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

/** Round tick values covering [min, max], about `count` of them. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!(max > min)) {
    const v = finite(min) ? min : 0;
    return v === 0 ? [0, 1] : v > 0 ? [0, v] : [v, 0];
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) ?? 10) * mag;
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; v < max + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  if (ticks.at(-1)! < max) ticks.push(ticks.at(-1)! + step);
  return ticks;
}

type Rows = Record<string, unknown>[];

const rowsOf = (data: unknown): Rows =>
  list(data).filter(
    (r): r is Record<string, unknown> => !!r && typeof r === 'object' && !Array.isArray(r) && !isElementNode(r),
  );

/** The keys that hold a number in some row, in first-seen order. */
function numberKeys(rows: Rows, except?: string): string[] {
  const keys: string[] = [];
  for (const row of rows) for (const k in row) if (k !== except && finite(row[k]) && !keys.includes(k)) keys.push(k);
  return keys;
}

function categoryKey(rows: Rows, x: unknown): string {
  if (typeof x === 'string' && x) return x;
  for (const row of rows) for (const k in row) if (typeof row[k] === 'string') return k;
  return Object.keys(rows[0] ?? {})[0] ?? '';
}

/** Values past ±1e15 clamp, so sums and tick steps stay finite. */
const LIMIT = 1e15;

const value = (row: Record<string, unknown> | undefined, key: string): number => {
  const v = row?.[key];
  return finite(v) ? Math.min(Math.max(v, -LIMIT), LIMIT) : 0;
};

const empty = (kind: string, height: number, summary: string): Omit<ChartProps, 'node'> => ({
  kind,
  labels: [],
  series: [],
  height,
  empty: true,
  xTicks: [],
  yTicks: [],
  baseline: 100,
  summary,
});

const seriesBase = (name: string, index: number): ChartSeries => ({
  key: `s-${index}`,
  name,
  values: [],
  color: chartColor(index),
  d: '',
  area: '',
  bars: [],
  dots: [],
  share: '',
});

const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${r2(x)} ${r2(y)}`).join(' ');

/** Thin category labels to at most MAX_X_LABELS, keeping the first and spreading the rest. */
function categoryTicks(labels: string[], at: (i: number) => number): ChartTick[] {
  const every = Math.ceil(labels.length / MAX_X_LABELS);
  return labels.flatMap((label, i) => (i % every ? [] : [{ key: `x-${i}`, label, at: r2(at(i)) }]));
}

/** A bar, line, area or scatter chart: the plot spans 0–100 on x, and TOP..bottom on y, in percent. */
function cartesian(kind: string, rows: Rows, xKey: string, keys: string[], stacked: boolean, height: number) {
  const top = (TOP_PX / height) * 100;
  const bottom = ((height - AXIS_PX) / height) * 100;
  const labels = rows.map((row) => text(row[xKey]));
  const values = keys.map((k) => rows.map((row) => value(row, k)));
  const scatter = kind === 'scatter';
  const stack = stacked && (kind === 'bar' || kind === 'area');

  // The value domain: stacked charts stack positives up and negatives down from 0.
  let lo = 0;
  let hi = 0;
  rows.forEach((_, i) => {
    let up = 0;
    let down = 0;
    for (const series of values) {
      const v = series[i]!;
      if (stack && v >= 0) up += v;
      else if (stack) down += v;
      else {
        up = Math.max(up, v);
        down = Math.min(down, v);
      }
    }
    hi = Math.max(hi, up);
    lo = Math.min(lo, down);
  });
  if (scatter) {
    const all = values.flat();
    lo = Math.min(...all);
    hi = Math.max(...all);
  }
  const yTickValues = niceTicks(lo, hi);
  const y0 = yTickValues[0]!;
  const y1 = yTickValues.at(-1)!;
  const y = (v: number) => bottom - ((v - y0) / (y1 - y0)) * (bottom - top);

  // Categories sit at band centres; a scatter's x is its own number axis.
  const n = rows.length;
  const band = 100 / Math.max(n, 1);
  let xAt = (i: number) => (i + 0.5) * band;
  let xTicks = categoryTicks(labels, xAt);
  if (scatter) {
    const xs = rows.map((row) => value(row, xKey));
    const ticks = niceTicks(Math.min(...xs), Math.max(...xs));
    const [a, b] = [ticks[0]!, ticks.at(-1)!];
    const pad = 3;
    const sx = (v: number) => pad + ((v - a) / (b - a)) * (100 - 2 * pad);
    xAt = (i) => sx(xs[i]!);
    xTicks = ticks.map((t, i) => ({ key: `x-${i}`, label: compact(t), at: r2(sx(t)) }));
  }

  const below = rows.map(() => 0);
  const above = rows.map(() => 0);
  const series = keys.map((name, s) => {
    const out = seriesBase(name, s);
    out.values = values[s]!;
    const pts: [number, number][] = [];
    const floor: [number, number][] = [];
    values[s]!.forEach((v, i) => {
      const label = `${labels[i] || i + 1}, ${name}: ${compact(v)}`;
      let from = 0;
      let to = v;
      if (stack) {
        from = v >= 0 ? above[i]! : below[i]!;
        to = from + v;
        if (v >= 0) above[i] = to;
        else below[i] = to;
      }
      if (kind === 'bar') {
        // Grouped bars share 80% of the band; stacked ones take 60%, one per band.
        const width = stack ? band * 0.6 : (band * 0.8) / keys.length;
        const x = stack ? (i + 0.2) * band : i * band + band * 0.1 + width * s;
        const [ya, yb] = [y(from), y(to)];
        // A thin gap between neighbouring bars, so touching fills stay apart.
        const gap = Math.min(width * 0.15, 1.2);
        out.bars.push({
          key: `${i}`,
          x: r2(x + gap / 2),
          y: r2(Math.min(ya, yb)),
          width: r2(Math.max(width - gap, 0.2)),
          height: r2(Math.abs(yb - ya)),
          label,
        });
      } else {
        pts.push([xAt(i), y(to)]);
        floor.push([xAt(i), y(from)]);
        if (scatter || n <= 24) out.dots.push({ key: `${i}`, x: r2(xAt(i)), y: r2(y(to)), label });
      }
    });
    if (kind === 'line' || kind === 'area') out.d = pts.length > 1 ? path(pts) : '';
    if (kind === 'area' && pts.length > 1) out.area = `${path([...pts, ...floor.toReversed()])} Z`;
    return out;
  });

  const yTicks = yTickValues.map((t, i) => ({ key: `y-${i}`, label: compact(t), at: r2(y(t)) }));
  return { labels, series, xTicks, yTicks, baseline: r2(y(Math.max(y0, Math.min(0, y1)))) };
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

function radial(kind: string, rows: Rows, xKey: string, keys: string[], format: string) {
  const valueKey = keys[0] ?? '';
  let items = rows
    .map((row, i) => ({ name: text(row[xKey]) || `${i + 1}`, v: value(row, valueKey) }))
    .filter((it) => it.v > 0);
  // Six hues at most: the smallest slices past the fifth fold into "Other".
  if (items.length > CHART_COLORS.length) {
    const kept = items.slice(0, CHART_COLORS.length - 1);
    const rest = items.slice(CHART_COLORS.length - 1).reduce((sum, it) => sum + it.v, 0);
    items = [...kept, { name: 'Other', v: rest }];
  }
  const total = items.reduce((sum, it) => sum + it.v, 0);
  let angle = 0;
  const series = items.map((it, i) => {
    const out = seriesBase(it.name, i);
    const sweep = (it.v / total) * 2 * Math.PI;
    out.values = [it.v];
    out.d = slice(angle, angle + sweep, 48, kind === 'donut' ? 30 : 0);
    out.share = format === 'percent' ? `${Math.round((it.v / total) * 1000) / 10}%` : compact(it.v);
    angle += sweep;
    return out;
  });
  return { labels: items.map((it) => it.name), series };
}

export function chartProps(
  props: DefaultProps['Chart'] | Partial<Record<keyof DefaultProps['Chart'], unknown>>,
): Omit<ChartProps, 'node'> {
  const kinds = ['bar', 'line', 'area', 'pie', 'donut', 'scatter'];
  const kind = kinds.includes(props.type as string) ? (props.type as string) : 'bar';
  const rows = rowsOf(props.data);
  const height = finite(props.height) ? Math.min(Math.max(props.height, 80), 600) : DEFAULT_HEIGHT;
  const xKey =
    kind === 'scatter' && typeof props.x !== 'string' ? (numberKeys(rows)[0] ?? '') : categoryKey(rows, props.x);
  const named = list(props.series).filter((s): s is string => typeof s === 'string' && s !== xKey);
  const keys = named.length ? named : numberKeys(rows, xKey);
  const what = `${kind[0]!.toUpperCase()}${kind.slice(1)} chart`;
  if (!rows.length || !keys.length || (kind === 'scatter' && !rows.some((r) => finite(r[xKey]))))
    return empty(kind, height, `${what}, no data yet`);

  if (kind === 'pie' || kind === 'donut') {
    const { labels, series } = radial(kind, rows, xKey, keys, props.format === 'percent' ? 'percent' : 'number');
    if (!series.length) return empty(kind, height, `${what}, no data yet`);
    return {
      kind,
      labels,
      series,
      height,
      empty: false,
      xTicks: [],
      yTicks: [],
      baseline: 100,
      summary: `${what} of ${keys[0]}: ${series.map((s) => `${s.name} ${s.share}`).join(', ')}`,
    };
  }
  const plot = cartesian(kind, rows, xKey, keys, props.stacked === true, height);
  return {
    kind,
    height,
    empty: false,
    ...plot,
    summary: `${props.stacked === true ? `Stacked ${kind} chart` : what} of ${keys.join(', ')} by ${xKey}, ${rows.length} ${rows.length === 1 ? 'point' : 'points'}`,
  };
}

const chart: Adapter<DefaultProps['Chart']> = {
  adapt: ({ props }) => ({ family: { name: 'chart', row: chartProps(props) } }),
};

export const dataAdapters: Pick<AdapterMap<DefaultProps>, DataComponent> = {
  Table: table,
  Chart: chart,
};
