// The terminal binary's journeys, run by `bun run test -- terminal` after it
// builds target/host-dev/openui-terminal. Each launch is headless: `--drive`
// waits on the screen with `until`, never a fixed time; `--print` and
// `--json` run until no node is `aria-busy`, which the entry holds while the
// reply streams. The status line reads `<name> · streaming · …` while it
// streams and `<name> · <n> chunks · <n> nodes` once it ended. The file's
// name keeps it out of a plain `bun test`.
import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const BIN = resolve(import.meta.dir, 'target/host-dev/openui-terminal');

function launchWith(env: Record<string, string>, ...args: string[]) {
  const proc = Bun.spawnSync([BIN, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, NO_COLOR: '1', ...env },
  });
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

const launch = (...args: string[]) => launchWith({}, ...args);

// What each recording draws first, and last.
const ENDS = {
  order: ['Order 1042', 'Tray'],
  dashboard: ['Coffee roaster sales', 'Add sales by weekday'],
  form: ['Book a bike repair', 'Request booking'],
  table: ['Open support tickets', 'Priya Shah'],
} as const;

for (const [name, [early, last]] of Object.entries(ENDS)) {
  // Catches a reply that draws only once its stream ends: the first print
  // shows its first words while it still streams and before its last ones.
  test(`${name} renders progressively in --drive`, () => {
    const run = launch(`/${name}`, '--size', '100x60', '--drive', 'until', early, 'print', 'until', 'nodes', 'print');
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    const [first = '', final = ''] = run.out.split(`${name} · `).slice(1);
    expect(first).toStartWith('streaming');
    expect(first).toContain(early);
    expect(first).not.toContain(last);
    expect(final).toContain(last);
  });

  // Catches a --print that writes before the stream ends, or exits non-zero.
  test(`${name} settles under --print`, () => {
    const run = launch('--scenario', name, '--speed', '20', '--print', '--columns', '100');
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(run.out).toContain(early);
    expect(run.out).toContain(last);
    expect(run.out).not.toContain('streaming');
  });
}

// Catches a --json that writes before the stream ends, or a view the binary
// failed to decode: the settled state holds the whole reply and no error.
test('dashboard settles under --json', () => {
  const run = launch('/dashboard', '--speed', '20', '--json');
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  const state = JSON.parse(run.out) as {
    exit: { status: number; reason: string };
    resources: { ui: { message: string; streaming: boolean; errors: unknown[]; nodes: { label: string }[] } };
  };
  expect(state.exit).toMatchObject({ status: 0, reason: 'settled' });
  const { ui } = state.resources;
  expect(ui.message).toBe('dashboard');
  expect(ui.streaming).toBe(false);
  expect(ui.errors).toEqual([]);
  const labels = ui.nodes.map((n) => n.label);
  expect(labels).toContain(ENDS.dashboard[0]);
  expect(labels).toContain(ENDS.dashboard[1]);
});

// Catches a container whose chrome draws nothing: a list item's title and
// description, and an accordion item's question, drawn above its answer.
test('gallery draws list items and accordion questions under --print', () => {
  const run = launch('/gallery', '--speed', '50', '--print', '--columns', '100');
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  for (const words of [
    'Breakfast at the market',
    'Fresh bread and coffee',
    'Fado',
    '• Walking shoes',
    '1. Sunscreen',
    'SPF 50',
    '3. A hat',
    'Is Lisbon walkable?',
    'Do I need cash?',
  ])
    expect(run.out).toContain(words);
});

// Catches a chart that reads every series at the points' index: a donut's
// slices are one series each, so only the first one drew a bar.
test('charts draws a bar for every traffic source under --print', () => {
  const run = launch('/charts', '--speed', '50', '--print', '--columns', '100');
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  for (const value of ['26.4k', '16.5k', '9900', '6600'])
    expect(run.out).toMatch(new RegExp(`(Organic s…|Direct|Social|Referral|Email) +█+ +${value} `));
  expect(run.out.match(/(Referral|Email) +█+ +6600 /g)).toHaveLength(2);
  // The scatter's samples: each x with its own y.
  expect(run.out).toMatch(/8200 +█+ +246 /);
  expect(run.out).toMatch(/13\.8k +█+ +511 /);
});

// order's "Pick B" is `@Set($sel, "b")`, and `$sel` is drawn under it: Tab
// reaches the button, Enter presses it, the worker's bridge runs the action
// and the next view draws "b" in place of "a".
test('order: Tab and Enter run an @Set', () => {
  const run = launch(
    '/order',
    '--speed',
    '20',
    '--size',
    '80x30',
    '--drive',
    'until',
    'nodes',
    'key',
    'Tab',
    'key',
    'Enter',
    'until',
    '│ b ',
    'print',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).not.toContain('│ a ');
});

// form: keys type into the first field, Tab and Enter pick a service, and a
// press while required fields are empty shows their rule's error. The name's
// required rule passes, so "Ada" reached the bridge, not only the field.
test('form: typing, Tab and Enter, and a refused submit', () => {
  const run = launch(
    '/form',
    '--speed',
    '20',
    '--size',
    '90x30',
    '--drive',
    'until',
    'nodes',
    'key',
    'Tab',
    ...['A', 'd', 'a'].flatMap((k) => ['key', k]),
    'key',
    'Tab',
    'key',
    'Tab',
    'key',
    'Enter',
    'until',
    '(•) Tune-up',
    'tap',
    'form:submit',
    'until',
    'This field is required',
    'print',
    'tree',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).toContain('Ada');
  expect(run.out).toContain('form:emailField/error');
  expect(run.out).not.toContain('form:nameField/error');
});

