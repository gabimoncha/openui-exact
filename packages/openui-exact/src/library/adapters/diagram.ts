// An Svg as rows of box-drawing text, for a host that draws in cells (the
// terminal). Strokes become wires: each cell keeps which of its four sides a
// stroke crosses, so crossings and corners join (`┼ ├ ╭`). A shape that fits
// in one cell draws as a mark (`●`, `✓`), and text lands where its anchor
// falls. A shape at half opacity or less draws dotted; one that is (nearly)
// transparent, or a fill that covers most of the drawing (a background),
// draws nothing.
import type { SvgGroup, SvgShape, SvgTarget } from '../../schema.ts';

/** Columns of the diagram; rows follow the viewBox's aspect, a cell twice as tall as wide. */
const WIDTH = 72;
const MIN_ROWS = 4;
const MAX_ROWS = 22;
/** Maximum points drawn from one path, polyline, or polygon. */
const MAX_POINTS = 2_000;

const UP = 1;
const RIGHT = 2;
const DOWN = 4;
const LEFT = 8;

/** Wire glyphs by side mask: up 1, right 2, down 4, left 8. */
const SOLID = ' ╵╶╰╷│╭├╴╯─┴╮┤┬┼';
const DOTTED = ' ┆┄·┆┆··┄·┄·····';

type Affine = [number, number, number, number, number, number];
const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

const mul = (a: Affine, b: Affine): Affine => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

/** A checked transform list (`transformList`) as one matrix; skews draw unskewed. */
function affine(transform: string): Affine {
  let m = IDENTITY;
  for (const [, name, raw] of transform.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const a = raw!.split(' ').map(Number);
    if (name === 'translate') m = mul(m, [1, 0, 0, 1, a[0]!, a[1] ?? 0]);
    else if (name === 'scale') m = mul(m, [a[0]!, 0, 0, a[1] ?? a[0]!, 0, 0]);
    else if (name === 'matrix') m = mul(m, a as Affine);
    else if (name === 'rotate') {
      const r = (a[0]! * Math.PI) / 180;
      const [cx, cy] = [a[1] ?? 0, a[2] ?? 0];
      m = mul(m, [1, 0, 0, 1, cx, cy]);
      m = mul(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]);
      m = mul(m, [1, 0, 0, 1, -cx, -cy]);
    }
  }
  return m;
}

type Pt = [number, number];

/** The cell of `v` on an axis of `n` cells, held one cell outside it, so a far point costs a wire no more steps than the grid has. */
const cell = (v: number, n: number) => Math.max(-1, Math.min(n, Math.floor(v)));

