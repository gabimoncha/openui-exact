// Catches: (spec_1_1) OpenUI Lang 1.1 behavior the 1.0 fixtures miss going
// wrong in the bridge: fence extraction, maths over lists, expression defaults,
// query cycles and query ordering, named prop types; (hostile) a hostile
// program at the 256 KB cap hanging the bridge, overflowing its stack, drawing
// deeper than the Contract levels, or missing the guard wenod reports for it
// (`too-deep` for nesting, `too-large` for size; another error does not count).
//
// Data transcribed from wenod/openui-lang tests/spec_1_1.rs and tests/hostile.rs
// (MIT, ae21983c) into fixtures/upstream/wenod/. Hostile cases each run in their
// own process (src/hostile-case.ts) with a time limit.
import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { MAX_DEPTH } from '../../openui-exact/src/bridge/flatten.ts';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import type { OpenUILibrary } from '../../openui-exact/src/library/types.ts';
import {
  genericLibrary,
  inspectedBridge,
  json,
  nodeOf,
  readJson,
  same,
  str,
  UPSTREAM,
  type Dict,
} from '../src/drive.ts';
import { hostile, type HostileResult } from '../src/hostile-case.ts';
import { ratchetCase } from '../src/ratchet.ts';

type SpecCase = {
  id: string;
  program: string;
  library?: string;
  tools?: Record<string, unknown[]>;
  steps?: Dict[];
  expect: {
    root?: boolean;
    codes?: string[];
    hasCode?: string;
    lacksCode?: string;
    state?: Dict;
    toolCalls?: Dict[];
  };
};
const spec11 = readJson<{ cases: SpecCase[]; libraries: Record<string, Dict> }>(UPSTREAM, 'wenod/spec_1_1.json');
const libraries: Record<string, OpenUILibrary> = Object.fromEntries(
  Object.entries(spec11.libraries).map(([name, spec]) => [name, genericLibrary(spec)]),
);

const settle = async () => {
  for (let k = 0; k < 5; k++) await new Promise((r) => setTimeout(r, 0));
};

async function runSpecCase(c: SpecCase): Promise<string[]> {
  const calls: Dict[] = [];
  const queues = Object.fromEntries(Object.entries(c.tools ?? {}).map(([tool, answers]) => [tool, [...answers]]));
  const tools = async (tool: string, args: Record<string, unknown>) => {
    const queue = queues[tool];
    if (!queue) throw new Error(`tool not found: ${tool}`);
    calls.push({ tool, args: json(args) });
    return json(queue.length > 1 ? queue.shift() : queue[0]);
  };
  const library = c.library ? libraries[c.library]! : fixturesLibrary;
  const { bridge, last } = inspectedBridge(library, tools);
  let view = bridge.view('m', c.program, true);
  await settle();
  const diffs: string[] = [];
  for (const step of c.steps ?? []) {
    const [id, text] = step.type as [string, string];
    const node = nodeOf(view, id);
    if (!node) {
      diffs.push(`nothing rendered for ${id}`);
      break;
    }
    const ack = await bridge.act('m', node.id, 'edit', text);
    if (!ack.ok) diffs.push(`${id} refused: ${ack.error}`);
    await settle();
  }
  view = bridge.view('m', c.program, true);
  const codes = view.errors.map((e) => e.code);
  const state = Object.fromEntries(view.state.map(({ name, value }) => [name, JSON.parse(value) as unknown]));
  const want = c.expect;
  if (want.root && !last('m')?.root) diffs.push(`root: none rendered (errors ${str(codes)})`);
  if (want.codes && !same([...codes].sort(), [...want.codes].sort()))
    diffs.push(`codes: expected ${str(want.codes)}, got ${str(codes)}`);
  if (want.hasCode && !codes.includes(want.hasCode)) diffs.push(`codes: expected ${want.hasCode} in ${str(codes)}`);
  if (want.lacksCode && codes.includes(want.lacksCode)) diffs.push(`codes: ${want.lacksCode} reported: ${str(codes)}`);
  for (const [name, value] of Object.entries(want.state ?? {})) {
    if (!same(value, state[name] ?? null)) diffs.push(`state ${name}: expected ${str(value)}, got ${str(state[name])}`);
  }
  if (want.toolCalls) {
    const deduped = calls.filter((call, k) => k === 0 || !same(call, calls[k - 1]));
    if (!same(want.toolCalls, deduped)) diffs.push(`toolCalls: expected ${str(want.toolCalls)}, got ${str(deduped)}`);
  }
  return diffs;
}

const HOSTILE_CASE = resolve(import.meta.dir, '../src/hostile-case.ts');

function runHostile(id: string, wenodCodes: string[]): string[] {
  const proc = Bun.spawnSync([process.execPath, HOSTILE_CASE, id], {
    stdout: 'pipe',
    stderr: 'pipe',
    // The budget plus process start-up; past it the case cannot pass, so it stops.
    timeout: hostile.budgetMs + 1500,
    env: { ...process.env, OPENUI_TELEMETRY_DISABLED: '1' },
  });
  if (proc.exitCode !== 0 || proc.signalCode) {
    const why = proc.signalCode
      ? `killed by ${proc.signalCode} after the ${hostile.budgetMs} ms budget`
      : `exit ${proc.exitCode}`;
    return [`did not finish: ${why} ${proc.stderr.toString().slice(-300)}`];
  }
  const r = JSON.parse(proc.stdout.toString().trim().split('\n').at(-1)!) as HostileResult;
  const diffs: string[] = [];
  if (r.threw) diffs.push(`threw ${r.threw}`);
  if (r.ms > hostile.budgetMs) diffs.push(`took ${Math.round(r.ms)} ms, budget ${hostile.budgetMs} ms`);
  if (r.maxDepth >= MAX_DEPTH)
    diffs.push(`a node at depth ${r.maxDepth}; the Contract levels stop at ${MAX_DEPTH - 1}`);
  // The guard that matches the case: `too-deep` for nesting, `too-large` for size. Another error does not count.
  for (const code of wenodCodes) {
    if (!r.codes.includes(code)) diffs.push(`no ${code} guard: reported ${JSON.stringify(r.codes)}; ${r.nodes} nodes`);
  }
  return diffs;
}

describe('wenod spec_1_1, through the bridge', () => {
  for (const c of spec11.cases) ratchetCase('wenod-spec_1_1', c.id, () => runSpecCase(c));
});

describe('wenod hostile, through the bridge', () => {
  test('the cap matches hostile.rs', () => expect(hostile.cap).toBe(256 * 1024));
  for (const c of hostile.cases) {
    ratchetCase('wenod-hostile', c.id, () => runHostile(c.id, c.wenodCodes), { timeout: hostile.budgetMs * 3 });
  }
});
