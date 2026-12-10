// The bridge, driven as the demo drives it: the recorded order stream fed one
// chunk at a time, then presses and edits.
import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import type { ElementNode, EvaluationContext } from '@openuidev/lang-core';
import { readRecording } from '../../../apps/server/server.ts';
import { flatten } from '../src/bridge/flatten.ts';
import { MAX_CHAIN, NestingGuard } from '../src/bridge/guard.ts';
import {
  assertValidView,
  createOpenUIBridge,
  defaultLibrary,
  extendLibrary,
  fixturesLibrary,
  foldStreamEvent,
  SLOW_TURN_MS,
  streamProgram,
  type BridgeTraceEvent,
  type NodeFields,
  type OpenUIBridge,
  type OpenUIStream,
  type OpenUIView,
  type StreamEvent,
  type StreamInit,
} from '../src/index.ts';

const recording = await readRecording(resolve(import.meta.dir, '../../../fixtures/streams/order.jsonl'));
const program = recording.chunks.map((c) => c.text).join('');

function stream(message = 'm') {
  const bridge = createOpenUIBridge({ library: fixturesLibrary });
  const views: OpenUIView[] = [];
  let text = '';
  for (const chunk of recording.chunks) {
    text += chunk.text;
    views.push(bridge.view(message, text, false));
  }
  views.push(bridge.view(message, text, true));
  return { bridge, views, final: views.at(-1)! };
}

/** A node by the testId an agent uses, `<message>:<component id>`. */
const node = (view: OpenUIView, component: string) =>
  view.nodes.find((n) => n.testId === `${view.message}:${component}`);

/** Streams `text` one character at a time from `from`, then ends it. */
function trickle(bridge: OpenUIBridge, message: string, text: string, from = 0): OpenUIView[] {
  const views: OpenUIView[] = [];
  for (let i = from + 1; i <= text.length; i++) views.push(bridge.view(message, text.slice(0, i), false));
  views.push(bridge.view(message, text, true));
  return views;
}

/** The id of the Text inside the card `Card("Later", …)`, whose component id is `root.0`. */
const inCard = (v: OpenUIView) => v.nodes.find((n) => n.type === 'Text' && n.parent.endsWith('/root.0'))?.id;

const textLabels = (v: OpenUIView) => v.nodes.filter((n) => n.type === 'Text').map((n) => n.label);

const press = (bridge: OpenUIBridge, view: OpenUIView, component: string) =>
  bridge.act(view.message, node(view, component)!.id, 'press', '');

