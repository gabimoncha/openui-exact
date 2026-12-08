// Catches: the bridge's message-protocol strip (prompt.md §7) leaking a
// `]]>openui:` marker into the program, losing program text, picking the wrong
// `content` section, or showing a program that shrinks while a marker line
// is still arriving.
//
// Cases ported from thesysdev/openui packages/lang-core/src/__tests__/message.test.ts
// (MIT, 3fc8310a) and wenod/openui-lang tests/hostile.rs
// `a_marker_cut_after_a_wide_character` (MIT, ae21983c), run through the
// bridge: `view` takes the raw reply, `program` returns what it parsed. Each
// case also streams one character at a time and must match lang-core's
// parseMessage(prefix, { streaming: true }) at every prefix.
import { describe, expect, test } from 'bun:test';
import { buildMessage, parseMessage } from '@openuidev/lang-core';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import { createOpenUIBridge } from '../../openui-exact/src/bridge/bridge.ts';
import { str } from '../src/drive.ts';
import { ratchetCase, ratchetEntriesExist } from '../src/ratchet.ts';

const SUITE = 'message';

/** The program the bridge reads from a whole reply. */
function program(raw: string): string {
  const bridge = createOpenUIBridge({ library: fixturesLibrary });
  bridge.view('m', raw, true);
  return bridge.program('m');
}

/** The program the bridge holds after `raw` arrived up to `end`, still streaming. */
function streamedTo(raw: string, end: number): string {
  const bridge = createOpenUIBridge({ library: fixturesLibrary });
  for (let i = 1; i <= end; i++) bridge.view('m', raw.slice(0, i), false);
  return bridge.program('m');
}

const header = ']]>openui:content?v=2';
const roundTrip = buildMessage({
  content: 'root = Card([title])\ntitle = TextContent("a ]]>openui:end")',
  context: [{ note: 'rush' }],
  attributes: { library: '@acme/support@1.2.0', note: 'a b!' },
  end: true,
});
const midLine = ']]>openui:content\nroot = A("Broken]]>openui:content?v=2\nroot = B()';

/** id, raw reply, the program when the stream ended. */
const finished: [string, string, string][] = [
  ['round-trip-content', roundTrip, 'root = Card([title])\ntitle = TextContent("a ]]>openui:end")'],
  ['round-trip-trailing-newline', `${roundTrip}\n`, 'root = Card([title])\ntitle = TextContent("a ]]>openui:end")'],
  ['plain-text-byte-for-byte', 'Hi\r\n```openui-lang\nroot = A()\n```\n', 'Hi\r\n```openui-lang\nroot = A()\n```\n'],
  [
    'last-content-wins',
    ']]>openui:content\nold\n]]>openui:context\n{}\n]]>openui:content?v=2\nnew\r\n]]>openui:context\n{"a":',
    'new',
  ],
  ['marker-cut-ended', ']]>openui:content\nroot = A()\n]]>open', 'root = A()\n]]>open'],
  ['content-line-starts-mid-line', `${header}\nroot = A("Broken${header}\nroot = B()\n]]>openui:end`, 'root = B()'],
  [
    'end-before-winning-content',
    ']]>openui:context\n{"$x":1}\n]]>openui:end\n]]>openui:content\nroot = A()',
    'root = A()',
  ],
];

/** id, raw reply, cut points, the program while streaming at each cut. */
const streaming: [string, string, number[], string][] = [
  [
    'marker-cut-mid-stream',
    ']]>openui:content\nroot = A()\n]]>open',
    [']]>openui:content\nroot = A()\n]]>open'.length],
    'root = A()',
  ],
  [
    'mid-line-content-cut-mid-stream',
    midLine,
    [midLine.indexOf(']]>', 3) + 3, midLine.indexOf(']]>', 3) + 14, midLine.indexOf('\nroot = B')],
    'root = A("Broken',
  ],
  [
    'marker-cut-after-wide-character',
    'root = Stack([])\né]]>openui:con',
    ['root = Stack([])\né]]>openui:con'.length],
    'root = Stack([])\né',
  ],
];

const ids: string[] = [];
describe('message protocol strip, through the bridge', () => {
  for (const [id, raw, want] of finished) {
    ids.push(id);
    ratchetCase(SUITE, id, () => {
      const got = program(raw);
      return got === want ? [] : [`program: expected ${str(want)}, got ${str(got)}`];
    });
  }
  for (const [id, raw, cuts, want] of streaming) {
    ids.push(id);
    ratchetCase(SUITE, id, () =>
      cuts.flatMap((end) => {
        const got = streamedTo(raw, end);
        return got === want ? [] : [`at ${end}: expected ${str(want)}, got ${str(got)}`];
      }),
    );
  }
  // Streaming one character at a time agrees with lang-core at every prefix.
  for (const [id, raw] of [...finished, ...streaming]) {
    const oracle = `${id}#every-prefix`;
    ids.push(oracle);
    ratchetCase(SUITE, oracle, () => {
      const bridge = createOpenUIBridge({ library: fixturesLibrary });
      const diffs: string[] = [];
      for (let i = 1; i <= raw.length && diffs.length < 3; i++) {
        bridge.view('m', raw.slice(0, i), false);
        const want = parseMessage(raw.slice(0, i), { streaming: true }).content;
        const got = bridge.program('m');
        if (got !== want) diffs.push(`prefix ${i} ${str(raw.slice(0, i))}: lang-core ${str(want)}, bridge ${str(got)}`);
      }
      return diffs;
    });
  }
  test('the round-trip reply starts with its content marker', () => {
    expect(roundTrip.split('\n')[0]).toBe(
      `]]>openui:content?${new URLSearchParams({ library: '@acme/support@1.2.0', note: 'a b!' }).toString()}`,
    );
  });
  ratchetEntriesExist(SUITE, ids);
});
