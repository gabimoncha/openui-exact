// Replays recorded OpenUI Lang streams as server-sent events, no API key.
//
//   bun apps/server/server.ts [--port 4350]
//
// GET /stream?name=<recording>&speed=<x> plays fixtures/streams/<name>.jsonl
// (default: the first recording by name) at its recorded pace divided by
// `speed`. Each chunk is one `data: {"t": "<text>"}` event, so newlines survive
// SSE framing, then an `end` event. GET /streams lists the recordings.
//
// A recording is JSON Lines: a header `{"name", "source", "library", …}`,
// then one `{"t": <ms since start>, "text": "<chunk>"}` per chunk.
import { Glob } from 'bun';
import { basename, resolve } from 'node:path';

export const STREAMS = resolve(import.meta.dir, '../../fixtures/streams');

export type Chunk = { t: number; text: string };
export type Recording = { header: Record<string, unknown>; chunks: Chunk[] };

export async function readRecording(file: string): Promise<Recording> {
  const lines = (await Bun.file(file).text()).split('\n').filter((line) => line.trim() !== '');
  const [head, ...rest] = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { header: head ?? {}, chunks: rest as Chunk[] };
}

export async function recordings(): Promise<string[]> {
  const names: string[] = [];
  for await (const file of new Glob('*.jsonl').scan({ cwd: STREAMS })) names.push(basename(file, '.jsonl'));
  return names.sort();
}

const cors = { 'access-control-allow-origin': '*' };

export function serve(port: number) {
  return Bun.serve({
    port,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/streams') return Response.json(await recordings(), { headers: cors });
      if (url.pathname !== '/stream') return new Response('not found', { status: 404, headers: cors });
      const name = url.searchParams.get('name') ?? (await recordings())[0];
      if (!name || !/^[\w-]+$/.test(name) || !(await recordings()).includes(name)) {
        return new Response(`no recording ${name}`, { status: 404, headers: cors });
      }
      const speed = Math.max(0.01, Number(url.searchParams.get('speed')) || 1);
      const { chunks } = await readRecording(resolve(STREAMS, `${name}.jsonl`));
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          // A comment first, so Apple's URLSession hands over the headers at once.
          controller.enqueue(encoder.encode(':\n\n'));
          let at = 0;
          for (const chunk of chunks) {
            const wait = (chunk.t - at) / speed;
            if (wait > 0) await Bun.sleep(wait);
            at = chunk.t;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ t: chunk.text })}\n\n`));
          }
          controller.enqueue(encoder.encode('event: end\ndata: ""\n\n'));
          controller.close();
        },
      });
      return new Response(body, {
        headers: { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
      });
    },
  });
}

if (import.meta.main) {
  const at = process.argv.indexOf('--port');
  const port = Number(at >= 0 ? process.argv[at + 1] : (process.env.OPENUI_STREAM_PORT ?? 4350));
  const server = serve(port);
  console.log(
    `openui stream server ready: http://127.0.0.1:${server.port}/stream (${(await recordings()).join(', ')})`,
  );
}
