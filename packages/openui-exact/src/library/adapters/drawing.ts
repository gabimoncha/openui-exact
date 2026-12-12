// The default library's drawing adapters: Svg, G, Circle, Ellipse, Rect,
// Line, Path, Polyline, Polygon, SvgText.
// Views: components/drawing/Default<Type>.contract.
//
// Svg is a leaf: its adapter walks the nested G groups and the shapes inside
// them into two levels of groups over one flat shape list (`drawingOf`), and
// DefaultSvgView draws them inside one `svg`.
// A G or a shape outside an Svg has no view of its own: the placeholder names
// its type, as a model that leaves out the Svg would otherwise draw nothing.
import { isElementNode, type ElementNode } from '@openuidev/lang-core';
import type { SvgGroup, SvgShape, SvgShapeKind, SvgTrack, SvgProps } from '../../schema.ts';
import { DefaultSvgTextAnchorValues, DefaultSvgTextWeightValues, type DefaultProps } from '../generated/default.ts';
import { list, oneOf, text } from '../props.ts';
import type { Adapted, Adapter, AdapterMap, EvaluatedProps } from '../types.ts';
import { diagramOf } from './diagram.ts';
import { paint } from './paint.ts';

const leaf = (labelProp?: string): Adapter<Record<string, unknown>> => ({
  adapt: ({ props }) => ({ node: { label: labelProp ? text(props[labelProp]) : '' } }),
});

export type DrawingComponent =
  | 'Motion'
  | 'InteractiveSvg'
  | 'Map'
  | 'Svg'
  | 'G'
  | 'Circle'
  | 'Ellipse'
  | 'Rect'
  | 'Line'
  | 'Path'
  | 'Polyline'
  | 'Polygon'
  | 'SvgText';

/** Groups nest at most this deep; deeper ones draw nothing. */
const MAX_GROUP_DEPTH = 8;
const INK = '-exact-label';

const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const size = (value: unknown): number => Math.max(0, num(value));

const MAX_SVG_DATA_LEN = 65_536;
const MAX_TRANSFORM_LEN = 4_096;

/** SVG path data: commands and numbers only, starting with a move. */
const PATH_DATA = /^\s*[Mm][\s\d.,eE+\-MmLlHhVvCcSsQqTtAaZz]*$/;

