// Runs the tests: `bun test` over packages/, then the demo's app.test.contract
// on an Exact host through `answer stream` and `clock`, no server needed.
//
//   bun run test            web
//   bun run test -- macos   macOS, under the heavy-job lock
//
// The first compile can build Exact's Rust compiler, so it runs under the heavy
// lock; a web test then runs without it, a native one holds it throughout.
import { resolve } from 'node:path';
import { DEMO, run } from './exact.ts';
import { acquire, withLock } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const host = process.argv[2] ?? 'web';
if (!['web', 'macos', 'ios'].includes(host)) {
  console.error('usage: bun tools/test.ts [web|macos|ios]');
  process.exit(2);
}

run([process.execPath, 'test']);
// The tests answer the stream at the default origin, so the build must not take another.
const env = { EXACT: ensureExact(), OPENUI_STREAM_ORIGIN: undefined };
run([process.execPath, 'run', 'build']);
const launcher = resolve(DEMO, 'exact.mjs');
await withLock('contract build (test warm-up)', () =>
  run([process.execPath, launcher, 'contract', 'build', 'app.contract', '--json', '--errors-only'], { cwd: DEMO, env }),
);
if (host !== 'web') await acquire(`exact test ${host}`);
run([process.execPath, launcher, 'test', host], { cwd: DEMO, env });
