import type { ChartProps, SvgShape } from '../openui-exact/src/schema.ts';

// Reuse the chart adapter's normalized geometry. One labelled drawing layer
// per point lets the same native hit test serve all six chart kinds.
export function plot(c: ChartProps): string {
  const radial = c.kind === 'pie' || c.kind === 'donut';
  const width = radial ? 100 : 160;
  const shapes: Partial<SvgShape>[] = [];
  const groups: { start: number; count: number; opacity: number; transform: string }[] = [];
  const layers: typeof groups = [];
  const parts: string[] = [];
  function mark(shape: Partial<SvgShape>, point = -1, transform = '') {
    const id = String(shapes.length);
    layers.push({ start: groups.length, count: 1, transform: '', opacity: 1 });
    groups.push({ start: shapes.length, count: 1, transform, opacity: 1 });
    parts.push(point < 0 ? '' : String(point));
    shapes.push({ id, opacity: 1, stroke: 'none', fill: 'none', ...shape });
  }
  if (!radial) {
    for (const t of c.yTicks) {
      mark({ kind: 'line', x: 0, x2: width, y: t.at, y2: t.at, stroke: '#969ba5', strokeWidth: 0.45, opacity: 0.45 });
      mark({ kind: 'text', x: -3, y: t.at + 2, text: t.label, anchor: 'end', fill: '#818894', size: 6 });
    }
    for (const t of c.xTicks)
      mark({ kind: 'text', x: 1.6 * t.at, y: 109, text: t.label, anchor: 'middle', fill: '#818894', size: 6 });
  }
  for (const s of c.series) {
    if (radial) {
      mark({ kind: 'path', d: s.d, fill: s.color, stroke: '#ffffff', strokeWidth: 0.6 }, s.point);
      continue;
    }
    if (s.area) mark({ kind: 'path', d: s.area, fill: s.color, opacity: 0.2 }, -1, 'scale(1.6 1)');
    if (s.d) mark({ kind: 'path', d: s.d, stroke: s.color, strokeWidth: 1.2 }, -1, 'scale(1.6 1)');
    for (const b of s.bars) {
      const point = c.points.findIndex((p) => b.x + b.width / 2 >= p.x && b.x + b.width / 2 < p.x + p.width);
      mark(
        { kind: 'rect', x: b.x * 1.6, y: b.y, width: b.width * 1.6, height: b.height, rx: 0.6, fill: s.color },
        point,
      );
    }
    for (const dot of s.dots)
      mark(
        { kind: 'circle', x: dot.x * 1.6, y: dot.y, r: 2.2, fill: s.color, stroke: '#ffffff', strokeWidth: 0.55 },
        dot.point,
      );
  }
  // Fall back to the portable plot for datasets above the mobile layer budget.
  if (layers.length > 512) return '';
  return JSON.stringify({
    viewBox: radial ? '-1 -1 102 102' : '-26 -6 201 120',
    width: radial ? 102 : 201,
    height: radial ? 102 : 120,
    layers,
    groups,
    shapes,
    parts,
    pointLabels: c.points.map((point) => point.label),
    active: [],
    tracks: [],
    playing: false,
    elapsedMs: 0,
  });
}