describe('streaming', () => {
  test('the tree grows chunk by chunk and no node id is ever retired', () => {
    const { views, final } = stream();
    // Catches a reparse that renumbers ids, which would recreate every view per chunk.
    expect(views.map((v) => v.perf.retired).reduce((a, b) => a + b)).toBe(0);
    const counts = views.map((v) => v.nodes.length);
    expect(counts.some((c, i) => i > 0 && c > (counts[i - 1] ?? 0) && c < final.nodes.length)).toBe(true);
    expect(final.errors).toEqual([]);
    expect(final.streaming).toBe(false);
  });

  test('children of each node are contiguous rows in breadth-first order', () => {
    const { final } = stream();
    for (const n of final.nodes) {
      const children = final.nodes.slice(n.childStart, n.childStart + n.childCount);
      expect(children.every((c) => c.parent === n.id)).toBe(true);
    }
    expect(final.nodes.filter((n) => n.parent === '').map((n) => n.id)).toEqual(['root']);
  });

  test('controls are disabled while the message streams', () => {
    const { views, final } = stream();
    const mid = views.find((v) => node(v, 'pick'))!;
    expect(node(mid, 'pick')?.disabled).toBe(true);
    expect(node(final, 'pick')?.disabled).toBe(false);
  });

  test('companion tables carry the table and the metrics', () => {
    const { final } = stream();
    const items = node(final, 'items')!;
    expect(items.family).toBe('table');
    expect(final.table[items.props]?.columns.map((c) => c.cells)).toEqual([
      ['Tea', 'Cups', 'Tray'],
      ['2', '4', '1'],
    ]);
  });

  test('a reference that arrives later elsewhere keeps the ids already drawn', () => {
    // Bug: ids were numbered page-wide, so `first` resolving later took `shared`'s
    // plain id and the card's child became `shared#2`, remounting it.
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const a = bridge.view('k', 'root = Stack([first, Card("Later", [shared])])\nshared = Text("hi")\n', false);
    const b = bridge.view(
      'k',
      'root = Stack([first, Card("Later", [shared])])\nshared = Text("hi")\nfirst = Stack([shared])\n',
      true,
    );
    expect(inCard(a)).toBeDefined();
    expect(inCard(b)).toBe(inCard(a));
    expect(b.perf.retired).toBe(0);
  });

  test('each @Each item draws its own children', () => {
    // Bug: a container reused from an earlier repeat on the page kept that
    // repeat's child elements, so every card showed the first card's text.
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text = 'root = Stack(@Each(items, "it", Card("c", [Text(it.t)])))\nitems = [{t: "a"}, {t: "b"}, {t: "c"}]\n';
    expect(textLabels(bridge.view('each', text, true))).toEqual(['a', 'b', 'c']);
    expect(textLabels(trickle(createOpenUIBridge({ library: fixturesLibrary }), 'each', text).at(-1)!)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  test('a marker cut across chunks never shrinks the program', () => {
    // Bug: the last program line could drop while `]]>openui:end` arrived in
    // pieces. Only the line end before the marker leaves (prompt.md §7.1).
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const marked = ']]>openui:content?library=fixtures%401.0.0\nroot = Stack([Text("hi")])\n]]>openui:end\n';
    let longest = 0;
    for (let i = 1; i <= marked.length; i++) {
      const view = bridge.view('f', marked.slice(0, i), false);
      const length = bridge.program('f').trimEnd().length;
      expect(length).toBeGreaterThanOrEqual(longest);
      longest = length;
      if (length > 0) expect(view.perf.chunks).toBeGreaterThan(0);
    }
    expect(bridge.program('f')).toBe('root = Stack([Text("hi")])');
    expect(bridge.view('f', marked, true).nodes.map((n) => n.type)).toEqual(['Stack', 'Text']);
  });
});

describe('actions', () => {
  test('a press runs @Set at tap time and the next view shows the new state', async () => {
    const { bridge, final } = stream();
    expect(node(final, 'order.0')?.label).toBe('a');
    expect((await press(bridge, final, 'pick')).ok).toBe(true);
    const after = bridge.view('m', program, true);
    expect(node(after, 'order.0')?.label).toBe('b');
    expect(after.state).toEqual([{ name: '$sel', value: '"b"' }]);
  });

  test('@ToAssistant becomes a host event; presses wait for the stream to end', async () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const mid = bridge.view('m', program, false);
    expect((await press(bridge, mid, 'save')).ok).toBe(false);
    const end = bridge.view('m', program, true);
    expect((await press(bridge, end, 'save')).ok).toBe(true);
    expect(bridge.view('m', program, true).events[0]).toMatchObject({
      seq: 1,
      type: 'continue_conversation',
      message: 'Save order',
    });
  });

  test('an action runs every step even when an earlier step hides its button', async () => {
    // Bug: steps after the first were read from the rendered tree, so once @Set hid
    // the button, @ToAssistant was skipped and the press still reported ok.
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text =
      '$done = false\nroot = Stack([$done ? Text("Thanks") : submit])\nsubmit = Button("Submit", Action([@Set($done, true), @ToAssistant("Submitted")]))\n';
    const view = bridge.view('h', text, true);
    expect((await press(bridge, view, 'submit')).ok).toBe(true);
    const after = bridge.view('h', text, true);
    expect(after.events.map((e) => e.message)).toEqual(['Submitted']);
    expect(after.nodes.map((n) => n.label)).toContain('Thanks');
  });

  test('a later step reads the state an earlier step of the same action wrote', async () => {
    // Bug: the plan was evaluated before the tap, so @ToAssistant sent the old $v.
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text = '$v = "old"\nroot = Stack([go])\ngo = Button("Go", Action([@Set($v, "latest"), @ToAssistant($v)]))\n';
    const view = bridge.view('s', text, true);
    await press(bridge, view, 'go');
    expect(bridge.view('s', text, true).events.map((e) => e.message)).toEqual(['latest']);
  });

  test('an edit writes the field and its bound $variable', async () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text = '$q = ""\nroot = Stack([Form("f", [q]), Text($q)])\nq = Input("query", "Search", $q)\n';
    const view = bridge.view('e', text, true);
    expect((await bridge.act('e', node(view, 'q')!.id, 'edit', 'tea')).ok).toBe(true);
    const after = bridge.view('e', text, true);
    expect(after.form[0]).toMatchObject({ form: 'f', name: 'query', value: 'tea' });
    expect(after.nodes.find((n) => n.type === 'Text')?.label).toBe('tea');
  });

  test('edits wait for the stream to end, and a bound field shows what an action set', async () => {
    // Bugs: an edit went through mid-stream; a bound field kept the typed value
    // after @Set changed its variable.
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text =
      '$q = ""\nroot = Stack([q, clear])\nq = Input("query", "Search", $q)\nclear = Button("Clear", @Set($q, "none"))\n';
    const mid = bridge.view('b', text, false);
    expect((await bridge.act('b', node(mid, 'q')!.id, 'edit', 'early')).ok).toBe(false);
    const view = bridge.view('b', text, true);
    await bridge.act('b', node(view, 'q')!.id, 'edit', 'tea');
    await press(bridge, view, 'clear');
    expect(bridge.view('b', text, true).form[0]?.value).toBe('none');
  });
});

describe('cost per chunk', () => {
  test('adapter calls follow the change, not the page', () => {
    // Bug: every chunk adapted every node, so a 500-node page cost 500 calls per chunk.
    let calls = 0;
    const counted = {
      ...fixturesLibrary,
      adapters: Object.fromEntries(
        Object.entries(fixturesLibrary.adapters).map(([name, adapter]) => [
          name,
          { ...adapter, adapt: (ctx: Parameters<typeof adapter.adapt>[0]) => (calls++, adapter.adapt(ctx)) },
        ]),
      ),
    };
    const bridge = createOpenUIBridge({ library: counted });
    const rows = Array.from({ length: 499 }, (_, i) => `t${i} = Text("row ${i}")`).join('\n');
    const settled = `root = Stack([${Array.from({ length: 499 }, (_, i) => `t${i}`).join(', ')}, tail])\n${rows}\n`;
    bridge.view('c', settled, false);
    calls = 0;
    const views = trickle(bridge, 'c', `${settled}tail = Text("${'x'.repeat(80)}")\n`, settled.length);
    expect(views.at(-1)?.nodes.length).toBe(501);
    // Each chunk re-adapts the growing tail and the root whose child list it is in.
    expect(calls / views.length).toBeLessThanOrEqual(3);
  });

  test('an @Each list that streams in adapts only its new rows', () => {
    // Bug: the adapter memo was keyed by component id, so the rows of one
    // @Each overwrote each other and every row adapted again on each chunk.
    let calls = 0;
    const counted = {
      ...fixturesLibrary,
      adapters: Object.fromEntries(
        Object.entries(fixturesLibrary.adapters).map(([name, adapter]) => [
          name,
          { ...adapter, adapt: (ctx: Parameters<typeof adapter.adapt>[0]) => (calls++, adapter.adapt(ctx)) },
        ]),
      ),
    };
    const items = Array.from({ length: 100 }, (_, i) => `{t: "row ${i}"}`).join(', ');
    const views = trickle(
      createOpenUIBridge({ library: counted }),
      'e',
      `root = Stack(@Each(items, "it", Card(it.t, [Text(it.t)])))\nitems = [${items}]\n`,
    );
    expect(views.at(-1)?.nodes.length).toBe(201);
    expect(calls / views.length).toBeLessThanOrEqual(3);
  });

  test('a streamed @Each page equals the same text rendered whole, at every chunk', () => {
    // Guards the reuse of evaluated @Each rows: a reused row must never be stale.
    const items = Array.from({ length: 12 }, (_, i) => `{t: "r${i}", n: ${i}}`).join(', ');
    const text = `root = Stack([Stack(@Each(items, "it", Card(it.t, [Text(it.t + " " + it.n), Tag(it.n > 5 ? "big" : "small")]))), Text(Upper(items[0].t))])\nitems = [${items}]\n`;
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    for (let i = 1; i <= text.length; i++) {
      const streamed = bridge.view('s', text.slice(0, i), i === text.length);
      const whole = createOpenUIBridge({ library: fixturesLibrary }).view('s', text.slice(0, i), i === text.length);
      expect({ ...streamed, revision: 0, perf: null }).toEqual({ ...whole, revision: 0, perf: null });
    }
  });

  test('@Each rows follow the state their list and their template read', async () => {
    const text =
      '$items = [{t: "a"}]\n$suffix = ""\nroot = Stack([Stack(@Each($items, "it", Text(it.t + $suffix))), add])\nadd = Button("Add", Action([@Set($items, [{t: "a"}, {t: "b"}]), @Set($suffix, "!")]))\n';
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const view = bridge.view('st', text, true);
    expect(textLabels(view)).toEqual(['a']);
    await press(bridge, view, 'add');
    expect(textLabels(bridge.view('st', text, true))).toEqual(['a!', 'b!']);
  });

  test('an @Each list that fails to evaluate is a runtime error, and its siblings still draw', () => {
    // Bug: the reuse of @Each rows evaluated the list outside its fallback, so the error aborted the view.
    const text =
      'root = Stack([Text("Still here"), Stack(@Each({a: ["first"]}[$pick], "it", Text(it)))])\n$pick = {toString: "a"}\n';
    const view = createOpenUIBridge({ library: fixturesLibrary }).view('f', text, true);
    expect(textLabels(view)).toEqual(['Still here']);
    expect(view.errors.map((e) => e.code)).toContain('runtime-error');
  });
});

/** Plays `events` through `streamProgram`'s `exactStream` mapper, as Exact's fetch does, and answers its last state. */
async function play(events: StreamEvent[]): Promise<OpenUIStream> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: { exactStream: (e: StreamEvent) => OpenUIStream }) => {
    let last: OpenUIStream | undefined;
    for (const event of events) last = init.exactStream(event);
    return last;
  }) as unknown as typeof fetch;
  try {
    return await streamProgram('http://replay/streams/x', 1);
  } finally {
    globalThis.fetch = real;
  }
}

