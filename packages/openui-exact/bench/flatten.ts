// Flatten cost on large pages, through the public bridge only.
//
//   bun packages/openui-exact/bench/flatten.ts
//
// For each page: the median `perf.flattenMs` of a first render (a new bridge
// each run), and while one more statement streams in one character at a time,
// the adapter calls and the median `flattenMs` per chunk. Then a 10 KB
// default-library page with `@Each` cards, streamed in 16-character chunks:
// the p50 and p95 of parse + evaluate + flatten per chunk (budget: p95 under 2 ms).
import { createOpenUIBridge, defaultLibrary, fixturesLibrary, type OpenUILibrary } from '../src/index.ts';

const RUNS = 101;
const quantile = (xs: number[], q: number) => xs.toSorted((a, b) => a - b)[Math.floor((xs.length - 1) * q)] ?? 0;
const median = (xs: number[]) => quantile(xs, 0.5);

let calls = 0;
const counted: OpenUILibrary = {
  ...fixturesLibrary,
  adapters: Object.fromEntries(
    Object.entries(fixturesLibrary.adapters).map(([name, adapter]) => [
      name,
      { ...adapter, adapt: (ctx: Parameters<typeof adapter.adapt>[0]) => (calls++, adapter.adapt(ctx)) },
    ]),
  ),
};
const options = { library: counted, now: () => performance.now() };

const ids = (n: number, name: (i: number) => string) => Array.from({ length: n }, (_, i) => name(i)).join(', ');
const pages: Record<string, string> = {
  '2000 distinct Text rows': `root = Stack([${ids(2000, (i) => `t${i}`)}, tail])\n${Array.from({ length: 2000 }, (_, i) => `t${i} = Text("row ${i}")`).join('\n')}\n`,
  '2000 repeats of one Text': `root = Stack([${ids(2000, () => 't')}, tail])\nt = Text("row")\n`,
};

for (const [name, page] of Object.entries(pages)) {
  const first: number[] = [];
  for (let run = 0; run < RUNS; run++) first.push(createOpenUIBridge(options).view('b', page, true).perf.flattenMs);

  const bridge = createOpenUIBridge(options);
  bridge.view('b', page, false);
  const tail = `${page}tail = Text("${'x'.repeat(40)}")\n`;
  const perChunk: number[] = [];
  calls = 0;
  for (let at = page.length + 1; at <= tail.length; at++)
    perChunk.push(bridge.view('b', tail.slice(0, at), false).perf.flattenMs);
  const chunks = tail.length - page.length;
  console.log(
    `${name}: first render flatten ${median(first).toFixed(3)} ms; per chunk ${(calls / chunks).toFixed(1)} adapter calls, flatten ${median(perChunk).toFixed(3)} ms`,
  );
}

// A dashboard as a model writes one: cards drawn by @Each over a data list that streams in last.
const desks = Array.from(
  { length: 215 },
  (_, i) => `{name: "Desk ${i}", count: ${(i * 37) % 97}, color: "${['info', 'success', 'warning'][i % 3]}"}`,
);
const dashboard = `root = Col([Title("Stories by desk", "lg"), Grid(@Each(desks, "d", Card([Title(d.name, "md"), Badge(d.count + " published", d.color)], "outline", 2)), 3, 180, 3)])\ndesks = [${desks.join(', ')}]\n`;
const CHUNK = 16;
const totals: number[] = [];
for (let run = 0; run < 5; run++) {
  const bridge = createOpenUIBridge({ library: defaultLibrary, now: () => performance.now() });
  for (let at = CHUNK; at < dashboard.length + CHUNK; at += CHUNK) {
    const { perf } = bridge.view('d', dashboard.slice(0, at), at >= dashboard.length);
    totals.push(perf.parseMs + perf.evalMs + perf.flattenMs);
  }
}
console.log(
  `default library @Each dashboard (${(dashboard.length / 1024).toFixed(1)} KB, ${CHUNK}-char chunks): parse + eval + flatten per chunk p50 ${quantile(totals, 0.5).toFixed(3)} ms, p95 ${quantile(totals, 0.95).toFixed(3)} ms`,
);