/** The polylines of SVG path data, curves sampled and arcs drawn as chords. */
function pathLines(d: string): Pt[][] {
  const out: Pt[][] = [];
  let line: Pt[] = [];
  let [x, y, sx, sy] = [0, 0, 0, 0];
  const tokens = d.matchAll(/[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g);
  let token = tokens.next().value?.[0];
  const take = () => {
    const current = token;
    token = tokens.next().value?.[0];
    return current;
  };
  let cmd = '';
  const n = () => Number(take());
  let remaining = MAX_POINTS;
  const to = (nx: number, ny: number) => {
    [x, y] = [nx, ny];
    if (Number.isFinite(x) && Number.isFinite(y)) line.push([x, y]);
    remaining--;
  };
  for (;;) {
    if (token === undefined || remaining === 0) break;
    if (/^[a-zA-Z]$/.test(token)) cmd = take()!;
    else if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const [ox, oy] = rel ? [x, y] : [0, 0];
    switch (cmd.toUpperCase()) {
      case 'M': {
        if (line.length > 1) out.push(line);
        line = [];
        to(n() + ox, n() + oy);
        [sx, sy] = [x, y];
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L':
        to(n() + ox, n() + oy);
        break;
      case 'H':
        to(n() + ox, y);
        break;
      case 'V':
        to(x, n() + oy);
        break;
      case 'C':
      case 'S':
      case 'Q':
      case 'T': {
        const count = { C: 6, S: 4, Q: 4, T: 2 }[cmd.toUpperCase() as 'C' | 'S' | 'Q' | 'T'];
        const a = Array.from({ length: count }, (_, k) => n() + (k % 2 ? oy : ox));
        const [x0, y0] = [x, y];
        const ctrl: Pt[] = [[x0, y0]];
        for (let k = 0; k < count; k += 2) ctrl.push([a[k]!, a[k + 1]!]);
        for (let s = 1; s <= 8; s++) {
          if (remaining === 0) break;
          let pts = ctrl;
          while (pts.length > 1)
            pts = pts
              .slice(1)
              .map((p, k) => [pts[k]![0] + (p[0] - pts[k]![0]) * (s / 8), pts[k]![1] + (p[1] - pts[k]![1]) * (s / 8)]);
          to(pts[0]![0], pts[0]![1]);
        }
        break;
      }
      case 'A': {
        for (let k = 0; k < 5; k++) n();
        to(n() + ox, n() + oy);
        break;
      }
      case 'Z':
        to(sx, sy);
        cmd = '';
        break;
      default:
        cmd = '';
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) break;
  }
  if (line.length > 1) out.push(line);
  return out;
}

const pairs = (points: string): Pt[] =>
  points
    .split(' ', MAX_POINTS)
    .filter(Boolean)
    .map((p) => p.split(',').map(Number) as Pt);

/** Rows of box-drawing text for the shapes, drawn in the box `[x, y, width, height]`. */
export function diagramOf(
  box: [number, number, number, number],
  layers: SvgGroup[],
  groups: SvgGroup[],
  shapes: SvgShape[],
  scale: 1 | 2 = 1,
  markers: SvgTarget[] = [],
  selected = '',
): string[] {
  const [bx, by, bw, bh] = box;
  if (!box.every(Number.isFinite) || bw <= 0 || bh <= 0) return [];
  const COLS = WIDTH * scale;
  const rows = scale * Math.max(MIN_ROWS, Math.min(MAX_ROWS, Math.round((bh / bw) * (WIDTH / 2))));
  const sideOf = (dim: number) => new Uint8Array(COLS * rows).fill(dim);
  const solid = sideOf(0);
  const dotted = sideOf(0);
  const shade = sideOf(0);
  // A mark or a letter in a cell, and its rank: a later one of a rank at least as high wins.
  const glyph: string[] = Array.from({ length: COLS * rows }, () => '');
  const rank = new Uint8Array(COLS * rows);
  const col = (x: number) => ((x - bx) / bw) * COLS;
  const row = (y: number) => ((y - by) / bh) * rows;
  const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < COLS && r < rows;

  const put = (c: number, r: number, ch: string, level: number) => {
    if (!inside(c, r) || level < rank[r * COLS + c]!) return;
    glyph[r * COLS + c] = ch;
    rank[r * COLS + c] = level;
  };
  const join = (sides: Uint8Array, c: number, r: number, side: number) => {
    if (inside(c, r)) sides[r * COLS + c]! |= side;
  };
  /** A wire between two cells, in steps of one cell across or down. */
  const wire = (sides: Uint8Array, a: Pt, b: Pt) => {
    let [c, r] = [cell(a[0], COLS), cell(a[1], rows)];
    const [c1, r1] = [cell(b[0], COLS), cell(b[1], rows)];
    const [dc, dr] = [Math.abs(c1 - c), Math.abs(r1 - r)];
    const [sc, sr] = [Math.sign(c1 - c), Math.sign(r1 - r)];
    // Across first while the line is flatter than the cell, then down.
    let err = dc - dr;
    for (let k = 0; k < dc + dr; k++) {
      if (err > 0 || (err === 0 && dc >= dr)) {
        join(sides, c, r, sc > 0 ? RIGHT : LEFT);
        c += sc;
        join(sides, c, r, sc > 0 ? LEFT : RIGHT);
        err -= 2 * dr;
      } else {
        join(sides, c, r, sr > 0 ? DOWN : UP);
        r += sr;
        join(sides, c, r, sr > 0 ? UP : DOWN);
        err += 2 * dc;
      }
    }
  };

  /** Shades each cell whose centre the closed lines hold (even-odd). */
  const shadeIn = (lines: Pt[][], y0: number, y1: number) => {
    const crossings = new Uint8Array(COLS + 1);
    for (let r = Math.max(0, Math.floor(y0)); r <= Math.min(rows - 1, Math.floor(y1)); r++) {
      crossings.fill(0);
      const py = r + 0.5;
      for (const l of lines)
        for (let k = 0; k < l.length; k++) {
          const [a, b] = [l[k === 0 ? l.length - 1 : k - 1]!, l[k]!];
          if (a[1] > py === b[1] > py) continue;
          const x = a[0] + ((py - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
          // A crossing flips the fill for every cell centre to its left.
          const end = Math.max(0, Math.min(COLS, Math.ceil(x - 0.5)));
          crossings[end]! ^= 1;
        }
      let hit = 0;
      for (let c = COLS - 1; c >= 0; c--) {
        hit ^= crossings[c + 1]!;
        if (hit) shade[r * COLS + c] = 1;
      }
    }
  };

  const texts: { s: SvgShape; m: Affine; dim: boolean }[] = [];
  const draw = (s: SvgShape, m: Affine, alpha: number) => {
    if (alpha < 0.08) return;
    const sides = alpha > 0.5 ? solid : dotted;
    const at = ([x, y]: Pt): Pt => [col(m[0] * x + m[2] * y + m[4]), row(m[1] * x + m[3] * y + m[5])];
    const filled = s.fill !== 'none';
    const stroked = s.stroke !== 'none' && s.strokeWidth > 0;
    if (!filled && !stroked) return;
    if (s.kind === 'text') {
      if (s.text.trim()) texts.push({ s, m, dim: alpha <= 0.5 });
      return;
    }
    const lines: Pt[][] = [];
    let closed = false;
    if (s.kind === 'rect') {
      const [x0, y0, x1, y1] = [s.x, s.y, s.x + s.width, s.y + s.height];
      const corners: Pt[] = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ];
      lines.push(corners.map(at));
      closed = true;
    } else if (s.kind === 'circle' || s.kind === 'ellipse') {
      const [rx, ry] = s.kind === 'circle' ? [s.r, s.r] : [s.rx, s.ry];
      lines.push(
        Array.from({ length: 25 }, (_, k): Pt => {
          const t = (k / 24) * 2 * Math.PI;
          return at([s.x + rx * Math.cos(t), s.y + ry * Math.sin(t)]);
        }),
      );
      closed = true;
    } else if (s.kind === 'line') lines.push([at([s.x, s.y]), at([s.x2, s.y2])]);
    else if (s.kind === 'path') {
      lines.push(...pathLines(s.d).map((l) => l.map(at)));
      closed = filled;
    } else if (s.kind === 'polyline' || s.kind === 'polygon') {
      const pts = pairs(s.points).map(at);
      if (s.kind === 'polygon' && pts.length) pts.push(pts[0]!);
      lines.push(pts);
      closed = s.kind === 'polygon';
    }
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const l of lines)
      for (const [x, y] of l) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    if (x0 === Infinity) return;
    // A background: a fill over most of the drawing.
    if (closed && filled && (x1 - x0) * (y1 - y0) > COLS * rows * 0.5) return;
    const [cx, cy] = [Math.floor(x0 / 2 + x1 / 2), Math.floor(y0 / 2 + y1 / 2)];
    // Small: a mark in one cell. A round shape is a dot, a stroke-only bend a check, a bar a dash.
    if (x1 - x0 < 1.6 && y1 - y0 < 1.2) {
      const mark =
        s.kind === 'circle' || s.kind === 'ellipse'
          ? filled
            ? '●'
            : '○'
          : !closed && !filled
            ? lines[0]!.length >= 3
              ? '✓'
              : '·'
            : '▪';
      put(cx, cy, mark === '●' && alpha <= 0.5 ? '○' : mark, s.kind === 'polyline' ? 3 : 2);
      return;
    }
    // A flat filled bar (a skeleton line of text, a progress bar): a run of blocks.
    if (closed && filled && !stroked && y1 - y0 < 1.2) {
      const end = Math.min(COLS, Math.max(Math.floor(x0) + 1, Math.round(x1)));
      for (let c = Math.max(0, Math.floor(x0)); c < end; c++) put(c, cy, alpha > 0.5 ? '▬' : '╌', 1);
      return;
    }
    // A fill without a stroke (a screen, a land mass): a shaded area under the wires.
    if (closed && filled && !stroked) {
      if (alpha > 0.5) shadeIn(lines, y0, y1);
      return;
    }
    for (const l of lines) for (let k = 1; k < l.length; k++) wire(sides, l[k - 1]!, l[k]!);
  };

  for (const layer of layers)
    for (const g of groups.slice(layer.start, layer.start + layer.count)) {
      const outer = layer.opacity * g.opacity;
      const m = mul(affine(layer.transform), affine(g.transform));
      for (const s of shapes.slice(g.start, g.start + g.count)) draw(s, mul(m, affine(s.transform)), outer * s.opacity);
    }
  // Text last, over wires and marks, centred on its row.
  for (const { s, m, dim } of texts) {
    const x = m[0] * s.x + m[2] * s.y + m[4];
    const y = m[1] * s.x + m[3] * s.y + m[5] - s.size * 0.35;
    const chars = [...s.text.trim()];
    const anchor = s.anchor === 'middle' ? chars.length / 2 : s.anchor === 'end' ? chars.length : 0;
    const c0 = Math.floor(col(x) - anchor + 0.25);
    const r = Math.floor(row(y));
    // Dimmed text keeps the wires under its spaces.
    chars.forEach((ch, k) => (ch === ' ' && dim) || put(c0 + k, r, ch, 4));
  }

  for (const { label, x, y } of markers) {
    const c = Math.min(COLS - 1, Math.floor(col(x))),
      r = Math.min(rows - 1, Math.floor(row(y)));
    if (!inside(c, r)) continue;
    const chars = Array.from(label.slice(0, 32));
    const start = c + 1 + chars.length <= COLS ? c + 1 : c - chars.length;
    chars.forEach((ch, i) => put(start + i, r, ch, 5));
    put(c, r, label === selected ? '●' : '○', 6);
  }
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      line +=
        glyph[i] || (solid[i] ? SOLID[solid[i]! | dotted[i]!] : dotted[i] ? DOTTED[dotted[i]!] : shade[i] ? '░' : ' ');
    }
    out.push(line.trimEnd());
  }
  if (scale === 2) return out;
  while (out.length && out.at(-1) === '') out.pop();
  while (out.length && out[0] === '') out.shift();
  return out;
}