describe('streamProgram', () => {
  // Bug: a server's `event: error` (a rate limit) marked the stream done with no
  // error, so a cut-off reply read as finished.
  test("a server's error event leaves the stream not done, with its reason", async () => {
    const chunk = { type: 'message', data: JSON.stringify({ t: 'root = ' }) };
    const error = { type: 'error', data: JSON.stringify({ message: 'rate limited' }) };
    expect(await play([chunk, error])).toEqual({ text: 'root = ', done: false, chunks: 1, error: 'rate limited' });
    expect((await play([{ type: 'error', data: 'upstream 502' }])).error).toBe('upstream 502');
    expect(await play([chunk, { type: 'end', data: '' }])).toMatchObject({ done: true, error: '' });
  });

  // Bug: malformed message frames threw from JSON.parse or appended "undefined".
  test('malformed message frames set error without throwing or appending undefined', () => {
    for (const data of ['{bad json', '{}', '{"t":42}', 'null', '"plain"']) {
      const state: OpenUIStream = { text: 'ok', done: false, chunks: 1, error: '' };
      const after = foldStreamEvent(state, { type: 'message', data });
      expect(after.error).not.toBe('');
      expect(after.done).toBe(false);
      expect(after.text).toBe('ok');
      expect(after.chunks).toBe(1);
    }
  });

  test('forwards optional request init to host fetch', async () => {
    const real = globalThis.fetch;
    let seenUrl = '';
    let seenInit: (StreamInit & { exactStream?: unknown }) | undefined;
    globalThis.fetch = (async (url: string, init: StreamInit & { exactStream: (e: StreamEvent) => OpenUIStream }) => {
      seenUrl = url;
      seenInit = init;
      return init.exactStream({ type: 'end', data: '' });
    }) as unknown as typeof fetch;
    try {
      const result = await streamProgram('http://replay/streams/x', 2, {
        method: 'POST',
        headers: { authorization: 'Bearer tok' },
        body: '{"prompt":"hi"}',
      });
      expect(seenUrl).toBe('http://replay/streams/x?run=2');
      expect(seenInit?.method).toBe('POST');
      expect(seenInit?.headers).toEqual({ authorization: 'Bearer tok' });
      expect(seenInit?.body).toBe('{"prompt":"hi"}');
      expect(typeof seenInit?.exactStream).toBe('function');
      expect(result.done).toBe(true);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('edit patches', () => {
  // Bug: the merge was cached by message id, so a patch revised under the same
  // id still drew the first patch's page.
  test('a revised patch under the same message id draws the revised page', () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    bridge.view('b', 'root = Stack([t])\nt = Text("before")\n', true);
    expect(textLabels(bridge.view('e', 't = Text("first")\n', true, 'b'))).toEqual(['first']);
    expect(textLabels(bridge.view('e', 't = Text("second")\n', true, 'b'))).toEqual(['second']);
  });

  // Bug: reusing an edit message id over a different base merged the new
  // program but kept the previous base's runtime state.
  test('reusing an edit message id over another base adopts that base state', async () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const a = bridge.view(
      'a',
      '$sel = "A"\nroot = Stack([Text($sel), go])\ngo = Button("Go", @Set($sel, "A2"))\n',
      true,
    );
    await press(bridge, a, 'go');
    bridge.view('b', '$sel = "B"\nroot = Stack([Text($sel)])\n', true);
    expect(textLabels(bridge.view('e', 'note = Text("p")\n', true, 'a'))).toEqual(['A2']);
    expect(textLabels(bridge.view('e', 'note = Text("p")\n', true, 'b'))).toEqual(['B']);
  });

  // Bug: the base page drawn while its patch streamed kept its controls
  // enabled, so a press ran on a page about to be replaced.
  test("the base page shows with its controls disabled while the patch streams, and the base's own view stays live", () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const base = bridge.view('b', 'root = Stack([go])\ngo = Button("Go", @ToAssistant("go"))\n', true);
    const streaming = bridge.view('e', 'root = Stack([go', false, 'b');
    expect(streaming.nodes.every((n) => n.disabled)).toBe(true);
    expect(bridge.view('e', 'root = Stack([go', false, 'b')).toBe(streaming);
    expect(base.nodes.some((n) => n.disabled)).toBe(false);
  });
});

/** A Stack of ten uses of statement `x`. */
const ten = (x: string) => `Stack([${Array(10).fill(x).join(', ')}])`;

describe('the element ceiling', () => {
  // Bug: a page that fans out through shared statements was flattened whole,
  // every row allocated and kept in the adapter memo, before the ceiling check
  // threw it away.
  test('stops flattening at the ceiling and keeps no memo', () => {
    const text = `root = ${ten('a')}\na = ${ten('b')}\nb = ${ten('c')}\nc = ${ten('d')}\nd = ${ten('e')}\ne = Text("x")\n`;
    let root: ElementNode | null = null;
    let ctx: EvaluationContext | undefined;
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      inspect: (_message, render) => ({ root, ctx } = render),
    });
    expect(bridge.view('m', text, true).errors.map((e) => e.code)).toEqual(['too-large']);
    const flat = flatten({
      root,
      library: fixturesLibrary,
      message: 'm',
      streaming: false,
      ctx: ctx!,
      field: () => undefined,
      timerRunning: () => false,
      submitted: () => false,
      stateVersion: 0,
      memo: new Map(),
    });
    expect(flat.nodes).toEqual([]);
    expect(flat.memo.size).toBe(0);
  });
});

