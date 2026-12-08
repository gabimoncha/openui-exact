// One-command setup for a fresh clone; needs only Bun (and Rust for Exact's
// compiler). Every step is a no-op when already done.
//
//   bun run setup:web [--browser]   the web demo; --browser also readies tests
//   bun run setup:macos             adds the macOS host
//   bun run setup:ios               adds the iOS simulator host
//
// 1. Install this repo's packages.
// 2. Reuse or clone the pinned Exact (tools/pin-exact.ts).
// 3. Build openui-exact's dist/.
// 4. Ask Exact what the platform lacks (`setup --check`) and run Exact's own
//    setup only when something is missing. The web demo needs no test
//    browser, so a missing Chrome alone is left for `--browser` or `CHROME`.
// 5. Compile the demo once, which builds Exact's Contract compiler on a cold
//    checkout, so `bun run dev` starts at once.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEMO, ROOT, run } from './exact.ts';
import { acquire } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const platform = process.argv[2] ?? 'web';
const browser = process.argv.includes('--browser');
if (!['web', 'macos', 'ios'].includes(platform)) {
  console.error('usage: bun tools/setup.ts web|macos|ios [--browser]');
  process.exit(2);
}
const started = performance.now();
const step = (name: string) => console.log(`\n== ${name} (${((performance.now() - started) / 1000).toFixed(1)} s)`);

step('packages');
run([process.execPath, 'install', ...(existsSync(resolve(ROOT, 'bun.lock')) ? ['--frozen-lockfile'] : [])]);

step('Exact at the pinned commit');
const exact = ensureExact();
const cli = resolve(exact, 'scripts/exact.mjs');

step('openui-exact dist');
run([process.execPath, 'run', 'build']);

step(`Exact's ${platform} prerequisites`);
const check = Bun.spawnSync([process.execPath, cli, 'setup', '--check', '--platform', platform], {
  cwd: DEMO,
  env: { ...process.env, EXACT_APP_DIR: DEMO },
  stderr: 'pipe',
});
const report = check.stdout.toString() + check.stderr.toString();
const missing = report
  .split('\n')
  .filter((line) => /^(needed|MISSING)\b/.test(line))
  .filter((line) => browser || platform !== 'web' || !/\bChrome\b/.test(line));
if (missing.length === 0) {
  console.log(
    `ready for ${platform}${!browser && /^needed\s+Chrome/m.test(report) ? ' (no test browser: rerun with --browser before bun run test)' : ''}`,
  );
} else {
  console.log(missing.join('\n'));
  await acquire(`exact setup --platform ${platform}`);
  run([process.execPath, cli, 'setup', ...(platform === 'web' ? ['--platform', 'web'] : [])], {
    cwd: DEMO,
    env: { EXACT_APP_DIR: DEMO },
  });
}

step("Exact's Contract compiler, through a first compile of the demo");
await acquire('contract build (Exact compiler warm-up)');
run([process.execPath, resolve(DEMO, 'exact.mjs'), 'contract', 'build', 'app.contract', '--json', '--errors-only'], {
  cwd: DEMO,
});

step(`done: bun run ${platform === 'web' ? 'dev' : `dev -- --${platform === 'macos' ? 'mac' : 'ios'}`}`);