/** During streaming, draw only through the last complete set of arguments. */
function pathPrefix(d: string): string {
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  let end = 0;
  let stride = 0;
  let remaining = 0;
  const token = /[\s,]*([a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
  for (let match = token.exec(d); match; match = token.exec(d)) {
    const word = match[1]!;
    if (/^[a-zA-Z]$/.test(word)) {
      if (remaining) break;
      stride = arity[word.toUpperCase()] ?? -1;
      if (stride < 0) break;
      remaining = stride;
    } else {
      if (!stride) break;
      remaining = (remaining || stride) - 1;
    }
    if (!remaining) end = token.lastIndex;
  }
  return d.slice(0, end);
}

/** A points list: an even count of numbers. */
function points(value: unknown): string {
  const raw = text(value);
  if (raw.length > MAX_SVG_DATA_LEN) return '';
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  if (nums.length < 4 || nums.length % 2 || nums.some((n) => !Number.isFinite(n))) return '';
  const pairs: string[] = [];
  for (let i = 0; i < nums.length; i += 2) pairs.push(`${nums[i]},${nums[i + 1]}`);
  return pairs.join(' ');
}

const ARITY: Record<string, number[]> = {
  translate: [1, 2],
  scale: [1, 2],
  rotate: [1, 3],
  skewX: [1],
  skewY: [1],
  matrix: [6],
};

/** An SVG transform list with each function's argument count checked; a malformed function is dropped. */
export function transformList(value: unknown): string {
  const raw = text(value);
  if (raw.length > MAX_TRANSFORM_LEN) return '';
  const parts: string[] = [];
  for (const m of raw.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const name = m[1]!;
    if (!Object.hasOwn(ARITY, name)) continue;
    const args = m[2]!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (!ARITY[name]!.includes(args.length) || args.some((n) => !Number.isFinite(n))) continue;
    parts.push(`${name}(${args.join(' ')})`);
  }
  return parts.join(' ');
}

type Paint = { fill?: unknown; stroke?: unknown; strokeWidth?: unknown; opacity?: unknown };

/** The default paint: a closed shape fills with ink unless only a stroke is set. */
function closed(p: Paint) {
  const stroked = p.stroke !== undefined && p.stroke !== null;
  return {
    fill: paint(p.fill, stroked ? 'none' : INK),
    stroke: paint(p.stroke, 'none'),
    strokeWidth: stroked ? size(p.strokeWidth ?? 1) : 0,
  };
}

/** The default paint of an open shape: stroked with ink, 2 wide, unfilled. */
function open(p: Paint, fill = 'none') {
  return { fill: paint(p.fill, fill), stroke: paint(p.stroke, INK), strokeWidth: size(p.strokeWidth ?? 2) };
}

const blank = (id: string, kind: SvgShapeKind): SvgShape => ({
  id,
  kind,
  d: '',
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  r: 0,
  fill: 'none',
  stroke: 'none',
  text: '',
  strokeWidth: 0,
  opacity: 1,
  rx: 0,
  ry: 0,
  x2: 0,
  y2: 0,
  points: '',
  transform: '',
  anchor: 'start',
  weight: 'normal',
  size: 12,
});

/** One shape element as an `SvgShape`, or null for a type that is not a shape. */
export function shapeOf(el: ElementNode, id: string): SvgShape | null {
  const p = el.props as Record<string, unknown>;
  const opacity = Math.min(1, size(p.opacity ?? 1));
  switch (el.typeName) {
    case 'Circle':
      return { ...blank(id, 'circle'), opacity, ...closed(p), x: num(p.cx), y: num(p.cy), r: size(p.r) };
    case 'Ellipse':
      return {
        ...blank(id, 'ellipse'),
        opacity,
        ...closed(p),
        x: num(p.cx),
        y: num(p.cy),
        rx: size(p.rx),
        ry: size(p.ry),
      };
    case 'Rect':
      return {
        ...blank(id, 'rect'),
        opacity,
        ...closed(p),
        x: num(p.x),
        y: num(p.y),
        width: size(p.width),
        height: size(p.height),
        rx: size(p.rx),
      };
    case 'Line':
      return { ...blank(id, 'line'), opacity, ...open(p), x: num(p.x1), y: num(p.y1), x2: num(p.x2), y2: num(p.y2) };
    case 'Path': {
      const d = text(p.d);
      return {
        ...blank(id, 'path'),
        opacity,
        ...open(p),
        d: d.length <= MAX_SVG_DATA_LEN && PATH_DATA.test(d) ? (el.partial ? pathPrefix(d.trim()) : d.trim()) : '',
      };
    }
    case 'Polyline':
      return { ...blank(id, 'polyline'), opacity, ...open(p), points: points(p.points) };
    case 'Polygon':
      return { ...blank(id, 'polygon'), opacity, ...closed(p), points: points(p.points) };
    case 'SvgText':
      return {
        ...blank(id, 'text'),
        opacity,
        fill: paint(p.fill, INK),
        x: num(p.x),
        y: num(p.y),
        text: text(p.text),
        size: size(p.size ?? 12) || 12,
        anchor: oneOf(p.anchor, DefaultSvgTextAnchorValues, 'start'),
        weight: oneOf(p.weight, DefaultSvgTextWeightValues, 'normal'),
      };
    default:
      return null;
  }
}

/** An Svg's shapes in two levels of native groups, as DefaultSvgView draws them. */
export type Drawing = { layers: SvgGroup[]; groups: SvgGroup[]; shapes: SvgShape[] };

const isGroup = (el: ElementNode) => el.typeName === 'G';
const groupOf = (el: ElementNode, id: string): SvgGroup => ({
  id,
  transform: transformList(el.props.transform),
  opacity: Math.min(1, size(el.props.opacity ?? 1)),
  start: 0,
  count: 0,
});
const plain = (id: string): SvgGroup => ({ id, transform: '', opacity: 1, start: 0, count: 0 });

/** Appends `group` to `into`, its rows starting at `start`, and returns the copy now in the list. */
function opened(into: SvgGroup[], group: SvgGroup, start: number): SvgGroup {
  into.push({ ...group, start });
  return into.at(-1)!;
}

/** The elements of a list prop with their index-path ids. */
const elements = (value: unknown, prefix: string) =>
  list(value).flatMap((child, i) =>
    isElementNode(child) ? [{ el: child, id: prefix ? `${prefix}.${i}` : `${i}` }] : [],
  );

/**
 * The shapes inside `children`. A G at the top draws as one layer and a G
 * inside it as one group, so a group's opacity applies to its shapes together,
 * as SVG composites a group; a run of loose shapes takes a plain layer or
 * group. A G nested deeper passes its transform, outermost first, and its
 * opacity on to each of its shapes. Ids are index paths (`3`, `3.1`), so a
 * shape keeps its id as later ones stream in.
 */
export function drawingOf(children: unknown, separate = false): Drawing {
  const out: Drawing = { layers: [], groups: [], shapes: [] };
  const add = (group: SvgGroup, el: ElementNode, id: string, transform = '', opacity = 1) => {
    const shape = shapeOf(el, id);
    if (!shape) return;
    out.shapes.push({ ...shape, transform, opacity: shape.opacity * opacity });
    group.count += 1;
  };
  /** Adds the shapes under a group, at depth 3 and below, to `group`. */
  const deep = (group: SvgGroup, value: unknown, prefix: string, transform: string, opacity: number, depth: number) => {
    for (const { el, id } of elements(value, prefix)) {
      if (!isGroup(el)) add(group, el, id, transform, opacity);
      else if (depth < MAX_GROUP_DEPTH) {
        const g = groupOf(el, id);
        const joined = [transform, g.transform].filter(Boolean).join(' ');
        deep(group, el.props.children, id, joined, opacity * g.opacity, depth + 1);
      }
    }
  };
  /** Adds a loose shape to the open run group of `layer`, opening one if the last child was a G. */
  const loose = (layer: SvgGroup, run: SvgGroup | null, el: ElementNode, id: string): SvgGroup | null => {
    if (!shapeOf(el, id)) return run;
    if (!run) {
      layer.count += 1;
      run = opened(out.groups, plain(`r${id}`), out.shapes.length);
    }
    add(run, el, id);
    return run;
  };
  // Loose shapes at the top share one plain layer and group until a G comes.
  let runLayer: SvgGroup | null = null;
  let runGroup: SvgGroup | null = null;
  for (const { el, id } of elements(children, '')) {
    if (separate) runLayer = runGroup = null;
    if (!isGroup(el)) {
      if (!shapeOf(el, id)) continue;
      runLayer ??= opened(out.layers, plain(`r${id}`), out.groups.length);
      runGroup = loose(runLayer, runGroup, el, id);
      continue;
    }
    runLayer = runGroup = null;
    const layer = opened(out.layers, groupOf(el, `g${id}`), out.groups.length);
    let run: SvgGroup | null = null;
    for (const child of elements(el.props.children, id)) {
      if (!isGroup(child.el)) {
        run = loose(layer, run, child.el, child.id);
        continue;
      }
      run = null;
      layer.count += 1;
      const group = opened(out.groups, groupOf(child.el, `g${child.id}`), out.shapes.length);
      deep(group, child.el.props.children, child.id, '', 1, 2);
    }
  }
  return out;
}

/** "min-x min-y width height" with a positive size, or null. */
export function viewBoxOf(value: unknown): [number, number, number, number] | null {
  const nums = text(value)
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n)) || nums[2]! <= 0 || nums[3]! <= 0) return null;
  return nums as [number, number, number, number];
}