describe('NestingGuard chunk boundaries', () => {
  // Bug: splitting `//` across chunks missed lookahead, so brackets inside the
  // comment counted toward MAX_NESTING and cut the statement.
  test('splitting // comments across chunks matches whole-string scan at every boundary', () => {
    const src = `root = Stack([Text("ok")])\n// ${'('.repeat(300)}\n`;
    const inc = new NestingGuard();
    for (let i = 1; i <= src.length; i++) {
      const prefix = src.slice(0, i);
      const fresh = new NestingGuard();
      expect(inc.program(prefix)).toBe(fresh.program(prefix));
      expect(inc.errors()).toEqual(fresh.errors());
    }
    expect(inc.errors()).toEqual([]);
  });

  // Bug: splitting `.ident` chains right after `.` missed lookahead and
  // bypassed MAX_CHAIN completely.
  test('splitting .ident and / chains across chunks matches whole-string scan', () => {
    for (const [chain, sep] of [
      [`bad = a${'.b'.repeat(MAX_CHAIN + 1)}\nroot = Stack([Text("ok")])\n`, '.'],
      [`bad = 1${'/1'.repeat(MAX_CHAIN + 1)}\nroot = Stack([Text("ok")])\n`, '/'],
    ] as const) {
      const inc = new NestingGuard();
      for (let i = 0; i < chain.length; i++) {
        if (chain[i] !== sep && i !== chain.length - 1) continue;
        const prefix = chain.slice(0, i + 1);
        const fresh = new NestingGuard();
        expect(inc.program(prefix)).toBe(fresh.program(prefix));
        expect(inc.errors()).toEqual(fresh.errors());
      }
      expect(inc.errors().map((e) => e.code)).toEqual(['too-deep']);
      expect(inc.program(chain)).toContain('root = Stack([Text("ok")])');
    }
  });
});

