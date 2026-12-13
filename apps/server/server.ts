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
import { liveConfig, liveReply, LiveRequest, type LiveConfig, type LiveInfo } from './live.ts';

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

const LOOPBACK_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const isTruthy = (v: string | undefined) => /^(1|true|yes)$/i.test(v?.trim() ?? '');

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (signal.aborted) {
      done();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      done();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function corsFor(request: Request): { headers: Record<string, string>; blockedOrigin: boolean } {
  const origin = request.headers.get('origin');
  if (!origin) return { headers: { vary: 'Origin' }, blockedOrigin: false };
  if (!LOOPBACK_ORIGIN.test(origin)) return { headers: { vary: 'Origin' }, blockedOrigin: true };
  return {
    headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST',
      'access-control-allow-headers': 'content-type, x-openui-token',
      vary: 'Origin',
    },
    blockedOrigin: false,
  };
}

async function replayRecording(
  name: string,
  speed: number,
  request: Request,
  cors: Record<string, string>,
): Promise<Response> {
  const { chunks } = await readRecording(resolve(STREAMS, `${name}.jsonl`));
  const encoder = new TextEncoder();
  // False once the client leaves (it picked another scenario) or the
  // reader cancels: the replay stops at its next chunk and writes nothing.
  let open = true;
  const stopped = new AbortController();
  const onAbort = () => stopped.abort();
  request.signal.addEventListener('abort', onAbort, { once: true });
  const reading = () => open && !request.signal.aborted;
  const body = new ReadableStream({
    async start(controller) {
      try {
        if (!reading()) return;
        // A comment first, so Apple's URLSession hands over the headers at once.
        controller.enqueue(encoder.encode(':\n\n'));
        let at = 0;
        for (const chunk of chunks) {
          const wait = (chunk.t - at) / speed;
          if (wait > 0) await sleep(wait, stopped.signal);
          if (!reading()) return;
          at = chunk.t;
          controller.enqueue(encoder.encode(sseText({ event: 'message', data: { t: chunk.text } })));
        }
        if (!reading()) return;
        controller.enqueue(encoder.encode(sseText({ event: 'end', data: '' })));
        controller.close();
      } finally {
        request.signal.removeEventListener('abort', onAbort);
      }
    },
    cancel() {
      open = false;
      stopped.abort();
    },
  });
  return new Response(body, {
    headers: { ...cors, 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
  });
}

const MAX_LIVE_BODY_BYTES = 256 * 1024;

/**
 * `live` is the live API's settings, read from the environment by default; null
 * turns live mode off. When live mode is on and `liveToken` is omitted, a
 * per-process random token is generated so standalone `server.ts` never exposes
 * an unauthenticated `/live` endpoint.
 */
export function serve(
  port: number,
  live: LiveConfig | null = liveConfig(),
  liveToken = process.env.OPENUI_LIVE_TOKEN?.trim() || (live ? crypto.randomUUID() : ''),
) {
  async function respond(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { headers: cors, blockedOrigin } = corsFor(request);
    if (request.method === 'OPTIONS') return new Response(null, { status: blockedOrigin ? 403 : 204, headers: cors });
    if (url.pathname === '/live') {
      if (request.method === 'GET') {
        const info: LiveInfo = { available: live !== null, model: live?.model ?? '' };
        return Response.json(info, { headers: cors });
      }
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405, headers: cors });
      if (blockedOrigin || request.headers.get('sec-fetch-site') === 'cross-site') {
        return new Response('cross-origin live requests are not allowed', { status: 403, headers: cors });
      }
      if (liveToken && request.headers.get('x-openui-token') !== liveToken) {
        return new Response('missing or wrong live token', { status: 401, headers: cors });
      }
      if (!live) {
        return new Response(
          'live mode needs AI_GATEWAY_API_KEY, OPENUI_API_KEY, or OPENUI_LIVE=1 with OPENAI_API_KEY',
          { status: 404, headers: cors },
        );
      }
      const contentLength = Number(request.headers.get('content-length') ?? '0');
      if (Number.isFinite(contentLength) && contentLength > MAX_LIVE_BODY_BYTES) {
        return new Response('request body too large', { status: 413, headers: cors });
      }
      const rawBody = await request.text().catch(() => null);
      if (rawBody === null || rawBody.length > MAX_LIVE_BODY_BYTES) {
        return new Response('request body too large', { status: 413, headers: cors });
      }
      let jsonBody: unknown = null;
      try {
        jsonBody = JSON.parse(rawBody);
      } catch {
        jsonBody = null;
      }
      const parsed = LiveRequest.safeParse(jsonBody);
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
    return replayRecording(name, speed, request, cors);
  }

  return Bun.serve({
    port,
    hostname: '127.0.0.1',
    maxRequestBodySize: MAX_LIVE_BODY_BYTES,
    idleTimeout: 0,
    async fetch(request) {
      const started = performance.now();
      const response = await respond(request);
      if (isTruthy(process.env.OPENUI_LOG)) {
        const { pathname } = new URL(request.url);
        console.log(`${request.method} ${pathname} ${response.status} ${Math.round(performance.now() - started)}ms`);
      }
      return response;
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
