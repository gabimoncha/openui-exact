import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { sseText } from '../../packages/openui-exact/src/wire/sse.ts';
import { recordings } from './recordings.ts';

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
    const match = /^\/reply\/([a-z-]+)$/.exec(url.pathname);
    if (!match) return new Response(null, { status: 404 });
    const file = process.argv[2];
    let chunks: string[];
    if (file && match[1] === 'custom') {
      const input = Bun.file(file);
      if (input.size > 262144 || !(await input.exists())) return new Response(null, { status: 400 });
      chunks = (await input.text()).match(/[\s\S]{1,2048}/gu) ?? [];
    } else {
      const show = shows.find((s) => s.name === (match[1] === 'custom' ? 'rename' : match[1]));
      if (!show) return new Response(null, { status: 404 });
      chunks = show.chunks;
    }
    // Send each token once. Pace recordings only, never the reader.
    let index = 0;
    let cancelled = false;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (index) await Bun.sleep(Math.max(12, Math.ceil(1150 / chunks.length)));
        if (cancelled) return;
        const t = chunks[index++];
        if (t !== undefined) controller.enqueue(encoder.encode(sseText({ event: 'message', data: { t } })));
        else {
          controller.enqueue(encoder.encode(sseText({ event: 'end', data: '' })));
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform' },
    });
  },
});
console.log('OpenUI on Exact 3', server.url.href);
