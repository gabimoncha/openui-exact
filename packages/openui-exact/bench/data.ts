// Table and Chart cost while rows stream in, through the public bridge only.
//
//   bun packages/openui-exact/bench/data.ts
//
// For a Table and a bar Chart of N rows: the last 60 rows arrive one per
// chunk, and each chunk's `flattenMs` (the adapters and the node table) and
// whole `view` time are measured; the first 10 chunks warm up. Prints p50 and
// p95 per chunk.
import { createOpenUIBridge, defaultLibrary } from '../src/index.ts';

const quantile = (xs: number[], q: number) => xs.toSorted((a, b) => a - b)[Math.floor((xs.length - 1) * q)] ?? 0;
const ms = (v: number) => v.toFixed(3);

const STREAMED = 60;
const WARM = 10;

const tableRow = (i: number) =>
  `["item ${i}", ${i % 97}, ${(i * 7) % 13}.5, Badge("${i % 3 ? 'ok' : 'low'}", "${i % 3 ? 'success' : 'warning'}")]`;
const chartRow = (i: number) => `{day: "d${i}", sales: ${i % 97}, cost: ${(i * 7) % 61}}`;

const cases = {
  Table: {
    head: 'root = Col([t])\nt = Table(["Item", "Qty", "Price", "Status"], rows)\nrows = [',
    row: tableRow,
  },
  Chart: { head: 'root = Col([c])\nc = Chart("bar", rows, "day", ["sales", "cost"])\nrows = [', row: chartRow },
};

for (const n of [1000, 5000])
  for (const [name, { head, row }] of Object.entries(cases)) {
    const bridge = createOpenUIBridge({ library: defaultLibrary, now: () => performance.now() });
    let text = head + Array.from({ length: n - STREAMED }, (_, i) => `${row(i)}, `).join('');
    bridge.view('b', text, false);
    const flatten: number[] = [];
    const total: number[] = [];
    for (let i = n - STREAMED; i < n; i++) {
      text += `${row(i)}, `;
      const t0 = performance.now();
      const view = bridge.view('b', text, false);
      const t1 = performance.now();
      if (i - (n - STREAMED) < WARM) continue;
      flatten.push(view.perf.flattenMs);
      total.push(t1 - t0);
    }
    console.log(
      `${name}, ${n} rows, one row per chunk: flatten p50 ${ms(quantile(flatten, 0.5))} ms, p95 ${ms(quantile(flatten, 0.95))} ms; whole view p50 ${ms(quantile(total, 0.5))} ms, p95 ${ms(quantile(total, 0.95))} ms`,
    );
  }
