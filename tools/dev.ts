// Starts the replay server and the demo's web dev loop, and stops both on
// Ctrl-C. The demo's Stream button plays fixtures/streams/order.jsonl.
//
//   bun run dev [-- --mac|--ios]   web by default; a native flag runs Exact's `dev --mac`/`--ios`
//
// It prints `openui-exact dev ready: <url>` once the page is served.
import { resolve } from 'node:path';
import { DEMO, ROOT } from './exact.ts';

const STREAM_PORT = 4350;
const native = process.argv.find((arg) => arg === '--mac' || arg === '--ios');

const busy = await fetch(`http://127.0.0.1:${STREAM_PORT}/streams`).then(
  () => true,
  () => false,
);
if (busy) {
  console.error(
    `port ${STREAM_PORT} already answers: stop the other replay server (another worktree's bun run dev?) first.`,
  );
  process.exit(1);
}

const env = { ...process.env, OPENUI_TELEMETRY_DISABLED: '1' };
const server = Bun.spawn([process.execPath, resolve(ROOT, 'apps/server/server.ts'), '--port', String(STREAM_PORT)], {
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
  if (!told && url && !url.includes(`:${STREAM_PORT}`)) {
    told = true;
    console.log(`\nopenui-exact dev ready: ${url} (replay server on :${STREAM_PORT})`);
  }
}
const code = await demo.exited;
server.kill();
process.exit(code);
