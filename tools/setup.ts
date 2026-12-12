// One-command setup for a fresh clone; needs only Bun (and Rust for Exact's
// compiler). Every step is a no-op when already done.
//
//   bun run setup:web [--browser]   the web demo; --browser also readies tests
//   bun run setup:macos             adds the macOS host
//   bun run setup:ios               adds the iOS simulator host
//   bun run setup:desktop           headless Linux or Windows, without the web toolchain
//   bun run setup:android           adds the Android host (Exact names the SDK
//                                   packages it lacks; it installs none)
//
// 1. Install this repo's packages, poly's engine components and the git hooks
//    of poly.toml.
// 2. Reuse or clone the pinned Exact (tools/pin-exact.ts), point the demo's
//    `.exact/checkout` link at it, so a pin change retargets it, and link its
//    Contract content mapper into node_modules.
// 3. Build openui-exact's dist/.
// 4. Ask Exact what the platform lacks (`setup --check`) and run Exact's own
//    setup only when something is missing. The web demo needs no test
//    browser, so without `--browser` that setup downloads none; `bun run test`
//    provisions it.
// 5. Compile the demo once, which builds Exact's Contract compiler on a cold
//    checkout, so `bun run dev` starts at once.
//
// Steps 4 and 5 can build Rust, so they run under the heavy lock.
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DEMO, ROOT, run } from './exact.ts';
import { runHeld } from './heavy-lock.ts';
import { ensureExact, reinstallExact } from './pin-exact.ts';

/** A `CHROME` that names no browser: Exact's setup then skips its Chromium download. */
const NO_BROWSER = '/nonexistent/openui-exact-no-test-browser';

const platform = process.argv[2] ?? 'web';
const browser = process.argv.includes('--browser');
// Exact 37fa099 predates the move of the pinned Hermes release to expo/ibex2.
const hermes = {
  HERMES_LEAN_SYS_MIRROR: process.env.HERMES_LEAN_SYS_MIRROR ?? 'https://github.com/expo/ibex2/releases/download',
};
if (!['web', 'macos', 'ios', 'android', 'desktop'].includes(platform)) {
  console.error('usage: bun tools/setup.ts web|macos|ios|android|desktop [--browser]');
  process.exit(2);
}
const started = performance.now();
const step = (name: string) => console.log(`\n== ${name} (${((performance.now() - started) / 1000).toFixed(1)} s)`);

step('packages');
run([process.execPath, 'install', ...(existsSync(resolve(ROOT, 'bun.lock')) ? ['--frozen-lockfile'] : [])]);

// Exact's native build records package inputs relative to the app or the resolved dependency.
const renderer = resolve(DEMO, 'node_modules/openui-exact');
if (!existsSync(renderer)) {
  mkdirSync(dirname(renderer), { recursive: true });
  symlinkSync(resolve(ROOT, 'packages/openui-exact'), renderer, 'junction');
}

if (!process.env.GITHUB_ACTIONS) {
  step("poly's engine components and the git hooks");
  const poly = resolve(ROOT, 'node_modules/@polylint/polylint/bin/poly.js');
  run([process.execPath, poly, 'components', 'sync', '.']);
  run([process.execPath, poly, 'hooks', 'install']);
}

step('Exact at the pinned commit');
const exact = ensureExact();
const cli = resolve(exact, 'scripts/exact.mjs');
// `EXACT` makes the demo's launcher point `.exact/checkout` at this checkout.
const env = { EXACT: exact, EXACT_APP_DIR: DEMO };
// tsconfig.json names Exact's Contract content mapper by package, so
// TypeScript 7.1's language server resolves it from node_modules.
const mapper = resolve(ROOT, 'node_modules/@exact/contract-content-mapper');
rmSync(mapper, { force: true });
mkdirSync(dirname(mapper), { recursive: true });
symlinkSync(resolve(exact, 'editors/content-mapper'), mapper, process.platform === 'win32' ? 'junction' : 'dir');

if (platform === 'desktop') {
  // The Hermes installer always includes the host. No web or mobile SDK is needed.
  step('desktop prerequisites');
  const installer = 'vendor/ibex/crates/hermes-lean-sys-installer/Cargo.toml';
  for (const args of [
    ['run', '--manifest-path', installer],
    ['fetch', '--locked'],
  ]) {
    const status = await runHeld('desktop prerequisites', ['cargo', ...args], {
      cwd: exact,
      env: { ...process.env, ...hermes },
    });
    if (status !== 0) process.exit(status);
  }
  step(`done: bun run test -- ${process.platform === 'win32' ? 'windows' : 'linux'} --only-host app.test.contract`);
  process.exit(0);
}

step('openui-exact dist');
run([process.execPath, 'run', 'build']);

step(`Exact's ${platform} prerequisites`);
/** What the platform still lacks, as Exact's check names it; the web demo leaves the test browser out. */
function missing(): string[] {
  const check = Bun.spawnSync([process.execPath, cli, 'setup', '--check', '--platform', platform], {
    cwd: DEMO,
    env: { ...process.env, ...env },
    stderr: 'pipe',
  });
  return (check.stdout.toString() + check.stderr.toString())
    .split('\n')
    .filter((line) => /^(needed|MISSING)\b/.test(line))
    .filter((line) => browser || platform !== 'web' || !/\bChrome\b/.test(line));
}

const lacking = missing();
if (lacking.length > 0) {
  console.log(lacking.join('\n'));
  // Exact's setup downloads Playwright's Chromium unless CHROME is set. The web
  // demo needs no test browser, so it gets a CHROME that names none: setup
  // skips the download and then reports the browser missing, which the check
  // below leaves out. `bun run test` and `--browser` provision the browser.
  const noBrowser = platform === 'web' && !browser && !process.env.CHROME;
  const code = await runHeld(
    `exact setup --platform ${platform}`,
    [process.execPath, cli, 'setup', ...(platform === 'web' ? ['--platform', 'web'] : [])],
    { cwd: DEMO, env: { ...process.env, ...env, ...hermes, ...(noBrowser ? { CHROME: NO_BROWSER } : {}) } },
  );
  reinstallExact(exact);
  const still = missing();
  if (still.length > 0) {
    console.error(`Exact's setup exited with ${code} and ${platform} still lacks:\n${still.join('\n')}`);
    process.exit(1);
  }
}
console.log(
  `ready for ${platform}${platform === 'web' && !browser ? ' (the test browser comes with bun run test)' : ''}`,
);

step("Exact's Contract compiler, through a first compile of the demo");
const built = await runHeld(
  'contract build (Exact compiler warm-up)',
  [process.execPath, resolve(DEMO, 'exact.mjs'), 'contract', 'build', 'app.contract', '--json', '--errors-only'],
  { cwd: DEMO, env: { ...process.env, ...env } },
);
if (built !== 0) process.exit(built);

step(`done: bun run ${platform === 'web' ? 'dev' : `dev -- --${platform === 'macos' ? 'mac' : platform}`}`);