// rename: "Use the default" is `@Set($title, "Atlas")` and "Clear" is
// `@Set($title, "")`. Catches a field that keeps showing what was typed
// after the bridge's value changed under it.
for (const [button, shown] of [
  ['rename:useDefault', 'Atlas'],
  ['rename:clear', 'A short name'],
] as const)
  test(`rename: ${button} replaces typed text`, () => {
    const run = launch(
      '/rename',
      '--speed',
      '20',
      '--size',
      '80x12',
      '--drive',
      'until',
      'nodes',
      'key',
      'Tab',
      ...['A', 'd', 'a'].flatMap((k) => ['key', k]),
      'until',
      'Ada',
      'tap',
      button,
      'until',
      shown,
      'print',
    );
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(run.out).not.toContain('Ada');
  });

// table: a tab shows only its own rows, its first one under the header's rule.
test('table: a tab press shows that tab', () => {
  const run = launch(
    '/table',
    '--speed',
    '20',
    '--size',
    '100x30',
    '--drive',
    'until',
    'nodes',
    'tap',
    'table:statusTabs/tab-3',
    'until',
    '─\n SUP-1036',
    'print',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).not.toContain('SUP-1039');
});

// A recording that does not exist ends with the worker's reason and a
// failed exit, not a hang or a success.
test('an unknown recording says why and fails', () => {
  const run = launch('/nope', '--print');
  expect(run.code).toBe(1);
  expect(run.out).toContain('no recording fixtures/streams/nope.jsonl');
  expect(run.err).toContain('no recording fixtures/streams/nope.jsonl');
});

// Exact reads any `--name` as a query flag that takes the next word, so
// these reached the worker as a speed of "--json" or a recording named
// "--print", and a bad speed played at 1x.
for (const args of [
  ['--speed', 'Infinity', '--print'],
  ['--speed', '0', '--print'],
  ['--speed', '--json'],
  ['--scenario', '--print'],
])
  test(`${args.join(' ')} is refused`, () => {
    const run = launch('/order', ...args);
    expect(run.code).toBe(2);
    expect(run.err).toContain(args[0]!);
    expect(run.out).toBe('');
  });

// A worker that ends after the reply settled (here a stand-in for Bun that
// stops the real worker after its last view) shows why under the reply it
// drew, a press after it is no crash, and the binary exits non-zero.
test('a worker that stops after the reply settles shows why', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  const bun = resolve(dir, 'bun');
  await Bun.write(
    bun,
    `#!${process.execPath}
const child = Bun.spawn([process.execPath, ...process.argv.slice(2)], { stdin: 'inherit', stdout: 'pipe', stderr: 'inherit' });
const decoder = new TextDecoder();
let buffered = '';
for await (const bytes of child.stdout) {
  buffered += decoder.decode(bytes, { stream: true });
  let at;
  while ((at = buffered.indexOf('\\n')) >= 0) {
    const line = buffered.slice(0, at + 1);
    buffered = buffered.slice(at + 1);
    await Bun.write(Bun.stdout, line);
    if (line.includes('"streaming":false')) {
      child.kill();
      process.stderr.write('the stand-in stopped the worker\\n');
      process.exit(3);
    }
  }
}
`,
  );
  chmodSync(bun, 0o755);
  const run = launchWith(
    { BUN: bun },
    '/order',
    '--speed',
    '20',
    '--size',
    '80x30',
    '--drive',
    'until',
    'the stand-in stopped the worker',
    'key',
    'Tab',
    'key',
    'Enter',
    'print',
  );
  expect(run.code).toBe(1);
  expect(run.out).toContain('Order 1042');
  expect(run.out).toContain('runtime error: the stand-in stopped the worker');
  expect(run.err).toContain('the stand-in stopped the worker');
});

// Catches a worker that decodes each read of stdin on its own: a character
// split across two reads became two replacement characters.
test('the worker keeps a character split across two reads', async () => {
  const worker = Bun.spawn([process.execPath, resolve(import.meta.dir, 'worker.ts'), 'rename', '1000'], {
    stdin: 'pipe',
    stdout: 'pipe',
    env: { ...process.env, OPENUI_TELEMETRY_DISABLED: '1' },
  });
  const lines = (async function* () {
    const decoder = new TextDecoder();
    let buffered = '';
    for await (const bytes of worker.stdout) {
      buffered += decoder.decode(bytes, { stream: true });
      let at: number;
      while ((at = buffered.indexOf('\n')) >= 0) {
        yield JSON.parse(buffered.slice(0, at)) as { streaming: boolean; form: { node: string; value: string }[] };
        buffered = buffered.slice(at + 1);
      }
    }
  })();
  let view = (await lines.next()).value!;
  while (view.streaming) view = (await lines.next()).value!;
  const bytes = new TextEncoder().encode(
    `${JSON.stringify({ id: view.form[0]!.node, kind: 'edit', value: 'José' })}\n`,
  );
  const split = bytes.indexOf(0xc3) + 1;
  worker.stdin.write(bytes.slice(0, split));
  await worker.stdin.flush();
  // Two reads only if the worker reads the first half before the second
  // arrives; with one read the test still passes, so it cannot flake red.
  await Bun.sleep(50);
  worker.stdin.write(bytes.slice(split));
  await worker.stdin.flush();
  view = (await lines.next()).value!;
  await worker.stdin.end();
  expect(view.form[0]!.value).toBe('José');
  expect(await worker.exited).toBe(0);
});
