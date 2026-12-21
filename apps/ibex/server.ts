import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { packet, recordings } from './recordings.ts';

const shows = recordings();
const dir = resolve(import.meta.dir, '../../target/exact-current/renderer/web-site');
const assets = new Map<string, string>();
if (existsSync(dir))
  for (const path of new Bun.Glob('**/*').scanSync({ cwd: dir, onlyFiles: true })) {
    assets.set(path === 'index.html' ? '/' : '/' + path, resolve(dir, path));
  }
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 4362,
  async fetch(req) {
    const url = new URL(req.url);
    const origin = req.headers.get('origin');
    if (req.method !== 'GET' || url.host !== '127.0.0.1:4362' || (origin && origin !== url.origin))
      return new Response(null, { status: 403 });
    const asset = assets.get(url.pathname);
    if (asset) return new Response(Bun.file(asset));
    const match = /^\/reply\/([a-z-]+)\/\d+\/([0-5])$/.exec(url.pathname);
    if (!match) return new Response(null, { status: 404 });
    const part = Number(match[2]);
    // A caller can supply new OpenUI Lang without compiling or bundling it.
    const file = process.argv[2];
    if (file && match[1] === 'custom') {
      const input = Bun.file(file);
      if (input.size > 262144 || !(await input.exists())) return new Response(null, { status: 400 });
      const text = await input.text();
      return Response.json(
        { library: 'default', text: text.slice(0, Math.ceil((text.length * (part + 1)) / 6)), done: part === 5 },
        { headers: { 'cache-control': 'no-store' } },
      );
    }
    const show = shows.find((s) => s.name === (match[1] === 'custom' ? 'rename' : match[1]));
    if (!show) return new Response(null, { status: 404 });
    return Response.json(packet(show, part), { headers: { 'cache-control': 'no-store' } });
  },
});
console.log('OpenUI on Exact 3', server.url.href);
