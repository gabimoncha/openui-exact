// Live mode's settings from the environment, and its reply stream against a
// local mock of the Chat Completions API.
import { expect, test } from 'bun:test';
import { DEFAULT_MODEL, GATEWAY_URL, liveConfig, liveReply, OPENAI_DEFAULT_MODEL } from './live.ts';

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

// Catches: an OpenAI or OpenUI key that leaves live mode off, a gateway key
// that loses its place first, or a base URL whose trailing slash doubles.
test('liveConfig reads the gateway key first, then OpenUI, then OpenAI', () => {
  expect(liveConfig({})).toBeNull();
  expect(liveConfig({ AI_GATEWAY_API_KEY: 'g', OPENAI_API_KEY: 'o' })).toEqual({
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
  expect(liveConfig({ OPENAI_API_KEY: ' o ', OPENAI_MODEL: 'gpt-x' })).toEqual({
    key: 'o',
    model: 'gpt-x',
    url: 'https://api.openai.com/v1/chat/completions',
    gateway: false,
  });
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
