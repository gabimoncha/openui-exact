// Starts the replay server and the demo's dev loop, and stops both on Ctrl-C.
// The demo's Stream button plays fixtures/streams/order.jsonl.
//
//   bun run dev [-- --mac|--ios]   web by default; a native flag runs Exact's `dev --mac`/`--ios`
//
// It prints `openui-exact dev ready: <url>` once the page is served. Each
// server takes the first free port from its default (4350 for the replay
// server, 8765 for the page; OPENUI_STREAM_PORT and EXACT_PORT choose others),
// so two worktrees can run it at once. The demo's build reads the replay
// server's origin from OPENUI_STREAM_ORIGIN.
//
// A first compile can build Exact's Rust compiler, so it runs under the heavy
// lock; a native loop builds and runs an app, so it holds the lock throughout.
import { resolve } from 'node:path';
import { DEMO, ROOT, run } from './exact.ts';
import { acquire, withLock } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const native = process.argv.find((arg) => arg === '--mac' || arg === '--ios');

async function freePort(from: number): Promise<number> {
  for (let port = from; port < from + 50; port++) {
    try {
      Bun.listen({ hostname: '127.0.0.1', port, socket: { data() {} } }).stop(true);
      return port;
    } catch {}
  }
  throw new Error(`no free port from ${from}`);
}

const streamPort = await freePort(Number(process.env.OPENUI_STREAM_PORT ?? 4350));
const pagePort = await freePort(Number(process.env.EXACT_PORT ?? 8765));
const exact = ensureExact();
const env = {
  ...process.env,
  EXACT: exact,
  EXACT_PORT: String(pagePort),
  OPENUI_STREAM_ORIGIN: `http://127.0.0.1:${streamPort}`,
  OPENUI_TELEMETRY_DISABLED: '1',
};

// The demo imports openui-exact's dist/, which a source edit leaves stale.
run([process.execPath, 'run', 'build']);
await withLock('contract build (dev warm-up)', () =>
  run([process.execPath, resolve(DEMO, 'exact.mjs'), 'contract', 'build', 'app.contract', '--json', '--errors-only'], {
    cwd: DEMO,
    env,
  }),
);
if (native) await acquire(`exact dev ${native}`);

const server = Bun.spawn([process.execPath, resolve(ROOT, 'apps/server/server.ts'), '--port', String(streamPort)], {
  env,
  stdio: ['ignore', 'inherit', 'inherit'],
});
const demo = Bun.spawn([process.execPath, resolve(DEMO, 'exact.mjs'), ...(native ? ['dev', native] : ['web'])], {
  cwd: DEMO,
  env,
  stdio: ['inherit', 'pipe', 'inherit'],
});

const stop = () => {
  demo.kill();
  server.kill();
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);

// Echo the dev loop's output and announce the page's URL once.
const decoder = new TextDecoder();
let told = false;
for await (const bytes of demo.stdout) {
  const text = decoder.decode(bytes);
  process.stdout.write(text);
  const url = /https?:\/\/127\.0\.0\.1:\d+\/?/.exec(text)?.[0];
  if (!told && url && !url.includes(`:${streamPort}`)) {
    told = true;
    console.log(`\nopenui-exact dev ready: ${url} (replay server on :${streamPort})`);
  }
}
const code = await demo.exited;
server.kill();
process.exit(code);
