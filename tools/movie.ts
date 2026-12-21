// One loopback process serves the screen, phone and the in-memory box office.
// The native hosts reach the same API on their simulator's loopback interface.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { boxOffice } from '../apps/server/movie.ts';
import { movieApp, ROOT, run } from './exact.ts';
import { acquire, release, runHeld } from './heavy-lock.ts';
import { ensureExact } from './pin-exact.ts';

const [target, ...args] = process.argv.slice(2);
const bun = process.execPath;
const port = Number(process.env.MOVIE_PORT ?? '4360');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid MOVIE_PORT');
const origin = `http://127.0.0.1:${port}`;
const files = new Map<string, string>();
function mount(base: string, out: string) {
  for (const path of new Bun.Glob('**/*').scanSync({ cwd: out, onlyFiles: true })) {
    files.set(base + path.replaceAll('\\', '/'), resolve(out, path));
  }
  files.set(base, resolve(out, 'index.html'));
}

if (target === 'ibex') {
  if (port !== 4360) throw new Error('The native app uses the box office on port 4360');
  const web = resolve(ROOT, 'target/exact-current/web');
  if (await Bun.file(resolve(web, 'index.html')).exists()) mount('/', web);
} else {
  const env = { ...process.env, EXACT: ensureExact(), MOVIE_ORIGIN: origin };
  await acquire('Movie Night');
  if (target !== 'phone') run([bun, 'run', 'build']);
  if (target === 'screen' || target === 'phone') {
    const cwd = movieApp(target);
    process.exit(await runHeld('Movie Night', [bun, 'exact.mjs', ...args], { cwd, env }));
  }
  if (target) throw new Error('Usage: bun run movie [ibex|screen|phone <Exact command>]');

  // The API origin is baked into each app. A browser test builds with a new
  // port and must never replace a running demo's pages or accumulate old bundles.
  const output = mkdtempSync(resolve(tmpdir(), 'openui-movie-'));
  process.on('exit', () => rmSync(output, { recursive: true, force: true }));
  for (const name of ['screen', 'phone'] as const) {
    const cwd = movieApp(name);
    const out = resolve(output, name);
    run([bun, 'exact.mjs', 'web-build', '--out', out], { cwd, env });
    mount(name === 'screen' ? '/' : '/phone/', out);
  }
  release();
}
const api = boxOffice();
Bun.serve({
  hostname: '127.0.0.1',
  port,
  maxRequestBodySize: 1024,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/phone') return Response.redirect(origin + '/phone/');
    const file = files.get(path);
    if (file && req.method === 'GET') return new Response(Bun.file(file));
    return api(req);
  },
});
if (target === 'ibex') console.log('Movie Night box office ready at ' + origin);
else
  console.log(
    `Movie Night ready\n  TV     ${origin}/\n  Phone  ${origin}/phone/\nCtrl-C stops both and resets the box office.`,
  );