/** A `Length` as CSS: a number is px, a string such as "50%" passes when it is a plain length. */
function cssLength(value: unknown, fallback: string): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return `${value}px`;
  if (typeof value === 'string' && /^\d+(\.\d+)?(px|%)$/.test(value.trim())) return value.trim();
  return fallback;
}

/** The points a shape reaches, before its stroke: corners, ends, or its path's coordinate pairs (an estimate for curves). */
function extent(s: SvgShape): number[] {
  switch (s.kind) {
    case 'circle':
      return [s.x - s.r, s.y - s.r, s.x + s.r, s.y + s.r];
    case 'ellipse':
      return [s.x - s.rx, s.y - s.ry, s.x + s.rx, s.y + s.ry];
    case 'rect':
      return [s.x, s.y, s.x + s.width, s.y + s.height];
    case 'line':
      return [s.x, s.y, s.x2, s.y2];
    case 'text':
      return [s.x, s.y - s.size, s.x + s.size * s.text.length * 0.6, s.y];
    default:
      return (
        (s.points || s.d)
          .match(/-?\d*\.?\d+(e[-+]?\d+)?/gi)
          ?.map(Number)
          .filter(Number.isFinite) ?? []
      );
  }
}

/** The box that holds every shape, padded by half each stroke, for an Svg without a valid viewBox. */
function bounds(shapes: SvgShape[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of shapes) {
    const pad = s.strokeWidth / 2;
    const nums = extent(s);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const lx = nums[i]! - pad;
      const ly = nums[i + 1]! - pad;
      const rx = nums[i]! + pad;
      const ry = nums[i + 1]! + pad;
      if (!Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(rx) || !Number.isFinite(ry)) continue;
      x0 = Math.min(x0, lx);
      y0 = Math.min(y0, ly);
      x1 = Math.max(x1, rx);
      y1 = Math.max(y1, ry);
    }
  }
  const width = x1 - x0;
  const height = y1 - y0;
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    return [0, 0, 24, 24];
  return [x0, y0, width, height];
}

