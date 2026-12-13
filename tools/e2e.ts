// Exact permits one dev loop per app. Serve the distributable build on a
// separate port so the developer's loop cannot block or hot-reload a test.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { serve } from '../apps/server/server.ts';
import { DEMO, run } from './exact.ts';
import { acquire, runHeld, spawnGroup } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const exact = ensureExact();
// Keep the package intact until Exact has bundled it. runHeld releases
// this process's lock when the web build finishes.
await acquire('build renderer and e2e web app');
run([process.execPath, 'run', 'build']);
const replay = serve(0, null, '');
const env = {
  ...process.env,
  EXACT: exact,
  OPENUI_STREAM_ORIGIN: `http://127.0.0.1:${replay.port}`,
  OPENUI_LIVE_TOKEN: '',
};
const cli = [process.execPath, resolve(DEMO, 'exact.mjs')];
const scratch = mkdtempSync(resolve(tmpdir(), 'openui-exact-e2e-'));
const dir = resolve(scratch, 'dist');
try {
  const code = await runHeld('e2e web build', [...cli, 'web-build', '--out', dir], { cwd: DEMO, env });
  if (code !== 0) throw new Error(`web-build failed with exit ${code}`);
  const web = spawnGroup([...cli, 'serve', dir, '--port', process.env.EXACT_PORT ?? '0'], { cwd: DEMO, env });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void web.stop(signal));
  process.exitCode = await web.exited;
} finally {
  replay.stop(true);
  rmSync(scratch, { recursive: true, force: true });
}
