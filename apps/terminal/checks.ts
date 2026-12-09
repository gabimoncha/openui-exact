// The terminal binary's journeys, run by `bun run test -- terminal` after it
// builds target/host-dev/openui-terminal. Each launch is headless: `--drive`
// waits on the screen with `until`, never a fixed time; `--print` and
// `--json` run until no node is `aria-busy`, which the entry holds while the
// reply streams. The status line reads `<name> · streaming · …` while it
// streams and `<name> · <n> chunks · <n> nodes` once it ended. The file's
// name keeps it out of a plain `bun test`.
import { expect, test } from 'bun:test';
import { resolve } from 'node:path';

const BIN = resolve(import.meta.dir, 'target/host-dev/openui-terminal');

function launch(...args: string[]) {
  const proc = Bun.spawnSync([BIN, ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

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

test('dashboard settles under --json', () => {
  const run = launch('/dashboard', '--speed', '20', '--json');
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(JSON.parse(run.out)).toHaveProperty('exit');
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
// press while required fields are empty shows their rule's error.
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
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).toContain('Ada');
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

// A recording that does not exist ends with the worker's reason, not a hang.
test('an unknown recording says why and settles', () => {
  const run = launch('/nope', '--print');
  expect(run.code).toBe(0);
  expect(run.out).toContain('no recording fixtures/streams/nope.jsonl');
});
