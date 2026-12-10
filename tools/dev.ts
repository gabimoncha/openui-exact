// Starts the replay server and the demo's dev loop, and stops both on Ctrl-C.
// The demo's Stream button plays fixtures/streams/order.jsonl.
//
//   bun run dev [-- --mac|--ios|--android]   web by default; a native flag runs Exact's `dev --<flag>`
//
// It prints `openui-exact dev ready: <url>` once the page is served.
//
// - The replay server runs in this process, bound to the first free port from
//   4350 (OPENUI_STREAM_PORT picks another start), and the demo's build reads
//   its origin from OPENUI_STREAM_ORIGIN. Exact picks the page's port itself
//   unless EXACT_PORT names one. So two worktrees can run `dev` at once.
// - The heavy lock is held until the first web build is served, since it can
//   build Exact's Rust compiler and leaf modules. Later rebuilds on save run
//   without it. A native loop builds and runs an app, so it holds the lock
//   until it stops.
import { utimesSync, watch } from 'node:fs';
import { resolve } from 'node:path';
import { liveConfig } from '../apps/server/live.ts';
import { serve } from '../apps/server/server.ts';
import { DEMO, PACKAGE, run } from './exact.ts';
import { acquire, release, spawnGroup } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const native = process.argv.find((arg) => arg === '--mac' || arg === '--ios' || arg === '--android');

function replayServer(from: number, live: ReturnType<typeof liveConfig>, liveToken: string) {
  for (let port = from; port < from + 50; port++) {
    try {
      return serve(port, live, liveToken);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    }
  }
  throw new Error(`no free port for the replay server from ${from}`);
}

const exact = ensureExact();
// The demo imports openui-exact's dist/, which a source edit leaves stale.
run([process.execPath, 'run', 'build']);

const live = liveConfig();
const liveToken = live ? crypto.randomUUID() : '';
const server = replayServer(Number(process.env.OPENUI_STREAM_PORT ?? 4350), live, liveToken);
const env = {
  ...process.env,
  EXACT: exact,
  OPENUI_STREAM_ORIGIN: `http://127.0.0.1:${server.port}`,
  OPENUI_LIVE_TOKEN: liveToken,
  OPENUI_TELEMETRY_DISABLED: '1',
};

await acquire(native ? `exact dev ${native}` : 'exact web (first build)');
const demo = spawnGroup([process.execPath, resolve(DEMO, 'exact.mjs'), ...(native ? ['dev', native] : ['web'])], {
  cwd: DEMO,
  env,
  stdout: 'pipe',
});

// Watch packages/openui-exact/src so bridge or adapter edits rebuild dist/index.js
// in ~6 ms and Exact's dev watcher reloads the app in place without a restart.
let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
const rebuildDist = async () => {
  try {
    const built = await Bun.build({
      entrypoints: [resolve(PACKAGE, 'src/index.ts')],
      outdir: resolve(PACKAGE, 'dist'),
      target: 'browser',
      format: 'esm',
      external: ['@openuidev/lang-core', 'zod'],
    });
    if (!built.success) {
      for (const log of built.logs) console.error(log);
      return;
    }
    // Exact's web dev watcher tracks .ts/.contract/.json/.forma (not dist/*.js),
    // so bump app.ts mtime to trigger an in-place reload against the fresh bundle.
    const now = new Date();
    utimesSync(resolve(DEMO, 'app.ts'), now, now);
  } catch (error) {
    console.error('[dev] openui-exact rebuild failed:', error);
  }
};
const srcWatcher = watch(resolve(PACKAGE, 'src'), { recursive: true }, () => {
  if (rebuildTimer) clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => void rebuildDist(), 50);
});

let stopping = false;
const stop = async (signal: NodeJS.Signals) => {
  if (stopping) return;
  stopping = true;
  if (rebuildTimer) clearTimeout(rebuildTimer);
  srcWatcher.close();
  const code = await demo.stop(signal);
  server.stop(true);
  release();
  process.exit(code);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop(signal));

// Echo the dev loop's output, announce the page's URL once, and give the lock
// back after the first web build.
const decoder = new TextDecoder();
let told = false;
for await (const bytes of demo.stdout!) {
  const text = decoder.decode(bytes as Uint8Array);
  process.stdout.write(text);
  const url = /https?:\/\/127\.0\.0\.1:\d+\/?/.exec(text)?.[0];
  if (!told && url && !url.includes(`:${server.port}`)) {
    told = true;
    if (!native) release();
    console.log(`\nopenui-exact dev ready: ${url} (replay server on :${server.port})`);
  }
}
const code = await demo.exited;
if (rebuildTimer) clearTimeout(rebuildTimer);
srcWatcher.close();
server.stop(true);
release();
if (!stopping) console.error(`the dev loop exited with code ${code}`);
process.exit(code);
