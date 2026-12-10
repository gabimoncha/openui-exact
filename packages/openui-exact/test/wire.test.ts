// Wire schemas: message protocol markers and frames against lang-core's
// parseMessage / buildMessage, wireJsonSchemas(), and SSE framing round-trips
// through readSseEvent and foldStreamEvent.
import { expect, test } from 'bun:test';
import {
  buildMessage,
  foldStreamEvent,
  interrupted,
  MessageFrame,
  MessageMarker,
  ParsedMessage,
  parseMessage,
  readSseEvent,
  sseText,
  wireJsonSchemas,
  type OpenUIStream,
  type SseEvent,
  type StreamEvent,
} from '../src/index.ts';

/** Turns one SSE frame from `sseText` back into the `StreamEvent` Exact hands `exactStream`. */
function parseSseFrame(frame: string): StreamEvent {
  let type = 'message';
  const dataLines: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) type = line.slice('event:'.length).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice('data:'.length).trimStart());
  }
  return { type, data: dataLines.join('\n') };
}

// Catches: marker regex drifting from the protocol's section kinds or accepting
// malformed lines, or MessageFrame accepting extra keys or unknown kinds.
test('MessageMarker and MessageFrame validate protocol lines and sections', () => {
  for (const ok of [
    ']]>openui:content',
    ']]>openui:content?lang=openui&version=1',
    ']]>openui:context',
    ']]>openui:end',
  ]) {
    expect(MessageMarker.parse(ok)).toBe(ok);
  }
  for (const bad of [']]>openui:unknown', 'openui:content', ']]>openui:content extra', ']]>openui:content\nnext']) {
    expect(MessageMarker.safeParse(bad).success).toBe(false);
  }

  expect(MessageFrame.parse({ kind: 'content', attributes: { lang: 'openui' }, body: 'root = Title("Hi")' })).toEqual({
    kind: 'content',
    attributes: { lang: 'openui' },
    body: 'root = Title("Hi")',
  });
  expect(MessageFrame.parse({ kind: 'context', body: '{"state":{}}' })).toEqual({
    kind: 'context',
    body: '{"state":{}}',
  });
  expect(MessageFrame.parse({ kind: 'end' })).toEqual({ kind: 'end' });
  expect(MessageFrame.safeParse({ kind: 'end', extra: true }).success).toBe(false);
  expect(MessageFrame.safeParse({ kind: 'other' }).success).toBe(false);
});

// Catches: ParsedMessage drifting from @openuidev/lang-core's parseMessage output shape.
test('ParsedMessage matches lang-core parseMessage across plain, built, attributed, and raw-context messages', () => {
  const plain = ParsedMessage.parse(parseMessage('root = Title("Hello")'));
  expect(plain).toEqual({
    content: 'root = Title("Hello")',
    context: null,
    attributes: {},
    end: false,
  });

  const built = buildMessage({ content: 'root = Title("Hi")', context: { state: { count: 2 } } });
  const markerLines = built.split('\n').filter((line) => line.startsWith(']]>openui:'));
  expect(markerLines.length).toBeGreaterThan(0);
  for (const line of markerLines) expect(MessageMarker.parse(line)).toBe(line);
  const parsedBuilt = ParsedMessage.parse(parseMessage(built));
  expect(parsedBuilt.content).toBe('root = Title("Hi")');
  expect(parsedBuilt.context).toEqual({ state: { count: 2 } });

  const framed = [
    ']]>openui:content?lang=openui&mode=patch',
    'root = Title("Patched")',
    ']]>openui:context',
    'plain text context',
    ']]>openui:end',
  ].join('\n');
  expect(ParsedMessage.parse(parseMessage(framed))).toEqual({
    content: 'root = Title("Patched")',
    context: 'plain text context',
    attributes: { lang: 'openui', mode: 'patch' },
    end: true,
  });
});

// Catches: a wire schema that fails JSON Schema generation or drops an exported schema name.
test('wireJsonSchemas emits JSON Schema objects for every wire schema', () => {
  const schemas = wireJsonSchemas();
  const expected = [
    'SseChunk',
    'SseError',
    'SseEvent',
    'StreamList',
    'MessageMarker',
    'MessageFrame',
    'ParsedMessage',
    'RecordingHeader',
    'RecordingChunk',
    'LibrarySpec',
  ];
  expect(Object.keys(schemas).sort()).toEqual(expected.sort());
  for (const name of expected) {
    const schema = schemas[name] as Record<string, unknown>;
    expect(typeof schema).toBe('object');
    expect(schema).not.toBeNull();
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  }
});

// Catches: sseText / readSseEvent / foldStreamEvent losing newlines, misreading end/error,
// or failing to distinguish host-interrupted streams from server error events.
test('sseText round-trips message, end, error, and interrupted through foldStreamEvent', () => {
  const state: OpenUIStream = { text: '', done: false, chunks: 0, error: '' };
  const events: SseEvent[] = [
    { event: 'message', data: { t: 'root = Col([a])\n' } },
    { event: 'message', data: { t: 'a = Title("Hi")\n' } },
    { event: 'end', data: '' },
  ];

  let folded = state;
  for (const ev of events) {
    const raw = parseSseFrame(sseText(ev));
    expect(readSseEvent(raw.type, raw.data)).toEqual(ev);
    folded = foldStreamEvent(state, raw);
  }
  expect(folded).toEqual({
    text: 'root = Col([a])\na = Title("Hi")\n',
    done: true,
    chunks: 2,
    error: '',
  });
  // Once done, subsequent events leave the folded stream untouched.
  expect(foldStreamEvent(state, parseSseFrame(sseText({ event: 'message', data: { t: 'ignored' } })))).toEqual(folded);

  const errState: OpenUIStream = { text: '', done: false, chunks: 0, error: '' };
  const errEvent: SseEvent = { event: 'error', data: { message: 'rate limited' } };
  const rawErr = parseSseFrame(sseText(errEvent));
  expect(readSseEvent(rawErr.type, rawErr.data)).toEqual(errEvent);
  expect(interrupted(rawErr)).toBe('');
  const afterErr = foldStreamEvent(errState, rawErr);
  expect(afterErr).toEqual({ text: '', done: false, chunks: 0, error: 'rate limited' });
  expect(foldStreamEvent(errState, parseSseFrame(sseText({ event: 'end', data: '' })))).toEqual(afterErr);

  const cutState: OpenUIStream = { text: 'partial', done: false, chunks: 1, error: '' };
  const hostCut: StreamEvent = { type: 'error', data: '', kind: 'closed' };
  expect(interrupted(hostCut)).toBe('interrupted');
  expect(foldStreamEvent(cutState, hostCut)).toEqual({
    text: 'partial',
    done: false,
    chunks: 1,
    error: 'interrupted',
  });
});
