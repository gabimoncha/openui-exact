// Runs the tests: `bun test` over packages/, then the demo's app.test.contract
// on an Exact host through `answer stream` and `clock`, no server needed.
//
//   bun run test            web
//   bun run test -- macos   macOS, under the heavy-job lock
import { resolve } from 'node:path';
import { DEMO, run } from './exact.ts';
import { acquire } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const host = process.argv[2] ?? 'web';
if (!['web', 'macos', 'ios'].includes(host)) {
  console.error('usage: bun tools/test.ts [web|macos|ios]');
  process.exit(2);
}

run([process.execPath, 'test']);
ensureExact();
run([process.execPath, 'run', 'build']);
if (host !== 'web') await acquire(`exact test ${host}`);
run([process.execPath, resolve(DEMO, 'exact.mjs'), 'test', host], { cwd: DEMO });