type DrawingProps = EvaluatedProps<DefaultProps['Svg']>;

function drawingProps(el: unknown): DrawingProps {
  return isElementNode(el) && el.typeName === 'Svg' ? el.props : {};
}

type DrawingOptions = {
  selected?: string;
  labels?: unknown[];
  active?: unknown;
  motion?: EvaluatedProps<DefaultProps['Motion']>;
};

function drawing(props: DrawingProps, options: DrawingOptions = {}): Adapted<'svg'> {
  const { selected = '', labels, active, motion } = options;
  const { layers, groups, shapes } = drawingOf(props.children, !!labels || !!motion);
  const tracks = motion ? tracksOf(layers, motion.tracks) : [];
  const box = viewBoxOf(props.viewBox) ?? bounds(shapes);
  const ascii = diagramOf(box, layers, groups, shapes);
  const parts: string[] = [];
  if (labels) {
    const seen = new Set<string>();
    for (const layer of layers) {
      const name = labels[Number(layer.id.slice(1))];
      const label = typeof name === 'string' && name.trim() && !seen.has(name) && seen.size < 64 ? name : '';
      if (label) seen.add(label);
      parts.push(label);
    }
  }
  return {
    node: { label: text(props.label) },
    family: {
      name: 'svg',
      row: {
        viewBox: box.join(' '),
        width: box[2],
        height: box[3],
        shapes,
        layers,
        groups,
        cssWidth: cssLength(props.width, '100%'),
        cssHeight: cssLength(props.height, ''),
        ascii,
        targets: [],
        selected,
        parts,
        tracks,
        playing: motion?.playing !== false && tracks.some((t) => t.effect !== ''),
        elapsedMs: 0,
        origin: motion ? `${box[0] + box[2] / 2}px ${box[1] + box[3] / 2}px` : '',
        updatedAt: 0,
        geography: '',
        active: labels
          ? parts.filter((label) => label && (Array.isArray(active) ? active.includes(label) : label === selected))
          : [],
        detail: [],
      },
    },
  };
}

