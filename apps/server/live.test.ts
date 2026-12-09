// Catches a live gateway stream that closes before `data: [DONE]` being
// reported as a completed reply (`event: end`) instead of an error.
import { expect, test } from 'bun:test';
import { liveReply } from './live.ts';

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

test('liveReply emits error when upstream closes before [DONE]', async () => {
  const text = await collect(['data: {"choices":[{"delta":{"content":"root = Title(\\"Hi\\")"}}]}\n\n']);
  expect(text).toContain('event: error');
  expect(text).toContain('the model stream ended early');
  expect(text).not.toContain('event: end');
});

test('liveReply emits end when upstream sends [DONE]', async () => {
  const text = await collect([
    'data: {"choices":[{"delta":{"content":"root = Title(\\"Hi\\")"}}]}\n\n',
    'data: [DONE]\n\n',
  ]);
  expect(text).toContain('event: end');
  expect(text).not.toContain('event: error');
});
