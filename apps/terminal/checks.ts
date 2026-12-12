// The terminal binary's journeys, run by `bun run test -- terminal` after it
// builds target/host-dev/openui-terminal. Each launch is headless: `--drive`
// waits on the screen with `until`, never a fixed time; `--print` and
// `--json` run until no node is `aria-busy`, which the entry holds while the
// reply streams. The status line reads `<name> · streaming · …` while it
// streams and `<name> · <n> chunks · <n> nodes` once it ended. The file's
// name keeps it out of a plain `bun test`.
import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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

test('race: pausing and choosing fresh tires updates the projected winner', () => {
  const run = launch(
    '/race',
    '--speed',
    '50',
    '--size',
    '100x48',
    '--drive',
    'until',
    'nodes',
    'tap',
    'race:play',
    'until',
    'Resume',
    'tap',
    'race:strategy/option-1',
    'until',
    'Projected to win',
    'print',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).toContain('+0.4 s');
});

test('orbit: selecting the radio by keyboard runs its action and redirects power', () => {
  const run = launch(
    '/orbit',
    '--speed',
    '50',
    '--size',
    '100x48',
    '--drive',
    'until',
    'nodes',
    'key',
    'Tab',
    'key',
    'Tab',
    'key',
    'Tab',
    'key',
    'Enter',
    'until',
    'Deep space link',
    'tap',
    'orbit:controls.1',
    'until',
    '15 W spare',
    'print',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).toContain('Deep space link · 30 W');
});

test('airport: picking a marker after zoom keeps the map interactive', () => {
  const run = launch(
    '/airport',
    '--speed',
    '50',
    '--size',
    '100x52',
    '--drive',
    'until',
    'nodes',
    'key',
    'Tab',
    'key',
    'Enter',
    'until',
    '[ Fit ]',
    'tap',
    'airport:trip/marker-2',
    'until',
    'JFK · Be there by 6:00 pm',
    'print',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).toContain('(•) JFK');
  expect(run.out).toContain('●JFK');
});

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

// Catches a fullscreen reply taller than the terminal that no key or wheel
// could scroll: at 80x24 dashboard's last button sits below the screen until
// Page Down or the wheel brings it up, and the status line stays on top.
test('dashboard scrolls at 80x24 with Page Down and the wheel', () => {
  const last = ENDS.dashboard[1];
  for (const scroll of [
    ['key', 'PageDown', 'key', 'PageDown'],
    ['wheel', 'reply', '40'],
  ]) {
    const run = launch(
      '/dashboard',
      '--speed',
      '20',
      '--drive',
      'until',
      'nodes',
      'print',
      ...scroll,
      'until',
      last,
      'print',
    );
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    const [first = '', scrolled = ''] = run.out.split('dashboard · ').slice(1);
    expect(first).toContain(ENDS.dashboard[0]);
    expect(first).not.toContain(last);
    expect(scrolled).toContain(last);
    expect(scrolled).not.toContain(ENDS.dashboard[0]);
  }
});

// Catches a press whose event left no trace on the screen: order's Save is
// `@ToAssistant("Save order")`, which the line under the status confirms.
test('order: Save shows what it sent', () => {
  const run = launch(
    '/order',
    '--speed',
    '20',
    '--drive',
    'until',
    'nodes',
    'tap',
    'order:save',
    'until',
    'Sent: ',
    'print',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).toContain('Sent: Save order');
});

// Catches Markdown drawn as one line with its marks, and a Divider or Spacer
// drawn as its component's name: gallery's heading, bullets and quote each
// take their own line, and its Divider is a rule.
test('gallery draws Markdown line by line, a Divider as a rule, a Spacer as space', () => {
  const run = launch('/gallery', '--speed', '50', '--print', '--columns', '100');
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  expect(run.out).toMatch(/^ Day trips *$/m);
  expect(run.out).toMatch(/^ • Sintra: palaces in the fog *$/m);
  expect(run.out).toMatch(/^ • Cascais: beaches and cliffs *$/m);
  expect(run.out).toMatch(/^ │ Book Pena Palace for 9 AM\. *$/m);
  expect(run.out).not.toContain('**');
  expect(run.out).toMatch(/^ ─{90,} *$/m);
  expect(run.out).not.toContain('Divider');
  expect(run.out).not.toContain('Spacer');
});

