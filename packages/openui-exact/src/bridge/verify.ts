// Opt-in structural invariant checker for flattened `OpenUIView` snapshots.
import type { ChartProps, Family, OpenUIView, SvgProps } from '../schema.ts';

type TableFamily = Exclude<Family, ''>;
const TABLE_FAMILIES: readonly TableFamily[] = ['text', 'form', 'table', 'chart', 'svg', 'layout'];
const TABLE_FAMILY_SET = new Set<string>(TABLE_FAMILIES);

function fail(detail: string): never {
  throw new Error(`invalid OpenUIView: ${detail}`);
}

function assertFiniteNumbers(value: unknown, path: string): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`${path} is not finite (${String(value)})`);
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertFiniteNumbers(value[i], `${path}[${i}]`);
    return;
  }
  for (const [key, item] of Object.entries(value)) assertFiniteNumbers(item, `${path}.${key}`);
}

function assertSlice(start: number, count: number, length: number, label: string): void {
  if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count < 0 || start + count > length) {
    fail(`${label} slice [${start}, ${start + count}) out of bounds for length ${length}`);
  }
}

function assertNodes(view: OpenUIView): void {
  const { nodes } = view;
  if (nodes.length === 0) return;

  const root = nodes[0]!;
  if (root.parent !== '') fail(`root node "${root.id}" has parent "${root.parent}", expected ""`);
  if (root.depth !== 0) fail(`root node "${root.id}" has depth ${root.depth}, expected 0`);

  const ids = new Set<string>();
  const testIds = new Set<string>();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (ids.has(node.id)) fail(`duplicate node id "${node.id}"`);
    ids.add(node.id);
    if (testIds.has(node.testId)) fail(`duplicate node testId "${node.testId}"`);
    testIds.add(node.testId);
    if (!Number.isInteger(node.depth) || node.depth < 0 || node.depth >= nodes.length) {
      fail(`node "${node.id}" has invalid depth ${node.depth}`);
    }
    if (!node.container && node.childCount !== 0) {
      fail(`non-container node "${node.id}" has childCount ${node.childCount}`);
    }
    assertSlice(node.childStart, node.childCount, nodes.length, `node "${node.id}" children`);
    assertCompanionRef(view, node.id, node.family, node.props);
  }

  // BFS from root guarantees every node is reachable in a single acyclic tree.
  const visited = new Uint8Array(nodes.length);
  visited[0] = 1;
  const queue: number[] = [0];
  for (let head = 0; head < queue.length; head++) {
    const node = nodes[queue[head]!]!;
    for (let c = node.childStart; c < node.childStart + node.childCount; c++) {
      if (visited[c]) fail(`overlapping child range at index ${c} from parent "${node.id}"`);
      visited[c] = 1;
      const child = nodes[c]!;
      if (child.parent !== node.id) {
        fail(`child "${child.id}" at index ${c} has parent "${child.parent}", expected "${node.id}"`);
      }
      if (child.depth !== node.depth + 1) {
        fail(`child "${child.id}" at index ${c} has depth ${child.depth}, expected ${node.depth + 1}`);
      }
      queue.push(c);
    }
  }
  for (let i = 1; i < nodes.length; i++) {
    if (!visited[i]) fail(`orphan node "${nodes[i]!.id}" at index ${i} is not reachable from root`);
  }
}

function assertCompanionRef(view: OpenUIView, nodeId: string, family: Family, props: number): void {
  if (family === '') {
    if (props !== -1) fail(`node "${nodeId}" has empty family but props=${props}, expected -1`);
    return;
  }
  if (!TABLE_FAMILY_SET.has(family)) fail(`node "${nodeId}" has unknown family "${family}"`);
  const table = view[family as TableFamily];
  if (!Number.isInteger(props) || props < 0 || props >= table.length) {
    fail(`node "${nodeId}" props=${props} out of bounds for ${family} (length ${table.length})`);
  }
  const row = table[props]!;
  if (row.node !== nodeId) {
    fail(`${family}[${props}].node is "${row.node}", expected "${nodeId}"`);
  }
}

function assertSvgSlices(svgs: SvgProps[]): void {
  for (let i = 0; i < svgs.length; i++) {
    const svg = svgs[i]!;
    for (let l = 0; l < svg.layers.length; l++) {
      const layer = svg.layers[l]!;
      assertSlice(layer.start, layer.count, svg.groups.length, `svg[${i}].layers[${l}]`);
    }
    for (let g = 0; g < svg.groups.length; g++) {
      const group = svg.groups[g]!;
      assertSlice(group.start, group.count, svg.shapes.length, `svg[${i}].groups[${g}]`);
    }
  }
}

function assertChartPoints(charts: ChartProps[]): void {
  for (let i = 0; i < charts.length; i++) {
    const chart = charts[i]!;
    const pointCount = chart.points.length;
    for (let s = 0; s < chart.series.length; s++) {
      const series = chart.series[s]!;
      if (!Number.isInteger(series.point) || series.point < -1 || series.point >= pointCount) {
        fail(`chart[${i}].series[${s}].point=${series.point} out of bounds for ${pointCount} points`);
      }
      for (let d = 0; d < series.dots.length; d++) {
        const dot = series.dots[d]!;
        if (!Number.isInteger(dot.point) || dot.point < -1 || dot.point >= pointCount) {
          fail(`chart[${i}].series[${s}].dots[${d}].point=${dot.point} out of bounds for ${pointCount} points`);
        }
      }
    }
  }
}

/**
 * Verifies every structural invariant of an `OpenUIView` snapshot and throws
 * an `Error` naming the first violation.
 */
export function assertValidView(view: OpenUIView): void {
  assertFiniteNumbers(view.nodes, 'nodes');
  for (const family of TABLE_FAMILIES) assertFiniteNumbers(view[family], family);
  assertNodes(view);
  assertSvgSlices(view.svg);
  assertChartPoints(view.chart);
}
