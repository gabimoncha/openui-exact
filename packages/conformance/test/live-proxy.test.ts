// Catches: the replay server's live mode sending the gateway something other
// than the library's system prompt and the demo's conversation, dropping or
// re-cutting the model's `choices[0].delta.content`, leaving the reader
// waiting when the gateway refuses (403, 429, 5xx) instead of ending with an
// `error` event, and offering live mode without a key. The gateway is a local
// mock that answers as OpenAI's streaming Chat Completions do; no key is used.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { liveConfig } from '../../../apps/server/live.ts';
import { serve } from '../../../apps/server/server.ts';
import {
  createOpenUIBridge,
  defaultLibrary,
  foldStreamEvent,
  generatePrompt,
  readSseEvent,
} from '../../openui-exact/src/index.ts';

const DELTAS = [
  'root = Col([ti',
  'tle, go])\ntitle = Title("Hel',
  '',
  'lo")\ngo = Button("Continue", @ToAssistant("More"))\n',
];
const chunkLine = (delta: object) => `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`;
/** OpenAI's streaming Chat Completions body: a role delta, the content deltas, then `[DONE]`. */
const OPENAI_STREAM = [
  chunkLine({ role: 'assistant' }),
  ...DELTAS.map((content) => chunkLine({ content })),
  'data: [DONE]\n\n',
].join('');
let status = 200;
let seen: {
  authorization: string | null;
  body: { model: string; stream: boolean; messages: { role: string; content: string }[] };
} | null = null;

const upstream = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    seen = { authorization: request.headers.get('authorization'), body: await request.json() };
    if (status !== 200) return Response.json({ error: { message: 'mock refusal' } }, { status });
    // Cut the body mid-line, as a network does.
    const bytes = new TextEncoder().encode(OPENAI_STREAM);
    const body = new ReadableStream({
      start(controller) {
        for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.slice(at, at + 7));
        controller.close();
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  },
});

const LIVE_TOKEN = 'test-live-token';
const config = { key: 'test-key', model: 'mock/model', url: `http://127.0.0.1:${upstream.port}/v1/chat/completions` };
let server: ReturnType<typeof serve>;
let keyless: ReturnType<typeof serve>;
beforeAll(() => {
  server = serve(0, config, LIVE_TOKEN);
  keyless = serve(0, null);
});
afterAll(() => {
  server.stop(true);
  keyless.stop(true);
  upstream.stop(true);
});

/** The proxy's events, read as the demo's `exactStream` reads them. */
async function events(port: number | undefined, edit = false) {
  const response = await fetch(`http://127.0.0.1:${port}/live`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-openui-token': LIVE_TOKEN },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Say hello' }], edit }),
  });
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  return (await response.text())
    .split('\n\n')
    .filter((block) => block.trim() && !block.startsWith(':'))
    .map((block) => {
      const type = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
      return { type, data: /^data: (.*)$/m.exec(block)?.[1] ?? '' };
    });
}

describe('apps/server live mode', () => {
  test('each gateway delta reaches the bridge and only the end event enables a follow-up', async () => {
    status = 200;
    const reply = await events(server.port);
    expect(reply.map(({ type, data }) => readSseEvent(type, data))).toEqual([
      ...DELTAS.filter(Boolean).map((t) => ({ event: 'message' as const, data: { t } })),
      { event: 'end', data: '' },
    ]);
    const { openuiView, openuiAct } = createOpenUIBridge({ library: defaultLibrary, verify: true }).sources;
    let stream = { text: '', chunks: 0, done: false, error: '' };
    const view = () => openuiView(['m', stream.text, stream.done, '']);
    const end = reply.pop()!;
    for (const event of reply) {
      stream = foldStreamEvent(stream, event);
      view();
    }
    const button = view().nodes.find((n) => n.type === 'Button');
    if (!button) throw new Error('the streamed reply did not render its button');
    expect(button.disabled).toBe(true);
    expect((await openuiAct(['m', button.id, 'press', ''])).ok).toBe(false);
    stream = foldStreamEvent(stream, end);
    expect(view().errors).toEqual([]);
    expect((await openuiAct(['m', button.id, 'press', ''])).ok).toBe(true);
    expect(view().events.map((event) => [event.type, event.message])).toEqual([['continue_conversation', 'More']]);
    expect(seen?.authorization).toBe('Bearer test-key');
    expect(seen?.body.model).toBe('mock/model');
    expect(seen?.body.stream).toBe(true);
    expect(seen?.body.messages).toEqual([
      { role: 'system', content: generatePrompt(defaultLibrary) },
      { role: 'user', content: 'Say hello' },
    ]);
  });

  test('an edit asks with the edit-mode system prompt', async () => {
    status = 200;
    await events(server.port, true);
    expect(seen?.body.messages[0]?.content).toBe(generatePrompt(defaultLibrary, { editMode: true }));
  });

  for (const refused of [403, 429, 503]) {
    test(`a ${refused} from the gateway ends the stream with a safe error event`, async () => {
      status = refused;
      const got = await events(server.port);
      expect(got).toHaveLength(1);
      const { type, data } = got[0]!;
      expect(readSseEvent(type, data).event).toBe('error');
      expect(data).not.toContain('mock refusal');
    });
  }

  test('without a key, live mode is off and refuses', async () => {
    expect(liveConfig({})).toBeNull();
    expect(await (await fetch(`http://127.0.0.1:${keyless.port}/live`)).json()).toEqual({
      available: false,
      model: '',
    });
    const post = await fetch(`http://127.0.0.1:${keyless.port}/live`, { method: 'POST', body: '{}' });
    expect(post.status).toBe(404);
  });

  test('a request that is not a conversation is refused', async () => {
    const post = await fetch(`http://127.0.0.1:${server.port}/live`, {
      method: 'POST',
      headers: { 'x-openui-token': LIVE_TOKEN },
      body: JSON.stringify({ messages: [{ role: 'assistant', content: 'x' }], edit: false }),
    });
    expect(post.status).toBe(400);
  });

  test('standalone serve() auto-generates a live token and rejects unauthenticated POST /live', async () => {
    const standalone = serve(0, config);
    try {
      const post = await fetch(`http://127.0.0.1:${standalone.port}/live`, {
        method: 'POST',
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], edit: false }),
      });
      expect(post.status).toBe(401);
    } finally {
      standalone.stop(true);
    }
  });
});
