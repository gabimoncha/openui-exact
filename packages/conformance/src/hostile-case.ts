// Runs one case of fixtures/upstream/wenod/hostile.json through the bridge, in
// its own process so a hang or a crash cannot take the test run with it.
//
//   bun packages/conformance/src/hostile-case.ts <case id>
//
// Prints one JSON line: { ms, threw, codes, nodes, maxDepth }.
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import { createOpenUIBridge } from '../../openui-exact/src/bridge/bridge.ts';
import { readJson, UPSTREAM } from './drive.ts';

export type HostileCase = {
  id: string;
  kind: 'fill' | 'repeat' | 'chain' | 'doubling' | 'fanout';
  head?: string;
  unit?: string;
  tail?: string;
  end?: string;
  before?: string;
  after?: string;
  count?: 'cap/4' | 'cap-40';
  levels?: number;
  items?: number;
  chunk?: number;
  wenodCodes: string[];
};
export type HostileFile = { cap: number; budgetMs: number; cases: HostileCase[] };
export type HostileResult = { ms: number; threw: string; codes: string[]; nodes: number; maxDepth: number };

export const hostile = readJson<HostileFile>(UPSTREAM, 'wenod/hostile.json');

/** The program a case describes, as hostile.rs builds it. */
export function program(c: HostileCase, cap: number): string {
  switch (c.kind) {
    case 'fill': {
      const n = Math.floor((cap - c.head!.length) / (c.unit!.length + c.tail!.length));
      return `${c.head}${c.unit!.repeat(n)}x${c.tail!.repeat(n)}${c.end}`;
    }
    case 'repeat': {
      const n = c.count === 'cap/4' ? Math.floor(cap / 4) : cap - 40;
      return `${c.before}${c.unit!.repeat(n)}${c.after}`;
    }
    case 'chain': {
      let text = 'root = Stack([s0])\n';
      let i = 0;
      while (text.length < cap - 40) {
        text += `s${i} = Stack([s${i + 1}])\n`;
        i += 1;
      }
      return `${text}s${i} = Text("end")`;
    }
    case 'doubling': {
      let text = 'root = Stack([s0])\n';
      for (let i = 0; i < c.levels!; i++) text += `s${i} = Stack([s${i + 1}, s${i + 1}])\n`;
      return `${text}s${c.levels} = Text("leaf")`;
    }
    case 'fanout': {
      const items = Array.from({ length: c.items! }, (_, i) => i).join(', ');
      return `root = Stack(@Each(xs, "a", Stack(@Each(xs, "b", Stack(@Each(xs, "c", Text("x")))))))\nxs = [${items}]`;
    }
  }
}

if (import.meta.main) {
  const c = hostile.cases.find((x) => x.id === process.argv[2]);
  if (!c) throw new Error(`no hostile case ${process.argv[2]}`);
  const text = program(c, hostile.cap);
  const bridge = createOpenUIBridge({ library: fixturesLibrary });
  const result: HostileResult = { ms: 0, threw: '', codes: [], nodes: 0, maxDepth: 0 };
  const t0 = performance.now();
  try {
    if (c.chunk) for (let at = c.chunk; at < text.length; at += c.chunk) bridge.view('m', text.slice(0, at), false);
    const view = bridge.view('m', text, true);
    result.codes = view.errors.map((e) => e.code);
    result.nodes = view.nodes.length;
    result.maxDepth = Math.max(0, ...view.nodes.map((n) => n.depth));
  } catch (error) {
    result.threw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
  result.ms = performance.now() - t0;
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
