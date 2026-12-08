// Catches: the replay server framing its server-sent events so that a client
// reads other text than the recording: a chunk split across events, a newline
// or `data:` inside a chunk breaking an event, a missing `end` event, or
// events that only parse when the network keeps them whole.
//
// The line-splitting cases of thesysdev/openui
// packages/react-headless/src/stream/adapters/__tests__/sseLines.test.ts
// (MIT, 3fc8310a), applied to apps/server/server.ts: its real response for each
// recording is re-cut at every byte, as those cases cut lines mid-token, at a
// brace, and with no final newline, then read with an SSE reader as browsers
// and Exact's `exactStream` read it (one event per blank line, `data:` lines
// joined).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { recordings, readRecording, serve, STREAMS } from '../../../apps/server/server.ts';
import { resolve } from 'node:path';
import { ratchetCase, ratchetEntriesExist } from '../src/ratchet.ts';

const SUITE = 'sse';
const ids: string[] = [];

type Event = { type: string; data: string };

/** Reads server-sent events from network chunks (WHATWG HTML, "Parsing an event stream"). */
function readEvents(chunks: Uint8Array[]): Event[] {
  const decoder = new TextDecoder();
  let buffer = '';
  const events: Event[] = [];
  let type = '';
  let data: string[] = [];
  const line = (l: string) => {
    if (l === '') {
      if (data.length) events.push({ type: type || 'message', data: data.join('\n') });
      type = '';
      data = [];
      return;
    }
    if (l.startsWith(':')) return;
    const colon = l.indexOf(':');
    const field = colon < 0 ? l : l.slice(0, colon);
    let value = colon < 0 ? '' : l.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') type = value;
    else if (field === 'data') data.push(value);
  };
  const lines = (final: boolean) => {
    const parts = buffer.split(/\r\n|\r|\n/);
    buffer = final ? '' : (parts.pop() ?? '');
    for (const l of final ? parts.filter((_, i) => i < parts.length - 1 || parts[i] !== '') : parts) line(l);
  };
  for (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true });
    lines(false);
  }
  buffer += decoder.decode();
  lines(true);
  return events;
}

let server: ReturnType<typeof serve>;
beforeAll(() => {
  server = serve(0);
});
afterAll(() => server.stop(true));

async function body(name: string): Promise<Uint8Array> {
  const response = await fetch(`http://127.0.0.1:${server.port}/stream?name=${name}&speed=100000`);
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  return new Uint8Array(await response.arrayBuffer());
}

const names = await recordings();

describe('apps/server SSE framing', () => {
  test('there is a recording to replay', () => expect(names.length).toBeGreaterThan(0));

  for (const name of names) {
    ids.push(`${name}/whole`);
    ratchetCase(SUITE, `${name}/whole`, async () => {
      const { chunks } = await readRecording(resolve(STREAMS, `${name}.jsonl`));
      const events = readEvents([await body(name)]);
      expect(events.at(-1)?.type).toBe('end');
      const data = events.filter((e) => e.type === 'message').map((e) => (JSON.parse(e.data) as { t: string }).t);
      expect(data).toEqual(chunks.map((c) => c.text));
      return [];
    });

    ids.push(`${name}/cut-anywhere`);
    ratchetCase(SUITE, `${name}/cut-anywhere`, async () => {
      const bytes = await body(name);
      const whole = readEvents([bytes]);
      // Two pieces cut at each byte (a line split mid-token, a JSON event split at a brace) …
      for (let at = 1; at < bytes.length; at++) {
        expect(readEvents([bytes.subarray(0, at), bytes.subarray(at)])).toEqual(whole);
      }
      // … and one byte at a time, which also splits multi-byte characters.
      expect(readEvents([...bytes].map((b) => Uint8Array.of(b)))).toEqual(whole);
      return [];
    });
  }
  ratchetEntriesExist(SUITE, ids);
});
