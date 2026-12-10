// Live mode's settings from the environment, and its reply stream against a
// local mock of the Chat Completions API.
import { expect, spyOn, test } from 'bun:test';
import { createOpenUIBridge, defaultLibrary } from '../../packages/openui-exact/src/index.ts';
import { StreamList } from '../../packages/openui-exact/src/wire/index.ts';
import { buildConversation } from '../demo/app.ts';
import { DEFAULT_MODEL, GATEWAY_URL, liveConfig, liveReply, LiveRequest, OPENAI_DEFAULT_MODEL } from './live.ts';
import { serve } from './server.ts';

async function collect(chunks: (string | Uint8Array)[], status = 200, key = 'test-key') {
  const server = Bun.serve({
    port: 0,
    fetch() {
      const encoder = new TextEncoder();
      if (status !== 200) {
        return new Response(chunks.map((c) => (typeof c === 'string' ? c : new TextDecoder().decode(c))).join(''), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const c of chunks) controller.enqueue(typeof c === 'string' ? encoder.encode(c) : c);
            controller.close();
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    },
  });
  try {
    const res = await liveReply(
      { key, model: 'test/model', url: `http://127.0.0.1:${server.port}/v1/chat/completions` },
      { messages: [{ role: 'user', content: 'Say hi' }], edit: false },
    );
    return await res.text();
  } finally {
    await server.stop(true);
  }
}

// Catches a stream that closes before `data: [DONE]` being reported as a
// completed reply (`event: end`) instead of an error.
test('liveReply emits error when upstream closes before [DONE]', async () => {
  const text = await collect(['data: {"choices":[{"delta":{"content":"root = Title(\\"Hi\\")"}}]}\n\n']);
  expect(text).toContain('event: error');
  expect(text).toContain('the model stream ended early');
  expect(text).not.toContain('event: end');
});

// Catches: an ambient OPENAI_API_KEY opening `/live` during ordinary dev
// startup, an OpenUI key losing to it, or a base URL whose trailing slash doubles.
test('liveConfig reads gateway and OpenUI directly, and OpenAI only with OPENUI_LIVE=1', () => {
  expect(liveConfig({})).toBeNull();
  expect(liveConfig({ OPENAI_API_KEY: 'o' })).toBeNull();
  expect(liveConfig({ AI_GATEWAY_API_KEY: 'g', OPENUI_LIVE: '0' })).toBeNull();
  expect(liveConfig({ AI_GATEWAY_API_KEY: 'g', OPENAI_API_KEY: 'o', OPENUI_LIVE: '1' })).toEqual({
    key: 'g',
    model: DEFAULT_MODEL,
    url: GATEWAY_URL,
    gateway: true,
  });
  expect(liveConfig({ OPENUI_API_KEY: 'u', OPENUI_BASE_URL: 'http://127.0.0.1:9/v1/', OPENAI_API_KEY: 'o' })).toEqual({
    key: 'u',
    model: OPENAI_DEFAULT_MODEL,
    url: 'http://127.0.0.1:9/v1/chat/completions',
    gateway: false,
  });
  expect(liveConfig({ OPENAI_API_KEY: ' o ', OPENUI_LIVE: '1', OPENAI_MODEL: 'gpt-x' })).toEqual({
    key: 'o',
    model: 'gpt-x',
    url: 'https://api.openai.com/v1/chat/completions',
    gateway: false,
  });
});

// Catches: wildcard CORS or an unauthenticated caller spending against `/live`.
test('serve allows only loopback origins and enforces the live token on POST /live', async () => {
  const upstream = Bun.serve({
    port: 0,
    fetch() {
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
    },
  });
  const server = serve(
    0,
    { key: 'k', model: 'm', url: `http://127.0.0.1:${upstream.port}/v1/chat/completions`, gateway: false },
    'secret-token',
  );
  const base = `http://127.0.0.1:${server.port}`;
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }], edit: false });
  try {
    const evilPreflight = await fetch(`${base}/live`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    });
    expect(evilPreflight.status).toBe(403);
    expect(evilPreflight.headers.get('access-control-allow-origin')).toBeNull();

    const evilPost = await fetch(`${base}/live`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'x-openui-token': 'secret-token' },
      body,
    });
    expect(evilPost.status).toBe(403);
    expect(evilPost.headers.get('access-control-allow-origin')).toBeNull();

    const crossSite = await fetch(`${base}/live`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site', 'x-openui-token': 'secret-token' },
      body,
    });
    expect(crossSite.status).toBe(403);

    const noToken = await fetch(`${base}/live`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5173' },
      body,
    });
    expect(noToken.status).toBe(401);
    expect(noToken.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');

    const ok = await fetch(`${base}/live`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://127.0.0.1:5173',
        'x-openui-token': 'secret-token',
      },
      body,
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');
    expect(await ok.text()).toContain('event: end');
  } finally {
    await server.stop(true);
    await upstream.stop(true);
  }
});

