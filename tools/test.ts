// Runs the tests: `bun test` over packages/ and apps/server/, then the demo's app.test.contract
// and apps/demo/tests/*.test.contract on an Exact host through `answer stream`
// and `clock`, no server needed.
//
//   bun run test                                  unit + conformance + web
//   bun run test -- --fast                        fast unit + non-char-fuzz conformance only
//   bun run test -- web --only-host [file...]     web Exact tests only (optional file filter)
//   bun run test -- macos|ios|android|linux|windows [--only-host]
//   bun run test -- terminal [--only-host]        tests the Rust worker, then drives the binary headless
import { resolve } from 'node:path';
import { DEMO, ROOT, TERMINAL, exactRustChannel, run } from './exact.ts';
import { runHeld } from './heavy-lock.ts';
import { ensureExact, reinstallExact } from './pin-exact.ts';

const rawArgs = process.argv.slice(2);
const fast = rawArgs.includes('--fast');
const onlyHost = rawArgs.includes('--only-host');
const positional = rawArgs.filter((a) => a !== '--fast' && a !== '--only-host');
const HOSTS = ['web', 'macos', 'ios', 'android', 'linux', 'windows', 'terminal'] as const;
const firstIsHost = positional[0] !== undefined && (HOSTS as readonly string[]).includes(positional[0]);
const host = firstIsHost ? positional[0]! : 'web';
const filterFiles = firstIsHost ? positional.slice(1) : positional;

const intelligent = './packages/conformance/test/intelligent-ui.test.ts';
const oracle = './packages/conformance/test/oracle.test.ts';

async function runBunTests(skipHeavy: boolean): Promise<void> {
  const all = [
    ...new Bun.Glob('packages/**/*.test.ts').scanSync({ cwd: ROOT }),
    ...new Bun.Glob('apps/server/**/*.test.ts').scanSync({ cwd: ROOT }),
  ]
    .sort()
    .map((f) => `./${f}`);
  const rest = all.filter((f) => f !== intelligent && f !== oracle);
  if (skipHeavy) {
    run([process.execPath, 'test', ...rest]);
    return;
  }
  const groups = [
    { group: 'iui', files: [intelligent] },
    { group: 'core', files: [oracle, ...rest] },
  ];
  console.log(`$ bun test (2 parallel workers across ${all.length} files)`);
  const procs = groups.map(({ group, files }) =>
    Bun.spawn([process.execPath, 'test', ...files], {
      cwd: ROOT,
      env: { ...process.env, OPENUI_TELEMETRY_DISABLED: '1', OPENUI_CONFORMANCE_GROUP: group },
      stdout: 'pipe',
      stderr: 'pipe',
    }),
  );
  // Drain both pipes while the worker runs. A large failure report can fill
  // a pipe and prevent the worker from exiting.
  const results = await Promise.all(
    procs.map(async (p) => {
      const [code, out, err] = await Promise.all([
        p.exited,
        new Response(p.stdout).text(),
        new Response(p.stderr).text(),
      ]);
      return { code, out, err };
    }),
  );
  for (const r of results) {
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
  }
  const failed = results.find((r) => r.code !== 0);
  if (failed) process.exit(failed.code);
}

if (fast) {
  await runBunTests(true);
  process.exit(0);
}

if (!onlyHost) await runBunTests(false);
const exact = ensureExact();

// The terminal host has no `exact test`: build the demo's terminal binary
// under the heavy lock, then drive it headless (apps/terminal/checks.ts).
if (host === 'terminal') {
  const channel = exactRustChannel(exact);
  for (const command of ['test', 'build']) {
    const args = ['cargo', command, '--locked', '--profile', 'host-dev'];
    const code = await runHeld(args.join(' '), args, {
      cwd: TERMINAL,
      env: { ...process.env, RUSTUP_TOOLCHAIN: channel },
    });
    if (code !== 0) process.exit(code);
  }
  run([process.execPath, 'test', './checks.ts'], { cwd: TERMINAL });
  process.exit(0);
}
// The tests answer the stream at the default origin, so the build must not take another.
const env = {
  ...process.env,
  EXACT: exact,
  EXACT_APP_DIR: DEMO,
  OPENUI_STREAM_ORIGIN: undefined,
  OPENUI_LIVE_TOKEN: undefined,
};
run([process.execPath, 'run', 'build']);

const cli = resolve(exact, 'scripts/exact.mjs');
if (host === 'web') {
  const check = Bun.spawnSync([process.execPath, cli, 'setup', '--check', '--platform', 'web'], {
    cwd: DEMO,
    env,
    stderr: 'pipe',
  });
  if (/^(needed|MISSING)\s+Chrome/m.test(check.stdout.toString() + check.stderr.toString())) {
    console.log('no test browser yet: running Exact setup --platform web to provision one');
    const code = await runHeld(
      'exact setup --platform web (test browser)',
      [process.execPath, cli, 'setup', '--platform', 'web'],
      {
        cwd: DEMO,
        env,
      },
    );
    reinstallExact(exact);
    if (code !== 0) process.exit(code);
  }
}

// app.test.contract, then each component group's suite in tests/.
const files = filterFiles.length
  ? filterFiles.map((f) => (f.startsWith('apps/demo/') ? f.slice('apps/demo/'.length) : f))
  : ['app.test.contract', ...new Bun.Glob('tests/*.test.contract').scanSync({ cwd: DEMO })].sort((a, b) =>
      a === 'app.test.contract' ? -1 : b === 'app.test.contract' ? 1 : a.localeCompare(b),
    );
const demo = resolve(DEMO, 'exact.mjs');
// The Linux driver launches the last binary on disk. Windows builds a stale app itself.
if (host === 'android' || host === 'linux') {
  const built = await runHeld(`exact ${host} build`, [process.execPath, demo, host], {
    cwd: DEMO,
    env,
  });
  if (built !== 0) process.exit(built);
}
const code = await runHeld(`exact test ${host}`, [process.execPath, demo, 'test', host, ...files], { cwd: DEMO, env });
process.exit(code);
