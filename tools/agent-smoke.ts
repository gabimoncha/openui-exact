// Follows docs/agents/ on the web host end to end: start the demo, drive a
// stream with Exact's agent, and read what an agent reads. Exits 1 when a step
// fails.
//
//   bun run agent:smoke
//
// 1. Check that Exact's driver has a browser, as tools/test.ts does.
// 2. Start `bun run dev` and wait for its ready line. dev holds the heavy lock
//    until its first web build is served.
// 3. `agent web --url <dev url> --json`: tap Stream, wait with `clock until`
//    for a mid-stream state and for the stream's end (no sleep), then read
//    `tree`, `perf`, `state ui.perf`, `state ui.errors`, and save a screenshot
//    to a temp folder.
// 4. Fail on a failed op, an error in `ui.errors`, a retired bridge node, a
//    streamed testId missing from the tree, or an empty screenshot.
// 5. Stop dev, whatever happened.
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DEMO, ROOT } from './exact.ts';
import { ensureExact } from './pin-exact.ts';

/** testIds of fixtures/streams/order.jsonl that the finished first reply draws. */
const EXPECTED = ['demo-1:header', 'demo-1:order', 'demo-1:pick', 'demo-1:save', 'demo-1:details', 'demo-1:items'];
const WITHIN_MS = 30_000;

const exact = ensureExact();
const env = { ...process.env, EXACT: exact, OPENUI_TELEMETRY_DISABLED: '1' };

console.log('== the test browser');
const check = Bun.spawnSync(
  [process.execPath, resolve(exact, 'scripts/exact.mjs'), 'setup', '--check', '--platform', 'web'],
  {
    cwd: DEMO,
    env,
    stderr: 'pipe',
  },
);
if (/^(needed|MISSING)\s+Chrome/m.test(check.stdout.toString() + check.stderr.toString())) {
  console.error(
    'agent:smoke failed: Exact names no browser to drive. Run `bun run setup:web --browser`, or set CHROME to a Chrome or Chromium binary.',
  );
  process.exit(1);
}
console.log('ok');

console.log('== bun run dev');
const dev = Bun.spawn([process.execPath, 'tools/dev.ts'], { cwd: ROOT, env, stdout: 'pipe', stderr: 'inherit' });
let code = 1;
try {
  const url = await readyUrl(dev.stdout);
  console.log(`ready: ${url}`);
  code = await drive(url);
} catch (error) {
  console.error(`agent:smoke failed: ${(error as Error).message}`);
} finally {
  dev.kill('SIGTERM');
  await dev.exited;
}
process.exit(code);

/** Reads dev's output until its ready line, then keeps draining it. */
async function readyUrl(stdout: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let seen = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`bun run dev exited before its ready line:\n${seen.slice(-2000)}`);
    seen += decoder.decode(value, { stream: true });
    const url = /openui-exact dev ready: (\S+)/.exec(seen)?.[1];
    if (url) {
      void (async () => {
        while (!(await reader.read()).done);
      })();
      return url;
    }
  }
}

async function drive(url: string): Promise<number> {
  const shot = resolve(mkdtempSync(resolve(tmpdir(), 'openui-exact-smoke-')), 'final.png');
  const ops = [
    'tap demo-stream',
    `clock until state ui.nodes.3.id == "root/details" within ${WITHIN_MS}`,
    'state ui.streaming',
    `clock until state ui.streaming == false within ${WITHIN_MS}`,
    'tree',
    'perf',
    'state ui.perf',
    'state ui.errors',
    `screenshot ${shot}`,
  ];
  console.log(`== agent web --url ${url} --json`);
  const agent = Bun.spawn([process.execPath, 'exact.mjs', 'agent', 'web', '--url', url, '--json', ...ops], {
    cwd: DEMO,
    env,
    stdout: 'pipe',
    stderr: 'inherit',
  });
  const out = await new Response(agent.stdout).text();
  const exit = await agent.exited;
  // One JSON reply per op, in order; `state` prints a bare value such as `true`.
  const replies = out
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as unknown);
  for (const [i, reply] of replies.entries()) console.log(`${ops[i] ?? '?'} -> ${JSON.stringify(reply).slice(0, 300)}`);
  if (exit !== 0) throw new Error(`agent web exited with ${exit}`);
  if (replies.length !== ops.length) throw new Error(`agent web answered ${replies.length} of ${ops.length} ops`);

  const at = (op: string) => replies[ops.findIndex((o) => o.startsWith(op))];
  const midStream = at('state ui.streaming');
  if (midStream !== true) throw new Error(`ui.streaming read ${JSON.stringify(midStream)} mid-stream, not true`);
  const errors = at('state ui.errors');
  if (!Array.isArray(errors) || errors.length > 0) throw new Error(`ui.errors is not []: ${JSON.stringify(errors)}`);
  const perf = at('state ui.perf') as { retired?: unknown } | undefined;
  if (perf?.retired !== 0) throw new Error(`ui.perf.retired is not 0: ${JSON.stringify(perf)}`);
  const tree = JSON.stringify(at('tree'));
  const missing = EXPECTED.filter((id) => !tree.includes(`"testId":"${id}"`));
  if (missing.length > 0) throw new Error(`the tree lacks ${missing.join(', ')}`);
  const size = existsSync(shot) ? statSync(shot).size : 0;
  if (size === 0) throw new Error(`no screenshot at ${shot}`);
  console.log(
    `agent:smoke ok: ${EXPECTED.length} testIds in the tree, ui.errors [], ui.perf.retired 0, screenshot ${shot} (${size} bytes)`,
  );
  return 0;
}
