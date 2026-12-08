// Flatten cost on large pages, through the public bridge only.
//
//   bun packages/openui-exact/bench/flatten.ts
//
// For each page: the median `perf.flattenMs` of a first render (a new bridge
// each run), and while one more statement streams in one character at a time,
// the adapter calls and the median `flattenMs` per chunk.
import { createOpenUIBridge, fixturesLibrary, type OpenUILibrary } from '../src/index.ts';

const RUNS = 101;
const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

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