// Catches: a reader that leaves mid-reply while the upstream request keeps
// running, or a write to the closed stream that throws.
test('liveReply stops the upstream request when the reader cancels', async () => {
  const aborted = Promise.withResolvers<boolean>();
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      request.signal.addEventListener('abort', () => aborted.resolve(true));
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"root"}}]}\n\n'));
            await Bun.sleep(5000);
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    },
  });
  try {
    const res = await liveReply(
      { key: 'k', model: 'm', url: `http://127.0.0.1:${server.port}/v1/chat/completions`, gateway: false },
      { messages: [{ role: 'user', content: 'Say hi' }], edit: false },
    );
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('root')) text += decoder.decode((await reader.read()).value);
    await reader.cancel();
    expect(await Promise.race([aborted.promise, Bun.sleep(1000).then(() => false)])).toBe(true);
  } finally {
    await server.stop(true);
  }
});

test('liveReply emits end when upstream sends [DONE]', async () => {
  const text = await collect([
    'data: {"choices":[{"delta":{"content":"root = Title(\\"Hi\\")"}}]}\n\n',
    'data: [DONE]\n\n',
  ]);
  expect(text).toContain('event: end');
  expect(text).not.toContain('event: error');
});

// Catches: a valid `data: [DONE]` or final delta lacking a trailing newline at
// EOF being dropped from the buffer and falsely reported as an early end.
test('liveReply flushes EOF buffer when [DONE] has no trailing newline', async () => {
  const text = await collect(['data: {"choices":[{"delta":{"content":"root = Title(\\"EOF\\")"}}]}\n', 'data: [DONE]']);
  expect(text).toContain('EOF');
  expect(text).toContain('event: end');
  expect(text).not.toContain('event: error');
});

// Catches: empty or whitespace-only `data:` heartbeat lines calling JSON.parse('')
// and aborting an otherwise healthy live stream.
test('liveReply skips empty and whitespace-only data: heartbeat lines', async () => {
  const text = await collect([
    ': keep-alive\n\n',
    'data:\n\n',
    'data:   \r\n\n',
    'data: {"choices":[{"delta":{"content":"root = Title(\\"Alive\\")"}}]}\n\n',
    'data: \t\n\n',
    'data: [DONE]\n',
  ]);
  expect(text).toContain('Alive');
  expect(text).toContain('event: end');
  expect(text).not.toContain('event: error');
});

// Catches: mid-stream `chunk.error` silently dropping or leaking the API key to stderr.
test('liveReply emits error and logs without secrets on mid-stream chunk.error', async () => {
  const secret = 'sk-super-secret-live-key';
  const errors: unknown[][] = [];
  const spy = spyOn(console, 'error').mockImplementation((...args) => {
    errors.push(args);
  });
  try {
    const text = await collect(
      [
        'data: {"choices":[{"delta":{"content":"root = "}}]}\n\n',
        'data: {"error":{"code":"overloaded","message":"try again"}}\n\n',
      ],
      200,
      secret,
    );
    expect(text).toContain('event: error');
    expect(text).toContain('stream failed');
    expect(text).not.toContain('overloaded');
    expect(text).not.toContain('event: end');
    expect(errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(errors)).not.toContain(secret);
  } finally {
    spy.mockRestore();
  }
});

// Catches: malformed JSON on a data: line crashing unhandled or leaking the API key.
test('liveReply emits error and logs without secrets on malformed JSON', async () => {
  const secret = 'sk-malformed-json-secret';
  const errors: unknown[][] = [];
  const spy = spyOn(console, 'error').mockImplementation((...args) => {
    errors.push(args);
  });
  try {
    const text = await collect(['data: {not-valid-json\n\n'], 200, secret);
    expect(text).toContain('event: error');
    expect(text).not.toContain('event: end');
    expect(errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(errors)).not.toContain(secret);
  } finally {
    spy.mockRestore();
  }
});

// Catches: upstream HTTP refusals failing to log to stderr or leaking the API key.
test('liveReply logs upstream refusals without leaking the API key', async () => {
  const secret = 'sk-refusal-secret-key';
  const errors: unknown[][] = [];
  const spy = spyOn(console, 'error').mockImplementation((...args) => {
    errors.push(args);
  });
  try {
    const text = await collect(['{"error":{"message":"quota exceeded"}}'], 429, secret);
    expect(text).toContain('event: error');
    expect(text).toContain('rate limiting');
    expect(text).not.toContain('quota exceeded');
    expect(errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(errors)).toContain('HTTP 429');
    expect(JSON.stringify(errors)).not.toContain('quota exceeded');
    expect(JSON.stringify(errors)).not.toContain(secret);
  } finally {
    spy.mockRestore();
  }
});

