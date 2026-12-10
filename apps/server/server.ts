// Replays recorded OpenUI Lang streams as server-sent events, no API key.
//
//   bun apps/server/server.ts [--port 4350]
//
// GET /stream?name=<recording>&speed=<x> plays fixtures/streams/<name>.jsonl
// (default: the first recording by name) at its recorded pace divided by
// `speed`. Each chunk is one `data: {"t": "<text>"}` event, so newlines survive
// SSE framing, then an `end` event. GET /streams lists the recordings.
// GET /live says whether live mode is on, and POST /live streams a model's
// reply through an OpenAI-compatible API in the same events (live.ts).
//
// A recording is JSON Lines: a header `{"name", "source", "library", …}`,
// then one `{"t": <ms since start>, "text": "<chunk>"}` per chunk.
//
// Each recording is checked against openui-exact's `RecordingHeader` and
// `RecordingChunk` schemas when it is read; a bad one is refused with its
// file and line.
import { Glob } from 'bun';
import { basename, relative, resolve } from 'node:path';
import { z } from 'zod';
import { parseRecording, sseText, StreamList, type Recording } from '../../packages/openui-exact/src/wire/index.ts';
import { liveConfig, LiveInfo, liveReply, LiveRequest, type LiveConfig } from './live.ts';

export const STREAMS = resolve(import.meta.dir, '../../fixtures/streams');

export type { Recording };

export async function readRecording(file: string): Promise<Recording> {
  const { recording, issues } = parseRecording(await Bun.file(file).text(), basename(file, '.jsonl'));
  if (!recording) {
    const where = relative(process.cwd(), file);
    throw new Error(issues.map((issue) => `${where}:${issue.line}: ${issue.message}`).join('\n'));
  }
  return recording;
}

export async function recordings(): Promise<string[]> {
  const names: string[] = [];
  for await (const file of new Glob('*.jsonl').scan({ cwd: STREAMS })) names.push(basename(file, '.jsonl'));
  return StreamList.parse(names.sort());
}

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST',
  'access-control-allow-headers': 'content-type',
};

/** `live` is the gateway's settings, read from the environment by default; null turns live mode off. */
export function serve(port: number, live: LiveConfig | null = liveConfig()) {
  return Bun.serve({
    port,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (url.pathname === '/live') {
        if (request.method === 'GET') {
          const info: LiveInfo = { available: live !== null, model: live?.model ?? '' };
          return Response.json(info, { headers: cors });
        }
        if (!live) {
          return new Response('live mode needs AI_GATEWAY_API_KEY, OPENUI_API_KEY or OPENAI_API_KEY', {
            status: 404,
            headers: cors,
          });
        }
        const parsed = LiveRequest.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return new Response(z.prettifyError(parsed.error), { status: 400, headers: cors });
        const response = await liveReply(live, parsed.data, request.signal);
        for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
        return response;
      }
      if (url.pathname === '/streams') return Response.json(await recordings(), { headers: cors });
      if (url.pathname !== '/stream') return new Response('not found', { status: 404, headers: cors });
      const name = url.searchParams.get('name') ?? (await recordings())[0];
      if (!name || !/^[\w-]+$/.test(name) || !(await recordings()).includes(name)) {
        return new Response(`no recording ${name}`, { status: 404, headers: cors });
      }
      const speed = Math.max(0.01, Number(url.searchParams.get('speed')) || 1);
      const { chunks } = await readRecording(resolve(STREAMS, `${name}.jsonl`));
      const encoder = new TextEncoder();
      // False once the client leaves (it picked another scenario) or the
      // reader cancels: the replay stops at its next chunk and writes nothing.
      let open = true;
      const reading = () => open && !request.signal.aborted;
      const body = new ReadableStream({
        async start(controller) {
          // A comment first, so Apple's URLSession hands over the headers at once.
          controller.enqueue(encoder.encode(':\n\n'));
          let at = 0;
          for (const chunk of chunks) {
            const wait = (chunk.t - at) / speed;
            if (wait > 0) await Bun.sleep(wait);
            if (!reading()) return;
            at = chunk.t;
            controller.enqueue(encoder.encode(sseText({ event: 'message', data: { t: chunk.text } })));
          }
          if (!reading()) return;
          controller.enqueue(encoder.encode(sseText({ event: 'end', data: '' })));
          controller.close();
        },
        cancel() {
          open = false;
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
  // Refuse to start on a bad recording, naming its file and line.
  for (const name of await recordings()) await readRecording(resolve(STREAMS, `${name}.jsonl`));
  const server = serve(port);
  console.log(
    `openui stream server ready: http://127.0.0.1:${server.port}/stream (${(await recordings()).join(', ')})`,
  );
}
