// The bridge, driven as the demo drives it: the recorded order stream fed one
// chunk at a time, then presses and edits.
import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import type { ElementNode, EvaluationContext } from '@openuidev/lang-core';
import { readRecording } from '../../../apps/server/server.ts';
import { flatten } from '../src/bridge/flatten.ts';
import {
  createOpenUIBridge,
  fixturesLibrary,
  streamProgram,
  type OpenUIBridge,
  type OpenUIStream,
  type OpenUIView,
  type StreamEvent,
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
