// Runs the tests: `bun test` over packages/ and apps/server/, then the demo's app.test.contract
// and apps/demo/tests/*.test.contract on an Exact host through `answer stream`
// and `clock`, no server needed.
//
//   bun run test            web
//   bun run test -- macos   macOS
//   bun run test -- ios     the iOS simulator
//   bun run test -- android the device ANDROID_SERIAL names, or the one attached
//   bun run test -- terminal the demo's terminal binary, driven headless
//
// Exact's test run builds (Rust tools on a cold checkout, an app for a native
// host), so it runs under the heavy lock from start to end. `test android`
// drives an installed APK and builds none, so this script builds and installs
// it first. On the web, a
// missing test browser is provisioned first through Exact's own setup, which
// downloads Playwright's Chromium unless CHROME names one.
import { resolve } from 'node:path';
import { DEMO, TERMINAL, run } from './exact.ts';
import { runHeld } from './heavy-lock.ts';
import { ensureExact, reinstallExact } from './pin-exact.ts';

const host = process.argv[2] ?? 'web';
if (!['web', 'macos', 'ios', 'android', 'terminal'].includes(host)) {
  console.error('usage: bun tools/test.ts [web|macos|ios|android|terminal]');
  process.exit(2);
}

// bunfig.toml roots `bun test` at packages/; the replay server's tests sit
// outside it, so both folders are named. apps/terminal/checks.ts stays out:
// it drives a built binary.
run([process.execPath, 'test', './packages', './apps/server']);
const exact = ensureExact();

// The terminal host has no `exact test`: build the demo's terminal binary
// under the heavy lock, then drive it headless (apps/terminal/checks.ts).
if (host === 'terminal') {
  const crate = TERMINAL;
  // The crate builds Exact's crates by path, with the Rust Exact pins.
  const toolchain = await Bun.file(resolve(exact, 'rust-toolchain.toml')).text();
  const channel = /^channel = "([^"]+)"/m.exec(toolchain)?.[1];
  const built = await runHeld(
    'cargo build --profile host-dev (terminal)',
    ['cargo', 'build', '--profile', 'host-dev'],
    {
      cwd: crate,
      env: { ...process.env, RUSTUP_TOOLCHAIN: channel },
    },
  );
  if (built !== 0) process.exit(built);
  const proc = Bun.spawnSync([process.execPath, 'test', './checks.ts'], {
    cwd: crate,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  process.exit(proc.exitCode ?? 1);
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
const files = ['app.test.contract', ...new Bun.Glob('tests/*.test.contract').scanSync({ cwd: DEMO })].sort((a, b) =>
  a === 'app.test.contract' ? -1 : b === 'app.test.contract' ? 1 : a.localeCompare(b),
);
const demo = resolve(DEMO, 'exact.mjs');
if (host === 'android') {
  const built = await runHeld('exact android (build and install the APK)', [process.execPath, demo, 'android'], {
    cwd: DEMO,
    env,
  });
  if (built !== 0) process.exit(built);
}
const code = await runHeld(`exact test ${host}`, [process.execPath, demo, 'test', host, ...files], { cwd: DEMO, env });
process.exit(code);