// Catches accordion items drawn always open with no way to close them:
// gallery's first item starts open and its second closed, and each toggle
// flips one.
test('gallery: an accordion item opens and closes', () => {
  const run = launch(
    '/gallery',
    '--speed',
    '50',
    '--size',
    '100x40',
    '--drive',
    'until',
    'nodes',
    'print',
    'tap',
    'gallery:faq.2/toggle',
    'until',
    'Cards work almost everywhere',
    'tap',
    'gallery:faq.0/toggle',
    'until',
    '▸ Is Lisbon walkable?',
    'print',
  );
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  const [first = '', flipped = ''] = run.out.split('gallery · ').slice(1);
  expect(first).toContain('▾ Is Lisbon walkable?');
  expect(first).toContain('take the trams up');
  expect(first).toContain('▸ Do I need cash?');
  expect(first).not.toContain('Cards work almost everywhere');
  expect(flipped).toContain('▾ Do I need cash?');
  expect(flipped).toContain('Cards work almost everywhere');
  expect(flipped).not.toContain('take the trams up');
});

// Catches --help and --list reaching Exact as a location or a query flag.
test('--help prints the usage and --list the recordings', () => {
  for (const flag of ['--help', '-h']) {
    const run = launch(flag);
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    for (const word of ['--scenario', '--speed', '--list', '--print', '--json', '--drive', 'Page Down'])
      expect(run.out).toContain(word);
  }
  const run = launch('--list');
  expect(run.err).toBe('');
  expect(run.code).toBe(0);
  const names = readdirSync(resolve(import.meta.dir, '../../fixtures/streams'))
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => f.slice(0, -'.jsonl'.length))
    .sort();
  expect(run.out.trim().split('\n')).toEqual(names);
});

// A recording that does not exist ends with the worker's reason and a
// failed exit in both --print and --json, not a hang or a success.
test('an unknown recording says why and fails', () => {
  const run = launch('/nope', '--print');
  expect(run.code).toBe(1);
  expect(run.out).toContain('no recording fixtures/streams/nope.jsonl');
  expect(run.err).toContain('no recording fixtures/streams/nope.jsonl');

  const jsonRun = launch('/nope', '--json');
  expect(jsonRun.code).toBe(1);
  expect(jsonRun.err).toContain('no recording fixtures/streams/nope.jsonl');
  const state = JSON.parse(jsonRun.out) as {
    exit: { status: number; reason: string; head: number | null };
    resources: { ui: { errors: { code: string; message: string }[] } };
  };
  expect(state.exit).toMatchObject({ status: 1, reason: 'settled', head: 503 });
  expect(state.resources.ui.errors[0]?.code).toBe('worker');
  expect(state.resources.ui.errors[0]?.message).toContain('no recording fixtures/streams/nope.jsonl');
});

// Exact reads any `--name` as a query flag that takes the next word, so
// these reached the worker as a speed of "--json" or a recording named
// "--print", and a bad speed played at 1x.
for (const args of [
  ['--speed', 'Infinity', '--print'],
  ['--speed', '0', '--print'],
  ['--speed', '2.', '--print'],
  ['--speed', '9'.repeat(400), '--print'],
  ['--speed', '--json'],
  ['--scenario', '--print'],
])
  test(`${args.join(' ')} is refused`, () => {
    const run = launch('/order', ...args);
    expect(run.code).toBe(2);
    expect(run.err).toContain(args[0]!);
    expect(run.out).toBe('');
  });

// Catches speed validation drift between Rust and Bun.
for (const bad of ['2.', '9'.repeat(400), '0', 'Infinity'])
  test(`worker.ts refuses speed ${bad.length > 12 ? `${bad.slice(0, 6)}…` : bad}`, () => {
    const proc = Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'worker.ts'), 'order', bad], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, OPENUI_TELEMETRY_DISABLED: '1' },
    });
    expect(proc.exitCode).toBe(1);
    expect(proc.stderr.toString()).toContain('--speed');
  });

