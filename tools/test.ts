// Runs the tests: `bun test` over packages/, then the demo's app.test.contract
// and apps/demo/tests/*.test.contract on an Exact host through `answer stream`
// and `clock`, no server needed.
//
//   bun run test            web
//   bun run test -- macos   macOS
//   bun run test -- ios     the iOS simulator
//   bun run test -- android the device ANDROID_SERIAL names, or the one attached
//
// Exact's test run builds (Rust tools on a cold checkout, an app for a native
// host), so it runs under the heavy lock from start to end. `test android`
// drives an installed APK and builds none, so this script builds and installs
// it first. On the web, a
// missing test browser is provisioned first through Exact's own setup, which
// downloads Playwright's Chromium unless CHROME names one.
import { resolve } from 'node:path';
import { DEMO, run } from './exact.ts';
import { runHeld } from './heavy-lock.ts';
import { ensureExact, reinstallExact } from './pin-exact.ts';

const host = process.argv[2] ?? 'web';
if (!['web', 'macos', 'ios', 'android'].includes(host)) {
  console.error('usage: bun tools/test.ts [web|macos|ios|android]');
  process.exit(2);
}

run([process.execPath, 'test']);
const exact = ensureExact();
// The tests answer the stream at the default origin, so the build must not take another.
const env = { ...process.env, EXACT: exact, EXACT_APP_DIR: DEMO, OPENUI_STREAM_ORIGIN: undefined };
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