const svg: Adapter<DefaultProps['Svg']> = {
  streaming: { viewBox: '' },
  adapt: ({ props }) => drawing(props),
};

const validCoordinate = (lon: unknown, lat: unknown) =>
  typeof lon === 'number' && Math.abs(lon) <= 180 && typeof lat === 'number' && Math.abs(lat) <= 85.05112878;

const map: Adapter<DefaultProps['Map']> = {
  control: true,
  adapt: ({ props }) => {
    const markers: { label: string; lat: number; lon: number }[] = [];
    const seen = new Set<string>();
    for (const item of list(props.markers)) {
      if (!item || typeof item !== 'object') continue;
      const { label, lon, lat } = item as (typeof markers)[number];
      if (
        typeof label !== 'string' ||
        !label.trim() ||
        label.length > 64 ||
        seen.has(label) ||
        !validCoordinate(lon, lat)
      )
        continue;
      seen.add(label);
      markers.push({ label, lon, lat });
      if (markers.length === 64) break;
    }
    const path = list(props.route);
    // Never draw shortcuts through malformed or incomplete geometry.
    const route =
      path.length >= 2 &&
      path.length <= 2048 &&
      path.every((p) => Array.isArray(p) && p.length === 2 && validCoordinate(p[0], p[1]))
        ? (path as number[][])
        : [];
    const mode = props.mode === 'rail' ? 'rail' : 'road';
    const selected = text(props.selected);
    const result = drawing({}, { selected });
    if (!result.family || !markers.length) return result;
    const row = result.family.row;
    row.geography = JSON.stringify({ markers, route, mode });
    // The terminal and painted hosts share one fitted projection without street tiles.
    const origin = markers[0]!.lon;
    const project = (lon: number, lat: number) => ({
      x: ((lon - origin + 540) % 360) - 180,
      y: (-Math.asinh(Math.tan((lat * Math.PI) / 180)) * 180) / Math.PI,
    });
    const pins = markers.map((p) => ({ label: p.label, ...project(p.lon, p.lat) }));
    const line = route.map((p) => project(p[0]!, p[1]!));
    const all = [...pins, ...line];
    const xs = all.map((p) => p.x),
      ys = all.map((p) => p.y);
    const x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      x1 = Math.max(...xs),
      y1 = Math.max(...ys);
    const w = Math.max(0.001, x1 - x0, (y1 - y0) * 1.8) * 1.2,
      h = w / 1.8;
    const x = (x0 + x1 - w) / 2,
      y = (y0 + y1 - h) / 2;
    const box: [number, number, number, number] = [x, y, w, h];
    row.targets = pins.map((p) => ({ ...p, u: (p.x - x) / w, v: (p.y - y) / h }));
    const shapes = line.length
      ? [
          {
            ...blank('route', 'polyline'),
            stroke: 'ink',
            strokeWidth: 1,
            points: line.map((p) => p.x + ',' + p.y).join(' '),
          },
        ]
      : [];
    const groups = [{ ...plain('route'), count: shapes.length }];
    const cells = (scale: 1 | 2) => diagramOf(box, groups, groups, shapes, scale, row.targets, selected);
    row.ascii = cells(1);
    row.detail = cells(2);
    if (line.length) {
      const pixels = line.map((p) => Math.round(((p.x - x) / w) * 540) + ',' + Math.round(((p.y - y) / h) * 300));
      row.shapes = [{ ...blank('route', 'polyline'), points: pixels.join(' ') }];
    }
    return result;
  },
};