// Catches: multi-byte UTF-8 characters split across network chunks turning into U+FFFD.
test('liveReply preserves multi-byte UTF-8 sequences split across chunks', async () => {
  const line = 'data: {"choices":[{"delta":{"content":"€42 · 🎉"}}]}\n\ndata: [DONE]';
  const bytes = new TextEncoder().encode(line);
  const euroAt = bytes.indexOf(0xe2);
  const partyAt = bytes.indexOf(0xf0);
  expect(euroAt).toBeGreaterThan(0);
  expect(partyAt).toBeGreaterThan(euroAt);
  const text = await collect([
    bytes.slice(0, euroAt + 1),
    bytes.slice(euroAt + 1, partyAt + 2),
    bytes.slice(partyAt + 2),
  ]);
  expect(text).toContain('€42 · 🎉');
  expect(text).not.toContain('\uFFFD');
  expect(text).toContain('event: end');
  expect(text).not.toContain('event: error');
});

// Catches: `/streams` drifting from StreamList, traversal `?name=` reading outside
// fixtures/streams, `/stream` hanging on client abort, or OPENUI_LOG=1 omitting request logs.
test('serve lists /streams, blocks bad/traversal names, handles /stream abort, and logs under OPENUI_LOG=1', async () => {
  const server = serve(0, null);
  const base = `http://127.0.0.1:${server.port}`;
  const prevLog = process.env.OPENUI_LOG;
  const logs: string[] = [];
  const logSpy = spyOn(console, 'log').mockImplementation((...args) => {
    logs.push(args.map(String).join(' '));
  });
  try {
    process.env.OPENUI_LOG = '1';
    const listed = await fetch(`${base}/streams`);
    expect(listed.status).toBe(200);
    const names = StreamList.parse(await listed.json());
    expect(names).toContain('dashboard');
    expect(names).toEqual([...names].sort());

    for (const bad of ['../package.json', '..%2Fpackage.json', 'sub/dir', 'does-not-exist']) {
      const res = await fetch(`${base}/stream?name=${bad}`);
      expect(res.status).toBe(404);
    }

    const ac = new AbortController();
    const started = performance.now();
    const res = await fetch(`${base}/stream?name=dashboard&speed=0.05`, { signal: ac.signal });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    ac.abort();
    await reader.cancel().catch(() => {});
    expect(performance.now() - started).toBeLessThan(2000);

    expect(logs.some((line) => /^GET \/streams 200 \d+ms$/.test(line))).toBe(true);
    expect(logs.some((line) => /^GET \/stream 404 \d+ms$/.test(line))).toBe(true);
    expect(logs.some((line) => /^GET \/stream 200 \d+ms$/.test(line))).toBe(true);
  } finally {
    if (prevLog === undefined) delete process.env.OPENUI_LOG;
    else process.env.OPENUI_LOG = prevLog;
    logSpy.mockRestore();
    await server.stop(true);
  }
});

// Catches: app.ts's conversation() building a POST /live payload that LiveRequest rejects,
// or including unfinished / non-default turns in the assistant history.
test('buildConversation produces a valid LiveRequest payload', () => {
  const bridge = createOpenUIBridge({ library: defaultLibrary });
  const program = 'root = Col([title])\ntitle = Title("Sales", "lg")\n$filter = "open"\n';
  const finished = bridge.view('default-1', program, true);
  const streaming = bridge.view('default-2', 'root = Col([title])\n', false);
  const views = new Map([
    ['default-1', finished],
    ['default-2', streaming],
  ]);

  const path =
    '/live?e=1' +
    `&m=demo-0&q=${encodeURIComponent('Show order')}` +
    `&m=default-1&q=${encodeURIComponent('Show sales')}` +
    `&m=default-2&q=${encodeURIComponent('Interrupted')}` +
    `&m=default-3&q=${encodeURIComponent('Add weekday chart')}`;

  const built = buildConversation(path, {
    view: (m) => views.get(m),
    program: (m) => bridge.program(m),
  });
  expect(built.message).toBe('default-3');

  const parsed = LiveRequest.parse({ messages: built.messages, edit: built.edit });
  expect(parsed.edit).toBe(true);
  expect(parsed.messages.map((m) => m.role)).toEqual(['user', 'user', 'assistant', 'user', 'user']);
  expect(parsed.messages[2]!.content).toContain('title = Title("Sales", "lg")');
  expect(parsed.messages[2]!.content).toContain('"$filter":"open"');
  expect(parsed.messages.at(-1)).toEqual({ role: 'user', content: 'Add weekday chart' });
});