describe('flatten structural protection', () => {
  // Bug: Object.assign(node, adapted.node) allowed a custom adapter to
  // overwrite structural UINode fields (id, parent, depth, childStart, ...).
  test('a custom adapter cannot overwrite structural UINode fields', () => {
    const custom = extendLibrary(fixturesLibrary, {
      components: {
        override: [
          {
            name: 'Text',
            signature: 'Text(text: string)',
            schema: fixturesLibrary.spec.schema.$defs!.Text as Record<string, unknown>,
            adapter: {
              adapt: ({ props }) => ({
                node: {
                  label: String(props.text ?? ''),
                  id: 'spoofed',
                  parent: 'spoofed-parent',
                  depth: 99,
                  childStart: 42,
                  childCount: 7,
                  family: 'svg',
                  props: 99,
                  view: 'DefaultSvg',
                } as unknown as NodeFields,
              }),
            },
          },
        ],
      },
    });
    const bridge = createOpenUIBridge({ library: custom, verify: true });
    const view = bridge.view('m', 'root = Stack([t])\nt = Text("safe")\n', true);
    const textNode = view.nodes.find((n) => n.type === 'Text')!;
    expect(textNode.label).toBe('safe');
    expect(textNode.id).toBe('root/t');
    expect(textNode.parent).toBe('root');
    expect(textNode.depth).toBe(1);
    expect(textNode.childStart).toBe(0);
    expect(textNode.childCount).toBe(0);
    expect(textNode.family).toBe('');
    expect(textNode.props).toBe(-1);
    expect(textNode.view).toBe('FixturesText');
  });
});