function tracksOf(layers: SvgGroup[], value: unknown): SvgTrack[] {
  const byIndex = new Map<number, SvgTrack>();
  for (const item of list(value)) {
    if (!item || typeof item !== 'object') continue;
    const { layer, effect, durationMs } = item as Record<string, unknown>;
    if (
      typeof layer !== 'number' ||
      !Number.isSafeInteger(layer) ||
      layer < 0 ||
      (effect !== 'orbit' && effect !== 'pulse') ||
      typeof durationMs !== 'number' ||
      !Number.isFinite(durationMs)
    )
      continue;
    byIndex.set(layer, { effect, durationMs: Math.round(Math.max(400, Math.min(60000, durationMs))), offsetMs: 0 });
    if (byIndex.size >= 32) break;
  }
  return layers.map((l) => byIndex.get(Number(l.id.slice(1))) ?? { effect: '', durationMs: 0, offsetMs: 0 });
}

// Changing a keyframe duration reinterprets the whole elapsed time at the new
// speed. Shift the cycle by the difference so the current frame stays put.
export function resumeMotion(row: SvgProps, old: SvgProps | undefined, now: number): SvgProps {
  if (!old) return { ...row, updatedAt: now };
  const sampled = old.updatedAt === -1;
  const elapsedMs = old.elapsedMs + (old.playing && !sampled ? Math.max(0, now - old.updatedAt) : 0);
  const tracks = row.tracks.map((track, i) => {
    const prev = old.tracks[i];
    if (!track.effect || prev?.effect !== track.effect) return track;
    if (prev.durationMs === track.durationMs) return prev;
    const phase = ((elapsedMs + prev.offsetMs) % prev.durationMs) / prev.durationMs;
    const delta = phase * track.durationMs - (elapsedMs % track.durationMs);
    return { ...track, offsetMs: (delta + track.durationMs) % track.durationMs };
  });
  const next = { ...row, tracks, elapsedMs, updatedAt: now };
  return sampled ? terminalFrame(next, elapsedMs) : next;
}

/** Sample only the cell drawing. GUI hosts interpolate the original vector layers themselves. */
export function terminalFrame(s: SvgProps, elapsedMs: number): SvgProps {
  const box = viewBoxOf(s.viewBox);
  if (!box || !s.tracks.length || !elapsedMs) return s;
  const layers = s.layers.map((l, i) => {
    const track = s.tracks[i];
    if (!track?.effect) return l;
    const phase = ((elapsedMs + track.offsetMs) % track.durationMs) / track.durationMs;
    if (track.effect === 'pulse') return { ...l, opacity: l.opacity * (0.15 + 1.7 * Math.abs(phase - 0.5)) };
    const x = box[0] + box[2] / 2,
      y = box[1] + box[3] / 2;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return l;
    return { ...l, transform: `rotate(${phase * 360} ${x} ${y}) ${l.transform}` };
  });
  // A terminal advances only on explicit frame steps, even if the bridge has a clock.
  return { ...s, elapsedMs, updatedAt: -1, ascii: diagramOf(box, layers, s.groups, s.shapes) };
}

export const drawingAdapters: Pick<AdapterMap<DefaultProps>, DrawingComponent> = {
  Motion: {
    adapt: ({ props }) => drawing(drawingProps(props.drawing), { motion: props }),
  },
  InteractiveSvg: {
    control: true,
    adapt: ({ props }) =>
      drawing(drawingProps(props.drawing), {
        selected: text(props.selected),
        labels: list(props.labels),
        active: props.active,
      }),
  },
  Map: map,
  Svg: svg,
  G: leaf(),
  Circle: leaf(),
  Ellipse: leaf(),
  Rect: leaf(),
  Line: leaf(),
  Path: leaf(),
  Polyline: leaf(),
  Polygon: leaf(),
  SvgText: leaf('text'),
};