// Catches a scatter chart reading cell 1 for every series: series 2's values
// (83 and 57) were blank while its bars drew.
test('scatter draws values for every series', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  try {
    const bun = resolve(dir, 'bun');
    const pkgIndex = resolve(import.meta.dir, '../../packages/openui-exact/src/index.ts');
    const libs = resolve(import.meta.dir, '../../packages/openui-exact/src/library/libraries.ts');
    await Bun.write(
      bun,
      `#!${process.execPath}
import { createOpenUIBridge } from ${JSON.stringify(pkgIndex)};
import { findLibrary } from ${JSON.stringify(libs)};
const bridge = createOpenUIBridge({ library: findLibrary('openui-exact@0.1.0')! });
const prog = 'root = Chart("scatter", [{x: 1, a: 12, b: 83}, {x: 2, a: 34, b: 57}], "x", ["a", "b"])\\n';
process.stdout.write(JSON.stringify(bridge.view('scatter', prog, true)) + '\\n');
for await (const _ of Bun.stdin.stream()) {}
`,
    );
    chmodSync(bun, 0o755);
    const run = launchWith({ BUN: bun }, '/order', '--print', '--columns', '80');
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    for (const value of ['12', '34', '83', '57']) expect(run.out).toContain(value);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches terminal Markdown removing literal stars from arithmetic, globs or
// inline code, or treating a leading `#hashtag` as a heading.
test('terminal Markdown preserves stars, globs, code and hashtags', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  try {
    const bun = resolve(dir, 'bun');
    const pkgIndex = resolve(import.meta.dir, '../../packages/openui-exact/src/index.ts');
    const libs = resolve(import.meta.dir, '../../packages/openui-exact/src/library/libraries.ts');
    await Bun.write(
      bun,
      `#!${process.execPath}
import { createOpenUIBridge } from ${JSON.stringify(pkgIndex)};
import { findLibrary } from ${JSON.stringify(libs)};
const bridge = createOpenUIBridge({ library: findLibrary('openui-exact@0.1.0')! });
const prog = 'root = Col([m, t])\\nm = Markdown("## *Day* trips\\\\n\\\\n#travel tips\\\\n\\\\nUse 2 * 3 * 4, *.ts, \`a * b\` and *Belém*.")\\nt = Text("5 * 3 and *Belém*")\\n';
process.stdout.write(JSON.stringify(bridge.view('md', prog, true)) + '\\n');
for await (const _ of Bun.stdin.stream()) {}
`,
    );
    chmodSync(bun, 0o755);
    const run = launchWith({ BUN: bun }, '/order', '--print', '--columns', '100');
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(run.out).toMatch(/^ Day trips *$/m);
    expect(run.out).toMatch(/^ #travel tips *$/m);
    expect(run.out).toContain('Use 2 * 3 * 4, *.ts, a * b and Belém.');
    expect(run.out).toContain('5 * 3 and Belém');
    expect(run.out).not.toContain('*Belém*');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches a worker that dies mid-line: the truncated JSON must not replace the
// last valid view or hide the runtime error behind a decode failure.
test('a worker that dies mid-line keeps the last view and shows the error', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  try {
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
    if (line.includes('Order 1042')) {
      await Bun.write(Bun.stdout, '{"message":"order","streaming":false');
      child.kill();
      process.stderr.write('died mid-line\\n');
      process.exit(3);
    }
  }
}
`,
    );
    chmodSync(bun, 0o755);
    const run = launchWith({ BUN: bun }, '/order', '--speed', '20', '--print', '--columns', '80');
    expect(run.code).toBe(1);
    expect(run.out).toContain('Order 1042');
    expect(run.out).toContain('runtime error: died mid-line');
    expect(run.out).not.toContain('streaming');
    expect(run.err).toContain('died mid-line');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches fast typing losing characters when a keystroke arrives after the
// worker published a reply and before the host read it, and proves the full
// string reaches the bridge (not just the local draft).
test('fast typing under delayed worker replies keeps every character in the bridge', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  try {
    const bun = resolve(dir, 'bun');
    const saved = resolve(dir, 'saved.txt');
    await Bun.write(
      bun,
      `#!${process.execPath}
import { writeFileSync } from 'node:fs';
const child = Bun.spawn([process.execPath, ...process.argv.slice(2)], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
const kinds: string[] = [];
(async () => {
  const dec = new TextDecoder();
  let buf = '';
  for await (const bytes of Bun.stdin.stream()) {
    buf += dec.decode(bytes, { stream: true });
    let at;
    while ((at = buf.indexOf('\\n')) >= 0) {
      const line = buf.slice(0, at);
      buf = buf.slice(at + 1);
      if (line.trim()) kinds.push((JSON.parse(line) as { kind: string }).kind);
    }
    child.stdin.write(bytes);
    await child.stdin.flush();
  }
  await child.stdin.end();
})();
const decoder = new TextDecoder();
let buffered = '';
let settled = false;
for await (const bytes of child.stdout) {
  buffered += decoder.decode(bytes, { stream: true });
  let at;
  while ((at = buffered.indexOf('\\n')) >= 0) {
    const line = buffered.slice(0, at + 1);
    buffered = buffered.slice(at + 1);
    if (settled) {
      await Bun.sleep(25);
      const kind = kinds.shift();
      if (kind === 'edit') {
        const parsed = JSON.parse(line) as { form?: { value?: string }[] };
        writeFileSync(${JSON.stringify(saved)}, parsed.form?.[0]?.value ?? '');
      }
    } else if (line.includes('"streaming":false')) {
      settled = true;
    }
    await Bun.write(Bun.stdout, line);
  }
}
`,
    );
    chmodSync(bun, 0o755);
    const typed = 'Ada Lovelace';
    for (let attempt = 0; attempt < 3; attempt++) {
      const run = launchWith(
        { BUN: bun },
        '/rename',
        '--speed',
        '50',
        '--size',
        '80x12',
        '--drive',
        'until',
        'nodes',
        'key',
        'Tab',
        ...Array.from(typed).flatMap((k) => ['key', k === ' ' ? 'Space' : k]),
        'until',
        typed,
        'tap',
        'rename:useDefault',
        'until',
        'Atlas',
        'print',
      );
      expect(run.err).toBe('');
      expect(run.code).toBe(0);
      expect(readFileSync(saved, 'utf8')).toBe(typed);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A worker that ends after the reply settled (here a stand-in for Bun that
// stops the real worker after its last view) shows why under the reply it
// drew, a press after it is no crash, and the binary exits non-zero.
test('a worker that stops after the reply settles shows why', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  try {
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
  const id = view.form[0]!.node;
  const first = new TextEncoder().encode(`${JSON.stringify({ id, kind: 'edit', value: 'probe' })}\n`);
  const second = new TextEncoder().encode(`${JSON.stringify({ id, kind: 'edit', value: 'José' })}\n`);
  const split = second.indexOf(0xc3) + 1;
  // Send action 1 plus the first byte of `é` together, then wait for action
  // 1's stdout reply: receiving it proves the worker already decoded chunk 1
  // in a separate read before the second byte is written.
  const chunk1 = new Uint8Array(first.length + split);
  chunk1.set(first, 0);
  chunk1.set(second.slice(0, split), first.length);
  worker.stdin.write(chunk1);
  await worker.stdin.flush();
  view = (await lines.next()).value!;
  expect(view.form[0]!.value).toBe('probe');
  worker.stdin.write(second.slice(split));
  await worker.stdin.flush();
  view = (await lines.next()).value!;
  await worker.stdin.end();
  expect(view.form[0]!.value).toBe('José');
  expect(await worker.exited).toBe(0);
});

const normalizeFrame = (out: string) =>
  out
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n');

const readSnapshot = (name: string) => readFileSync(resolve(import.meta.dir, 'snapshots', `${name}.txt`), 'utf8');

// Catches layout, wrapping, border, or spacing regressions in settled ASCII frames.
for (const name of ['travel', 'order', 'form'] as const) {
  test(`${name} matches its 100-column golden ASCII frame`, () => {
    const run = launch(`/${name}`, '--speed', '100', '--print', '--columns', '100');
    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(normalizeFrame(run.out)).toBe(readSnapshot(name));
  });
}

// Catches terminal form control regressions across Checkbox, Select, DatePicker
// and TextArea: verifies both the settled 100-column golden ASCII frame and
// interactive state round-trips through the bridge.
test('Checkbox, Select, DatePicker and TextArea match golden frame and interact cleanly', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  try {
    const bun = resolve(dir, 'bun');
    const pkgIndex = resolve(import.meta.dir, '../../packages/openui-exact/src/index.ts');
    const libs = resolve(import.meta.dir, '../../packages/openui-exact/src/library/libraries.ts');
    await Bun.write(
      bun,
      `#!${process.execPath}
import { createOpenUIBridge } from ${JSON.stringify(pkgIndex)};
import { findLibrary } from ${JSON.stringify(libs)};
const bridge = createOpenUIBridge({ library: findLibrary('openui-exact@0.1.0')! });
const prog = [
  '$agree = false',
  '$plan = "basic"',
  '$day = ""',
  '$notes = ""',
  'root = Col([agree, plan, day, notes, summary])',
  'agree = Checkbox($agree, "Accept terms")',
  'plan = Select($plan, [{value: "basic", label: "Basic"}, {value: "pro", label: "Pro"}], "Plan")',
  'day = DatePicker($day, "Start date")',
  'notes = TextArea($notes, "Notes", "Details...", 2)',
  'summary = Text("State: " + ($agree ? "yes" : "no") + " / " + $plan + " / " + $day + " / " + $notes)',
].join('\\n') + '\\n';
process.stdout.write(JSON.stringify(bridge.view('controls', prog, true)) + '\\n');
const decoder = new TextDecoder();
let buf = '';
for await (const bytes of Bun.stdin.stream()) {
  buf += decoder.decode(bytes, { stream: true });
  let at: number;
  while ((at = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, at).trim();
    buf = buf.slice(at + 1);
    if (!line) continue;
    const { id, kind, value } = JSON.parse(line) as { id: string; kind: 'press' | 'edit'; value: string };
    await bridge.act('controls', id, kind, value);
    process.stdout.write(JSON.stringify(bridge.view('controls', prog, true)) + '\\n');
  }
}
`,
    );
    chmodSync(bun, 0o755);

    const settled = launchWith({ BUN: bun }, '/controls', '--print', '--columns', '100');
    expect(settled.err).toBe('');
    expect(settled.code).toBe(0);
    expect(normalizeFrame(settled.out)).toBe(readSnapshot('controls'));

    const driven = launchWith(
      { BUN: bun },
      '/controls',
      '--size',
      '100x24',
      '--drive',
      'until',
      'nodes',
      'tap',
      'controls:agree',
      'until',
      '[x] Accept terms',
      'tap',
      'controls:plan/option-1',
      'until',
      '(•) Pro',
      'tap',
      'controls:day',
      ...Array.from('2026-06-15').flatMap((k) => ['key', k]),
      'until',
      '2026-06-15',
      'tap',
      'controls:notes',
      ...Array.from('Ready').flatMap((k) => ['key', k]),
      'until',
      'State: yes / pro / 2026-06-15 / Ready',
      'print',
    );
    expect(driven.err).toBe('');
    expect(driven.code).toBe(0);
    expect(driven.out).toContain('[x] Accept terms');
    expect(driven.out).toContain('( ) Basic    (•) Pro');
    expect(driven.out).toContain('2026-06-15');
    expect(driven.out).toContain('Ready');
    expect(driven.out).toContain('State: yes / pro / 2026-06-15 / Ready');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches corrupt JSON on Bun stdout silently turning into a generic
// "the Bun worker stopped" instead of reporting the parse error and snippet.
test('corrupt JSON from worker stdout reports the parse error and snippet', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-terminal-'));
  try {
    const bun = resolve(dir, 'bun');
    const pkgIndex = resolve(import.meta.dir, '../../packages/openui-exact/src/index.ts');
    const libs = resolve(import.meta.dir, '../../packages/openui-exact/src/library/libraries.ts');
    await Bun.write(
      bun,
      `#!${process.execPath}
import { createOpenUIBridge } from ${JSON.stringify(pkgIndex)};
import { findLibrary } from ${JSON.stringify(libs)};
const bridge = createOpenUIBridge({ library: findLibrary('openui-exact@0.1.0')! });
process.stdout.write(JSON.stringify(bridge.view('order', 'root = Text("Hello")\\n', false)) + '\\n');
process.stdout.write('{corrupt-json-line\\n');
for await (const _ of Bun.stdin.stream()) {}
`,
    );
    chmodSync(bun, 0o755);
    const run = launchWith({ BUN: bun }, '/order', '--print', '--columns', '100');
    expect(run.code).toBe(1);
    expect(run.out).toContain('Hello');
    expect(run.err).toContain('invalid JSON from the Bun worker');
    expect(run.err).toContain('{corrupt-json-line');
    expect(run.err).not.toContain('the Bun worker stopped');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches malformed stdin action JSON slipping past worker.ts validation.
for (const [label, payload, expected] of [
  ['invalid JSON', '{not json', 'invalid action JSON'],
  ['non-object JSON', '["press"]', 'expected a JSON object'],
  ['missing id', JSON.stringify({ kind: 'press', value: '' }), '"id" must be a string'],
  ['invalid kind', JSON.stringify({ id: 'n1', kind: 'click', value: '' }), '"kind" must be "press" or "edit"'],
  ['non-string value', JSON.stringify({ id: 'n1', kind: 'edit', value: 42 }), '"value" must be a string'],
] as const) {
  test(`worker.ts rejects malformed stdin action (${label})`, async () => {
    const worker = Bun.spawn([process.execPath, resolve(import.meta.dir, 'worker.ts'), 'rename', '1000'], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, OPENUI_TELEMETRY_DISABLED: '1' },
    });
    worker.stdin.write(`${payload}\n`);
    await worker.stdin.end();
    const [code, stderr] = await Promise.all([worker.exited, new Response(worker.stderr).text()]);
    expect(code).toBe(1);
    expect(stderr).toContain(expected);
  });
}

// Catches multi-byte UTF-8 corruption or dropped lines when back-to-back NDJSON
// action frames are arbitrarily split across stdin reads.
test('worker.ts decodes multi-byte UTF-8 and back-to-back NDJSON across arbitrary byte splits', async () => {
  const payloads = [
    'José',
    'Belém — €42',
    '日本語テスト',
    '🚀 Launch 🧪',
    'niño / café / naïve',
    'a'.repeat(30) + '🌟✨🔥',
    'final ✓',
  ];

  // Deterministic PRNG (xorshift32) for repeatable adversarial chunk sizes 1..11 bytes.
  let seed = 0x5eed1234;
  const nextChunkSize = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (Math.abs(seed) % 11) + 1;
  };

  for (const mode of ['fixed-3', 'random-1-11'] as const) {
    const worker = Bun.spawn([process.execPath, resolve(import.meta.dir, 'worker.ts'), 'rename', '1000'], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      env: { ...process.env, OPENUI_TELEMETRY_DISABLED: '1' },
    });
    const lines = (async function* () {
      const decoder = new TextDecoder();
      let buffered = '';
      for await (const bytes of worker.stdout) {
        buffered += decoder.decode(bytes, { stream: true });
        let at: number;
        while ((at = buffered.indexOf('\n')) >= 0) {
          yield JSON.parse(buffered.slice(0, at)) as {
            streaming: boolean;
            form: { node: string; value: string }[];
          };
          buffered = buffered.slice(at + 1);
        }
      }
    })();

    let view = (await lines.next()).value!;
    while (view.streaming) view = (await lines.next()).value!;
    const id = view.form[0]!.node;

    const encoded = new TextEncoder().encode(
      payloads.map((value) => `${JSON.stringify({ id, kind: 'edit', value })}\n`).join(''),
    );

    const writer = (async () => {
      let offset = 0;
      while (offset < encoded.length) {
        const size = mode === 'fixed-3' ? 3 : nextChunkSize();
        const end = Math.min(encoded.length, offset + size);
        worker.stdin.write(encoded.slice(offset, end));
        await worker.stdin.flush();
        offset = end;
      }
      await worker.stdin.end();
    })();

    const observed: string[] = [];
    for (let i = 0; i < payloads.length; i++) {
      const next = await lines.next();
      expect(next.done).toBe(false);
      observed.push(next.value!.form[0]!.value);
    }

    await writer;
    const [code, stderr] = await Promise.all([worker.exited, new Response(worker.stderr).text()]);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    expect(observed).toEqual(payloads);
  }
});