describe('assertValidView', () => {
  test('passes on streamed views, empty views, SVG views, and Chart views when verify is enabled', () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary, verify: true });
    let text = '';
    for (const chunk of recording.chunks) {
      text += chunk.text;
      bridge.view('m', text, false);
    }
    bridge.view('m', text, true);
    bridge.view('empty', '', true);

    const def = createOpenUIBridge({ library: defaultLibrary, verify: true });
    const rich =
      'root = Col([s, c])\n' +
      's = Svg([G([Circle(10, 10, 5)])], "0 0 20 20")\n' +
      'c = Chart("bar", [{m: "Jan", v: 10}, {m: "Feb", v: 20}], "m")\n';
    const richView = def.view('r', rich, true);
    expect(richView.svg.length).toBe(1);
    expect(richView.chart.length).toBe(1);
    assertValidView(richView);
  });

  test('rejects every structural invariant violation', () => {
    const base = createOpenUIBridge({ library: fixturesLibrary }).view('m', 'root = Stack([Text("a")])\n', true);

    // Bad root parent / depth
    const badRootParent = structuredClone(base);
    badRootParent.nodes[0]!.parent = 'ghost';
    expect(() => assertValidView(badRootParent)).toThrow(/root/);

    const badRootDepth = structuredClone(base);
    badRootDepth.nodes[0]!.depth = 1;
    expect(() => assertValidView(badRootDepth)).toThrow(/depth/);

    // Duplicate id / testId
    const dupId = structuredClone(base);
    dupId.nodes[1]!.id = dupId.nodes[0]!.id;
    expect(() => assertValidView(dupId)).toThrow(/duplicate node id/);

    const dupTestId = structuredClone(base);
    dupTestId.nodes[1]!.testId = dupTestId.nodes[0]!.testId;
    expect(() => assertValidView(dupTestId)).toThrow(/duplicate node testId/);

    // Out-of-bounds child range & overlapping range
    const oobChild = structuredClone(base);
    oobChild.nodes[0]!.childCount = 5;
    expect(() => assertValidView(oobChild)).toThrow(/out of bounds/);

    const overlap = structuredClone(base);
    overlap.nodes[1]!.container = true;
    overlap.nodes[1]!.childStart = 1;
    overlap.nodes[1]!.childCount = 1;
    expect(() => assertValidView(overlap)).toThrow(/overlapping/);

    // Child parent / depth mismatch & non-container with children
    const badChildParent = structuredClone(base);
    badChildParent.nodes[1]!.parent = 'wrong';
    expect(() => assertValidView(badChildParent)).toThrow(/parent/);

    const badChildDepth = structuredClone(base);
    badChildDepth.nodes[1]!.depth = 3;
    expect(() => assertValidView(badChildDepth)).toThrow(/depth/);

    const nonContainerKids = structuredClone(base);
    nonContainerKids.nodes[1]!.childStart = 0;
    nonContainerKids.nodes[1]!.childCount = 1;
    expect(() => assertValidView(nonContainerKids)).toThrow(/non-container/);

    // Companion table bounds & .node mismatch
    const badEmptyProps = structuredClone(base);
    badEmptyProps.nodes[1]!.props = 0;
    expect(() => assertValidView(badEmptyProps)).toThrow(/empty family/);

    const oobFamily = structuredClone(base);
    oobFamily.nodes[1]!.family = 'text';
    oobFamily.nodes[1]!.props = 0;
    expect(() => assertValidView(oobFamily)).toThrow(/out of bounds/);

    const mismatchNode = structuredClone(base);
    mismatchNode.nodes[1]!.family = 'layout';
    mismatchNode.nodes[1]!.props = 0;
    mismatchNode.layout.push({
      node: 'other',
      padding: 0,
      radius: 0,
      border: false,
      background: '',
      width: '',
      height: '',
      flex: 0,
      columns: '',
      marker: '',
      timeline: false,
      open: false,
      space: -1,
    });
    expect(() => assertValidView(mismatchNode)).toThrow(/\.node/);

    // Svg slice bounds
    const def = createOpenUIBridge({ library: defaultLibrary });
    const svgView = def.view('s', 'root = Svg([G([Circle(10, 10, 5)])], "0 0 20 20")\n', true);
    const badSvgLayer = structuredClone(svgView);
    badSvgLayer.svg[0]!.layers[0]!.count = 99;
    expect(() => assertValidView(badSvgLayer)).toThrow(/layers/);

    const badSvgGroup = structuredClone(svgView);
    badSvgGroup.svg[0]!.groups[0]!.start = 99;
    expect(() => assertValidView(badSvgGroup)).toThrow(/groups/);

    // Chart point bounds
    const chartView = def.view('c', 'root = Chart("line", [{m: "Jan", v: 10}], "m")\n', true);
    const badSeriesPoint = structuredClone(chartView);
    badSeriesPoint.chart[0]!.series[0]!.point = 5;
    expect(() => assertValidView(badSeriesPoint)).toThrow(/series\[0\]\.point/);

    const badDotPoint = structuredClone(chartView);
    badDotPoint.chart[0]!.series[0]!.dots[0]!.point = -2;
    expect(() => assertValidView(badDotPoint)).toThrow(/dots\[0\]\.point/);

    // Non-finite numbers
    const nanNode = structuredClone(base);
    nanNode.nodes[0]!.depth = Number.NaN;
    expect(() => assertValidView(nanNode)).toThrow(/not finite/);

    const infChart = structuredClone(chartView);
    infChart.chart[0]!.height = Number.POSITIVE_INFINITY;
    expect(() => assertValidView(infChart)).toThrow(/not finite/);

    // Bug: reducing a parent's childCount left an unreachable orphan node passing verification.
    const orphan = structuredClone(base);
    orphan.nodes[0]!.childCount = 0;
    expect(() => assertValidView(orphan)).toThrow(/orphan node/);

    // Bug: a disconnected cycle at depth 2**53 passed a linear check because (2**53) + 1 === 2**53.
    const cyclic = structuredClone(base);
    const huge = 2 ** 53;
    const a = {
      ...cyclic.nodes[0]!,
      id: 'cycA',
      testId: 'm:cycA',
      parent: 'cycB',
      depth: huge,
      container: true,
      childStart: cyclic.nodes.length + 1,
      childCount: 1,
      family: '' as const,
      props: -1,
    };
    const b = {
      ...a,
      id: 'cycB',
      testId: 'm:cycB',
      parent: 'cycA',
      childStart: cyclic.nodes.length,
    };
    cyclic.nodes.push(a, b);
    expect(() => assertValidView(cyclic)).toThrow(/invalid depth|orphan node/);
  });
});

