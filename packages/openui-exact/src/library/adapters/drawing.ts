// The default library's drawing adapters: Svg, G, Circle, Ellipse, Rect,
// Line, Path, Polyline, Polygon, SvgText.
// Views: components/drawing/Default<Type>.contract.
//
// Svg is a leaf: its adapter walks the nested G groups and the shapes inside
// them into one flat `SvgProps.shapes` list (each group's transform and
// opacity carried down), and DefaultSvgView draws the list inside one `svg`.
// A G or a shape outside an Svg has no view of its own: the placeholder names
// its type, as a model that leaves out the Svg would otherwise draw nothing.
import { isElementNode, type ElementNode } from '@openuidev/lang-core';
import type { SvgShape } from '../../schema.ts';
import type { DefaultProps } from '../generated/default.ts';
import { list, text } from '../props.ts';
import type { Adapter, AdapterMap } from '../types.ts';
import { paint } from './paint.ts';
import { placeholderLeaf as leaf } from './placeholder.ts';

export type DrawingComponent =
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

/** SVG path data: commands and numbers only, starting with a move. */
const PATH_DATA = /^\s*[Mm][\s\d.,eE+\-MmLlHhVvCcSsQqTtAaZz]*$/;
/** A points list: an even count of numbers. */
function points(value: unknown): string {
  const nums = text(value)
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
  const parts: string[] = [];
  for (const m of text(value).matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const args = m[2]!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (!ARITY[m[1]!]?.includes(args.length) || args.some((n) => !Number.isFinite(n))) continue;
    parts.push(`${m[1]}(${args.join(' ')})`);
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

const blank = (id: string, kind: string): SvgShape => ({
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
  const base = { ...blank(id, el.typeName.toLowerCase()), opacity: Math.min(1, size(p.opacity ?? 1)) };
  switch (el.typeName) {
    case 'Circle':
      return { ...base, ...closed(p), x: num(p.cx), y: num(p.cy), r: size(p.r) };
    case 'Ellipse':
      return { ...base, ...closed(p), x: num(p.cx), y: num(p.cy), rx: size(p.rx), ry: size(p.ry) };
    case 'Rect':
      return {
        ...base,
        ...closed(p),
        x: num(p.x),
        y: num(p.y),
        width: size(p.width),
        height: size(p.height),
        rx: size(p.rx),
      };
    case 'Line':
      return { ...base, ...open(p), x: num(p.x1), y: num(p.y1), x2: num(p.x2), y2: num(p.y2) };
    case 'Path': {
      const d = text(p.d);
      return { ...base, ...open(p), d: PATH_DATA.test(d) ? d.trim() : '' };
    }
    case 'Polyline':
      return { ...base, ...open(p), points: points(p.points) };
    case 'Polygon':
      return { ...base, ...closed(p), points: points(p.points) };
    case 'SvgText':
      return {
        ...base,
        kind: 'text',
        fill: paint(p.fill, INK),
        x: num(p.x),
        y: num(p.y),
        text: text(p.text),
        size: size(p.size ?? 12) || 12,
        anchor: ['start', 'middle', 'end'].includes(p.anchor as string) ? (p.anchor as string) : 'start',
        weight: ['normal', 'medium', 'semibold'].includes(p.weight as string) ? (p.weight as string) : 'normal',
      };
    default:
      return null;
  }
}

/**
 * The shapes inside `children`, groups flattened: a shape inside groups takes
 * their transforms, outermost first, and the product of their opacities.
 * Ids are index paths (`3`, `3.1`), so a shape keeps its id as later ones stream in.
 */
export function flattenShapes(children: unknown, prefix = '', transform = '', opacity = 1, depth = 0): SvgShape[] {
  const out: SvgShape[] = [];
  list(children).forEach((child, i) => {
    if (!isElementNode(child)) return;
    const id = prefix ? `${prefix}.${i}` : `${i}`;
    if (child.typeName === 'G') {
      if (depth >= MAX_GROUP_DEPTH) return;
      const own = transformList(child.props.transform);
      const alpha = Math.min(1, size(child.props.opacity ?? 1));
      const joined = [transform, own].filter(Boolean).join(' ');
      out.push(...flattenShapes(child.props.children, id, joined, opacity * alpha, depth + 1));
      return;
    }
    const shape = shapeOf(child, id);
    if (shape) out.push({ ...shape, transform, opacity: shape.opacity * opacity });
  });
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
      return (s.points || s.d).match(/-?\d*\.?\d+(e[-+]?\d+)?/gi)?.map(Number) ?? [];
  }
}

/** The box that holds every shape, padded by half each stroke, for an Svg without a valid viewBox. */
function bounds(shapes: SvgShape[]): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of shapes) {
    const pad = s.strokeWidth / 2;
    const nums = extent(s);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      x0 = Math.min(x0, nums[i]! - pad);
      y0 = Math.min(y0, nums[i + 1]! - pad);
      x1 = Math.max(x1, nums[i]! + pad);
      y1 = Math.max(y1, nums[i + 1]! + pad);
    }
  }
  if (!Number.isFinite(x0) || x1 <= x0 || y1 <= y0) return [0, 0, 24, 24];
  return [x0, y0, x1 - x0, y1 - y0];
}

const svg: Adapter<DefaultProps['Svg']> = {
  adapt: ({ props }) => {
    const shapes = flattenShapes(props.children);
    const box = viewBoxOf(props.viewBox) ?? bounds(shapes);
    return {
      node: { label: text(props.label) },
      family: {
        name: 'svg',
        row: {
          viewBox: box.join(' '),
          width: box[2],
          height: box[3],
          shapes,
          cssWidth: cssLength(props.width, '100%'),
        },
      },
    };
  },
};

export const drawingAdapters: Pick<AdapterMap<DefaultProps>, DrawingComponent> = {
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
