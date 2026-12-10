// Live mode's settings from the environment, and its reply stream against a
// local mock of the Chat Completions API.
import { expect, test } from 'bun:test';
import { DEFAULT_MODEL, GATEWAY_URL, liveConfig, liveReply, OPENAI_DEFAULT_MODEL } from './live.ts';
import { serve } from './server.ts';

async function collect(chunks: string[]) {
  const server = Bun.serve({
    port: 0,
    fetch() {
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const c of chunks) controller.enqueue(encoder.encode(c));
            controller.close();
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    },
  });
  try {
    const res = await liveReply(
      { key: 'test-key', model: 'test/model', url: `http://127.0.0.1:${server.port}/v1/chat/completions` },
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