describe('onTrace', () => {
  test('emits guard, turn-slow, action, tool, and unknown-view events when enabled', async () => {
    const events: BridgeTraceEvent[] = [];
    let tick = 0;
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      now: () => (tick += SLOW_TURN_MS),
      tools: async (tool) => {
        if (tool === 'fail') throw new Error('boom');
        return { ok: true };
      },
      onTrace: (e) => events.push(e),
    });

    // turn-slow + unknown-view
    const prog =
      'root = Stack([Text("ok"), Mystery("x"), go, bad])\n' +
      'mOk = Mutation("save", {})\n' +
      'mFail = Mutation("fail", {})\n' +
      'go = Button("Go", @Run(mOk))\n' +
      'bad = Button("Bad", @Run(mFail))\n';
    const v = bridge.view('t', prog, true);
    expect(events.some((e) => e.kind === 'turn-slow' && e.message === 't')).toBe(true);
    expect(events.some((e) => e.kind === 'unknown-view' && e.component === 'Mystery')).toBe(true);

    // action + tool (ok & error)
    await press(bridge, v, 'go');
    await press(bridge, v, 'bad');
    expect(events.some((e) => e.kind === 'tool' && e.tool === 'save' && e.ok)).toBe(true);
    expect(events.some((e) => e.kind === 'tool' && e.tool === 'fail' && !e.ok && e.error === 'boom')).toBe(true);
    expect(events.some((e) => e.kind === 'action' && e.ok)).toBe(true);
    expect(events.some((e) => e.kind === 'action' && !e.ok)).toBe(true);

    // guard (too-deep)
    const deep = `bad = ${'('.repeat(260)}1${')'.repeat(260)}\nroot = Stack([Text("ok")])\n`;
    bridge.view('g', deep, true);
    expect(events.some((e) => e.kind === 'guard' && e.message === 'g' && e.code === 'too-deep')).toBe(true);
  });

  // Bug: a throwing onTrace callback turned a completed mutation into an action failure and skipped later steps.
  test('a throwing onTrace callback never alters action outcome or skips steps', async () => {
    let calls = 0;
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async () => {
        calls += 1;
        return { ok: true };
      },
      onTrace: () => {
        throw new Error('trace-boom');
      },
    });
    const prog = [
      'root = Stack([go])',
      'm = Mutation("save", {})',
      'go = Button("Go", Action([@Run(m), @ToAssistant("done")]))',
    ].join('\n');
    const v = bridge.view('t', prog, true);
    const ack = await press(bridge, v, 'go');
    expect(calls).toBe(1);
    expect(ack.ok).toBe(true);
    expect(bridge.view('t', prog, true).events.map((e) => e.message)).toEqual(['done']);
  });

  // Bug: an async rejecting onTrace callback escaped the sync try/catch as an unhandled rejection.
  test('an async rejecting onTrace callback is absorbed without unhandled rejections', async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      const bridge = createOpenUIBridge({
        library: fixturesLibrary,
        tools: async () => ({ ok: true }),
        onTrace: async () => {
          throw new Error('async-trace-boom');
        },
      });
      const prog = ['root = Stack([go])', 'm = Mutation("save", {})', 'go = Button("Go", @Run(m))'].join('\n');
      const v = bridge.view('t', prog, true);
      const ack = await press(bridge, v, 'go');
      await Bun.sleep(10);
      expect(ack.ok).toBe(true);
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('security and resource bounds', () => {
  // Bug: settled edit patches ran lang-core's recursive mergeStatements before NestingGuard.
  test('deeply nested edit patch is guarded before mergeStatements without crashing', () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    bridge.view('base', 'root = Stack([Text("ok")])\n', true);
    const deepPatch = `bad = ${'('.repeat(280)}1${')'.repeat(280)}\n`;
    const merged = bridge.view('edit', deepPatch, true, 'base');
    expect(merged.errors.some((e) => e.code === 'too-deep')).toBe(true);
    expect(merged.nodes.some((n) => n.label === 'ok')).toBe(true);
  });

  // Bug: foldStreamEvent accumulated unbounded program text from one SSE stream.
  test('foldStreamEvent stops with an error when stream text exceeds 2 MiB', () => {
    const state = { text: '', done: false, chunks: 0, error: '' };
    const big = 'a'.repeat(1_500_000);
    foldStreamEvent(state, { type: 'message', data: JSON.stringify({ t: big }) });
    expect(state.error).toBe('');
    foldStreamEvent(state, { type: 'message', data: JSON.stringify({ t: big }) });
    expect(state.error).toBe('stream exceeded size limit');
    expect(state.done).toBe(false);
  });
});
