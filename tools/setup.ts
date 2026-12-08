// One-command setup for a fresh clone; needs only Bun (and Rust for Exact's
// compiler). Every step is a no-op when already done.
//
//   bun run setup:web [--browser]   the web demo; --browser also readies tests
//   bun run setup:macos             adds the macOS host
//   bun run setup:ios               adds the iOS simulator host
//
// 1. Install this repo's packages.
// 2. Reuse or clone the pinned Exact (tools/pin-exact.ts), and point the
//    demo's `.exact/checkout` link at it, so a pin change retargets it.
// 3. Build openui-exact's dist/.
// 4. Ask Exact what the platform lacks (`setup --check`) and run Exact's own
//    setup only when something is missing. The web demo needs no test
//    browser: without `--browser`, a missing Chrome alone is left alone, and
//    when Exact's setup runs anyway it is handed an installed Chrome, if one
//    is found, so it downloads none.
// 5. Compile the demo once, which builds Exact's Contract compiler on a cold
//    checkout, so `bun run dev` starts at once.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEMO, ROOT, run } from './exact.ts';
import { withLock } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const platform = process.argv[2] ?? 'web';
const browser = process.argv.includes('--browser');
if (!['web', 'macos', 'ios'].includes(platform)) {
  console.error('usage: bun tools/setup.ts web|macos|ios [--browser]');
  process.exit(2);
}
const started = performance.now();
const step = (name: string) => console.log(`\n== ${name} (${((performance.now() - started) / 1000).toFixed(1)} s)`);

/** A Chrome or Chromium already on this machine, for Exact's `CHROME`. */
function installedChrome(): string | undefined {
  if (process.env.CHROME) return process.env.CHROME;
  const known = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return known.find((path) => existsSync(path));
}

step('packages');
run([process.execPath, 'install', ...(existsSync(resolve(ROOT, 'bun.lock')) ? ['--frozen-lockfile'] : [])]);

step('Exact at the pinned commit');
const exact = ensureExact();
const cli = resolve(exact, 'scripts/exact.mjs');
// `EXACT` makes the demo's launcher point `.exact/checkout` at this checkout.
const env = { EXACT: exact, EXACT_APP_DIR: DEMO };

step('openui-exact dist');
run([process.execPath, 'run', 'build']);

step(`Exact's ${platform} prerequisites`);
const check = Bun.spawnSync([process.execPath, cli, 'setup', '--check', '--platform', platform], {
  cwd: DEMO,
  env: { ...process.env, ...env },
  stderr: 'pipe',
});
const report = check.stdout.toString() + check.stderr.toString();
const chromeMissing = /^(needed|MISSING)\s+Chrome/m.test(report);
const missing = report
  .split('\n')
  .filter((line) => /^(needed|MISSING)\b/.test(line))
  .filter((line) => browser || platform !== 'web' || !/\bChrome\b/.test(line));
if (missing.length === 0) {
  console.log(
    `ready for ${platform}${!browser && chromeMissing ? ' (no test browser: rerun with --browser before bun run test)' : ''}`,
  );
} else {
  console.log(missing.join('\n'));
  const chrome = browser ? process.env.CHROME : installedChrome();
  if (!chrome)
    console.log(
      "Exact's setup downloads Playwright's Chromium (about 150 MB) for its test browser; set CHROME to an installed Chrome to skip it.",
    );
  await withLock(`exact setup --platform ${platform}`, () =>
    run([process.execPath, cli, 'setup', ...(platform === 'web' ? ['--platform', 'web'] : [])], {
      cwd: DEMO,
      env: { ...env, ...(chrome ? { CHROME: chrome } : {}) },
    }),
  );
}

step("Exact's Contract compiler, through a first compile of the demo");
await withLock('contract build (Exact compiler warm-up)', () =>
  run([process.execPath, resolve(DEMO, 'exact.mjs'), 'contract', 'build', 'app.contract', '--json', '--errors-only'], {
    cwd: DEMO,
    env,
  }),
);

step(`done: bun run ${platform === 'web' ? 'dev' : `dev -- --${platform === 'macos' ? 'mac' : 'ios'}`}`);
