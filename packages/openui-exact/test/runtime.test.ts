// The Level 2 runtime behind the bridge, where the spec fixtures say nothing:
// typed bindings, submit blocking, the Timer's commands and the host's clock.
import { describe, expect, test } from 'bun:test';
import { defineComponent, markReactive, ToolNotFoundError } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { createOpenUIBridge, fixturesLibrary, type FormFieldKind, type OpenUIView } from '../src/index.ts';
import { blankRow } from '../src/library/adapters/forms.ts';
import { extendLibrary } from '../src/library/library.ts';
import type { Adapter } from '../src/library/types.ts';
import { validate } from '../src/runtime/forms.ts';

const bindableNumber = z.number().optional();
markReactive(bindableNumber);

/** A number field: `Amount(name, value?: $binding<number>, rules?, kind?)`. */
const Amount = defineComponent({
  name: 'Amount',
  props: z.object({
    name: z.string(),
    value: bindableNumber,
    rules: z.any().optional(),
    kind: z.string().optional(),
  }),
  description: 'A number field.',
  component: null,
});

let submittedSeen = false;
const amountAdapter: Adapter = {
  control: true,
  adapt: ({ props, form, field, timerRunning, submitted }) => {
    const name = String(props.name ?? '');
    const value = field(name) ?? (props.value == null ? '' : String(props.value));
    submittedSeen ||= !!submitted;
    return {
      node: { label: name },
      family: {
        name: 'form',
        row: {
          ...blankRow(form, name, (typeof props.kind === 'string' ? props.kind : 'number') as FormFieldKind),
          value,
          checked: timerRunning === true,
          error: validate(value, props.rules),
        },
      },
    };
  },
};
const bindableText = z.union([z.string(), z.number()]).optional();
markReactive(bindableText);

/** A field whose binding takes text or a number, as Intelligent UI's Input: `Entry(name, value?: $binding<string | number>, kind?)`. */
const Entry = defineComponent({
  name: 'Entry',
  props: z.object({ name: z.string(), value: bindableText, kind: z.string().optional() }),
  description: 'A text or number field.',
  component: null,
});

const library = extendLibrary(fixturesLibrary, {
  components: {
    add: [
      { component: Amount, adapter: amountAdapter, slots: ['Stack.children', 'Form.children'] },
      { component: Entry, adapter: amountAdapter, slots: ['Stack.children', 'Form.children'] },
    ],
  },
});

const byComponent = (view: OpenUIView, component: string) => view.nodes.find((n) => n.id.endsWith(`/${component}`))!;
const state = (view: OpenUIView) => Object.fromEntries(view.state.map((e) => [e.name, JSON.parse(e.value) as unknown]));

describe('fields', () => {
  test('an edit writes a number binding as a number', async () => {
    // Bug: every edit wrote the typed text, so `$n` held "5" and `$n + 1` was "51".
    const bridge = createOpenUIBridge({ library });
    const text = '$n = 0\nroot = Stack([n, Text("" + ($n + 1))])\nn = Amount("n", $n)\n';
    const view = bridge.view('m', text, true);
    expect((await bridge.act('m', byComponent(view, 'n').id, 'edit', '5')).ok).toBe(true);
    const after = bridge.view('m', text, true);
    expect(state(after)).toEqual({ $n: 5 });
    expect(after.nodes.find((n) => n.type === 'Text')?.label).toBe('6');
  });

  test('a number field whose binding also takes text writes a number', async () => {
    // Bug: the type came from the signature's first member, so `$binding<string | number>` stored "5".
    const bridge = createOpenUIBridge({ library });
    const text = '$qty = 1\nroot = Stack([qty])\nqty = Entry("qty", $qty, "number")\n';
    await bridge.act('m', byComponent(bridge.view('m', text, true), 'qty').id, 'edit', '5');
    expect(state(bridge.view('m', text, true))).toEqual({ $qty: 5 });
  });

  test("a form's event carries its bound fields as { value, componentType }", async () => {
    // Bug: bound fields were left out, so a form of bound fields sent {"order":{}} (language.md §6.3).
    const bridge = createOpenUIBridge({ library });
    const text =
      '$qty = 1\n$note = ""\nroot = Stack([Form("order", [qty, note, send])])\nqty = Entry("qty", $qty, "number")\nnote = Entry("note", $note, "text")\nsend = Button("Send", @ToAssistant("Sent"))\n';
    const view = bridge.view('m', text, true);
    await bridge.act('m', byComponent(view, 'note').id, 'edit', 'rush');
    await bridge.act('m', byComponent(view, 'send').id, 'press', '');
    expect(JSON.parse(bridge.view('m', text, true).events[0]!.formState)).toEqual({
      order: { qty: { value: 1, componentType: 'entry' }, note: { value: 'rush', componentType: 'entry' } },
    });
  });

  test('a press in a form with a failing field is refused and marks the form submitted', async () => {
    // Bug: a form sent its event with a required field empty (language.md §5.4).
    submittedSeen = false;
    const bridge = createOpenUIBridge({ library });
    const text =
      'root = Stack([Form("f", [qty, send])])\nqty = Amount("qty", null, {required: true})\nsend = Button("Send", @ToAssistant("Sent"))\n';
    const view = bridge.view('m', text, true);
    const refused = await bridge.act('m', byComponent(view, 'send').id, 'press', '');
    expect(refused.ok).toBe(false);
    expect(bridge.view('m', text, true).events).toEqual([]);
    expect(submittedSeen).toBe(true);
    await bridge.act('m', byComponent(view, 'qty').id, 'edit', '2');
    expect((await bridge.act('m', byComponent(view, 'send').id, 'press', '')).ok).toBe(true);
    const sent = bridge.view('m', text, true).events[0]!;
    expect(JSON.parse(sent.formState)).toEqual({ f: { qty: { value: 2, componentType: 'amount' } } });
  });
});

describe('unknown components', () => {
  test('onUnknownComponent sees each unknown component once per message', () => {
    // Bug: an app had no hook for a component its library lacks; it only showed as a placeholder.
    const seen: string[] = [];
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      onUnknownComponent: (message, error) => seen.push(`${message}:${error.component}`),
    });
    const text = 'root = Stack([Text("a"), Chart("x")])\n';
    bridge.view('m', text.slice(0, -2), false);
    bridge.view('m', text, true);
    expect(seen).toEqual(['m:Chart']);
  });
});

describe("the host's clock", () => {
  test('a Timer starts, counts down one second per tick, and resets to its declared seconds', async () => {
    // Bug: a Timer's "start" was written into its binding as text.
    const bridge = createOpenUIBridge({ library });
    const text = '$t = 3\nroot = Stack([t])\nt = Amount("t", $t, null, "timer")\n';
    const id = byComponent(bridge.view('m', text, true), 't').id;
    await bridge.act('m', id, 'edit', 'start');
    await bridge.act('m', '', 'edit', 'tick');
    await bridge.act('m', '', 'edit', 'tick');
    const running = bridge.view('m', text, true);
    expect(state(running)).toEqual({ $t: 1 });
    expect(running.form[0]?.checked).toBe(true);
    // The renderer's clock task runs only while the view says so.
    expect(running.ticking).toBe(true);
    await bridge.act('m', id, 'edit', 'reset');
    const reset = bridge.view('m', text, true);
    expect(state(reset)).toEqual({ $t: 3 });
    expect(reset.form[0]?.checked).toBe(false);
    expect(reset.ticking).toBe(false);
  });

  test('a query refreshes after its interval of ticks', async () => {
    // Bug: refreshInterval ran on lang-core's setInterval, which Exact's data module has no clock for.
    let calls = 0;
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async () => ({ n: ++calls }),
    });
    const text = 'root = Stack([Text("" + q.n)])\nq = Query("count", {}, {n: 0}, 2)\n';
    bridge.sources.openuiView(['m', text, true, '']);
    await turns();
    const first = bridge.view('m', text, true);
    expect(first.nodes[1]?.label).toBe('1');
    expect(first.ticking).toBe(true);
    await bridge.act('m', '', 'edit', 'tick');
    expect(calls).toBe(1);
    await bridge.act('m', '', 'edit', 'tick');
    expect(calls).toBe(2);
    expect(bridge.view('m', text, true).nodes[1]?.label).toBe('2');
  });
});

/** A tool call the test answers when it wants. */
function deferred() {
  let answer!: (value: unknown) => void;
  const promise = new Promise((resolve) => (answer = resolve));
  return { promise, answer };
}
const turns = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

describe('queries never hold the page', () => {
  test('a press acks and the view publishes while an unrelated query still fetches', async () => {
    // Bug: acks and views waited for every pending tool call, so a slow query held every press.
    const slow = deferred();
    const bridge = createOpenUIBridge({ library: fixturesLibrary, tools: () => slow.promise });
    const text =
      '$x = 0\nroot = Stack([Text("" + q.n), go, Text("x" + $x)])\nq = Query("slow", {}, {n: 0})\ngo = Button("Go", @Set($x, 1))\n';
    const view = bridge.sources.openuiView(['m', text, true, '']) as OpenUIView;
    expect(typeof (view as unknown as Promise<unknown>).then).toBe('undefined');
    expect(view.loading).toBe(true);
    let acked = false;
    void bridge.act('m', byComponent(view, 'go').id, 'press', '').then(() => (acked = true));
    await turns();
    expect(acked).toBe(true);
    slow.answer({ n: 5 });
    await turns();
    const settled = bridge.view('m', text, true);
    expect(settled.loading).toBe(false);
    expect(settled.nodes.map((n) => n.label)).toContain('5');
    expect(settled.nodes.map((n) => n.label)).toContain('x1');
  });

  test('a query that settles after a newer program keeps the newer program', async () => {
    // Bug: the old view's promise called view() with its captured text and restored the old program.
    const slow = deferred();
    const bridge = createOpenUIBridge({ library: fixturesLibrary, tools: () => slow.promise });
    const first = 'root = Stack([Text("" + q.n)])\nq = Query("slow", {}, {n: 0})\n';
    const second = 'root = Stack([Text("new")])\n';
    void bridge.sources.openuiView(['m', first, true, '']);
    bridge.view('m', second, true);
    slow.answer({ n: 5 });
    await turns();
    expect(bridge.program('m')).toBe(second);
    expect(bridge.view('m', second, true).nodes[1]?.label).toBe('new');
  });

  test('@Set then @Run of a query fetches once, with the new arguments', async () => {
    // Bug: the explicit run refetched the old arguments, then the state change fetched again: [1, 1, 2].
    const calls: unknown[] = [];
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async (_tool, args) => (calls.push(args.n), { n: args.n }),
    });
    const text =
      '$n = 1\nroot = Stack([Text("" + q.n), go])\nq = Query("t", {n: $n}, {n: 0})\ngo = Button("Go", Action([@Set($n, 2), @Run(q)]))\n';
    const view = bridge.view('m', text, true);
    await turns();
    await bridge.act('m', byComponent(view, 'go').id, 'press', '');
    await turns();
    expect(calls).toEqual([1, 2]);
  });

  test('without a tool provider a query does not tick, and running it reports tool-not-found', async () => {
    // Bug: a query no tool can answer kept the clock running, and @Run of it failed with no error.
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text =
      'root = Stack([Text("" + q.n), go])\nq = Query("missing", {}, {n: 0}, 1)\ngo = Button("Go", @Run(q))\n';
    const view = bridge.view('m', text, true);
    expect(view.ticking).toBe(false);
    await bridge.act('m', byComponent(view, 'go').id, 'press', '');
    expect(bridge.view('m', text, true).errors.map((e) => [e.code, e.statementId])).toContainEqual([
      'tool-not-found',
      'q',
    ]);
  });

  test('a missing mutation tool reports tool-not-found and stops the plan', async () => {
    // Bug: a tool the provider lacks reported a generic tool-error (language.md §6.4).
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async (tool) => {
        throw new ToolNotFoundError(tool, ['other']);
      },
    });
    const text =
      'root = Stack([go])\nm = Mutation("create", {})\ngo = Button("Go", Action([@Run(m), @ToAssistant("Made")]))\n';
    const view = bridge.view('m', text, true);
    await bridge.act('m', byComponent(view, 'go').id, 'press', '');
    const after = bridge.view('m', text, true);
    expect(after.events).toEqual([]);
    expect(after.errors.map((e) => e.code)).toContain('tool-not-found');
  });

  test('a failed mutation acks the press as failed, with its reason', async () => {
    // Bug: the plan stopped at the failed @Run, but act() still acked ok: true.
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async () => {
        throw new Error('card declined');
      },
    });
    const text =
      'root = Stack([go])\nm = Mutation("create", {})\ngo = Button("Go", Action([@Run(m), @ToAssistant("Made")]))\n';
    const view = bridge.view('m', text, true);
    const ack = await bridge.act('m', byComponent(view, 'go').id, 'press', '');
    expect(ack.ok).toBe(false);
    expect(ack.error).toContain('card declined');
    expect(bridge.view('m', text, true).events).toEqual([]);
  });

  test('a failed query stays failed until edit("", "retry") fetches it, and only it, again', async () => {
    // Bug: a failed query had no way back short of a new program, and a retry that refetched every query.
    const calls: string[] = [];
    let down = true;
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async (tool) => {
        calls.push(tool);
        if (tool === 'flaky' && down) throw new Error('offline');
        return { n: tool === 'flaky' ? 7 : 3 };
      },
    });
    const text =
      'root = Stack([Text("a" + a.n), Text("b" + b.n)])\na = Query("flaky", {}, {n: 0})\nb = Query("steady", {}, {n: 0})\n';
    bridge.view('m', text, true);
    await turns();
    const failed = bridge.view('m', text, true);
    expect(failed.loading).toBe(false);
    expect(failed.errors.filter((e) => e.source === 'query').map((e) => [e.statementId, e.code])).toEqual([
      ['a', 'tool-error'],
    ]);
    expect(failed.nodes.map((n) => n.label)).toEqual(expect.arrayContaining(['a0', 'b3']));
    await bridge.act('m', '', 'edit', 'refresh');
    await turns();
    expect(calls.toSorted()).toEqual(['flaky', 'steady']);

    down = false;
    const ack = await bridge.act('m', '', 'edit', 'retry');
    expect(ack).toEqual({ seq: 0, ok: true, error: '' });
    await turns();
    const recovered = bridge.view('m', text, true);
    expect(calls.toSorted()).toEqual(['flaky', 'flaky', 'steady']);
    expect(recovered.errors.filter((e) => e.source === 'query')).toEqual([]);
    expect(recovered.nodes.map((n) => n.label)).toEqual(expect.arrayContaining(['a7', 'b3']));

    // With nothing failed, a retry fetches nothing.
    await bridge.act('m', '', 'edit', 'retry');
    await turns();
    expect(calls).toHaveLength(3);
  });

  test('a retry waits for the stream to end', async () => {
    // Bug: a retry while streaming ran queries the program had not finished declaring.
    const bridge = createOpenUIBridge({ library: fixturesLibrary, tools: async () => ({ n: 1 }) });
    bridge.view('m', 'root = Stack([Text("" + q.n)])\n', false);
    const ack = await bridge.act('m', '', 'edit', 'retry');
    expect(ack.ok).toBe(false);
    expect(ack.error).toBe('controls wait for the stream to end');
  });
});

describe('actions read live state', () => {
  for (const [name, root] of [
    ['a row button of @Each', 'Stack(@Each(rows, "x", Button(x, Action([@Set($n, $n + 1), @ToAssistant(x + $n)]))))'],
    [
      'a row button of @Each that its first step hides',
      'Stack($n == 0 ? @Each(rows, "x", Button(x, Action([@Set($n, $n + 1), @ToAssistant(x + $n)]))) : [Text("done")])',
    ],
  ]) {
    test(`${name} reads the state its earlier step wrote`, async () => {
      // Bug: the plan came from the row's render, so row B sent "B0" after @Set made $n 1.
      const bridge = createOpenUIBridge({ library: fixturesLibrary });
      const text = `$n = 0\nroot = ${root}\nrows = ["A", "B"]\n`;
      const view = bridge.view('m', text, true);
      const rowB = view.nodes.filter((n) => n.type === 'Button')[1]!;
      expect((await bridge.act('m', rowB.id, 'press', '')).ok).toBe(true);
      expect(bridge.view('m', text, true).events.map((e) => e.message)).toEqual(['B1']);
    });
  }
});

describe('forms', () => {
  test('a form with a failing field still runs local actions and links, and refuses only its submit', async () => {
    // Bug: every press in the form was refused, so "Fill" could never fill the missing field.
    const bridge = createOpenUIBridge({ library });
    const text =
      '$q = null\nroot = Stack([Form("f", [qty, fill, help, send])])\nqty = Amount("qty", $q, {required: true})\nfill = Button("Fill", @Set($q, 3))\nhelp = Button("Help", @OpenUrl("https://openui.com"))\nsend = Button("Send", @ToAssistant("Sent"))\n';
    const view = bridge.view('m', text, true);
    const press = (c: string) => bridge.act('m', byComponent(view, c).id, 'press', '');
    expect((await press('help')).ok).toBe(true);
    expect((await press('send')).ok).toBe(false);
    expect((await press('fill')).ok).toBe(true);
    expect((await press('send')).ok).toBe(true);
    expect(bridge.view('m', text, true).events.map((e) => e.type)).toEqual(['open_url', 'continue_conversation']);
  });

  test('a submit checks the form after the steps before it ran', async () => {
    // Bug: the check ran before the plan, so Action([@Set(...), @ToAssistant(...)]) was refused.
    const bridge = createOpenUIBridge({ library });
    const text =
      '$q = null\nroot = Stack([Form("f", [qty, send])])\nqty = Amount("qty", $q, {required: true})\nsend = Button("Send", Action([@Set($q, 3), @ToAssistant("Sent")]))\n';
    const view = bridge.view('m', text, true);
    expect((await bridge.act('m', byComponent(view, 'send').id, 'press', '')).ok).toBe(true);
    expect(JSON.parse(bridge.view('m', text, true).events[0]!.formState)).toEqual({
      f: { qty: { value: 3, componentType: 'amount' } },
    });
  });

  test('untouched prefilled fields go with the event, in a form and at page level', async () => {
    // Bug: only edited fields were sent, so a prefilled Input sent {"f":{}} (language.md §6.3).
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text =
      'root = Stack([Form("f", [email, send]), note, ask])\nemail = Input("email", "Email", "a@b.co")\nsend = Button("Send", @ToAssistant("Sent"))\nnote = Input("note", "Note", "hi")\nask = Button("Ask", @ToAssistant("Asked"))\n';
    const view = bridge.view('m', text, true);
    await bridge.act('m', byComponent(view, 'send').id, 'press', '');
    await bridge.act('m', byComponent(view, 'ask').id, 'press', '');
    const [sent, asked] = bridge.view('m', text, true).events.map((e) => JSON.parse(e.formState));
    expect(sent).toEqual({ f: { email: { value: 'a@b.co', componentType: 'input' } } });
    expect(asked).toEqual({ note: { value: 'hi', componentType: 'input' } });
  });

  test('a number field keeps its draft text while the binding keeps its last number', async () => {
    // Bug: "-" emptied the field and the binding, and "1." showed as "1".
    const bridge = createOpenUIBridge({ library });
    const text = '$n = 4\nroot = Stack([n, set])\nn = Amount("n", $n)\nset = Button("Set", @Set($n, 7))\n';
    const id = byComponent(bridge.view('m', text, true), 'n').id;
    await bridge.act('m', id, 'edit', '-');
    let view = bridge.view('m', text, true);
    expect(state(view)).toEqual({ $n: 4 });
    expect(view.form[0]?.value).toBe('-');
    await bridge.act('m', id, 'edit', '1.');
    view = bridge.view('m', text, true);
    expect(state(view)).toEqual({ $n: 1 });
    expect(view.form[0]?.value).toBe('1.');
    // An action's write replaces the draft.
    await bridge.act('m', byComponent(view, 'set').id, 'press', '');
    expect(bridge.view('m', text, true).form[0]?.value).toBe('7');
  });

  test('a reset to the value under a draft ends the draft', async () => {
    // Bug: "-" kept $n at 4, @Reset wrote 4 again, and the field still showed "-".
    const bridge = createOpenUIBridge({ library });
    const text = '$n = 4\nroot = Stack([n, reset])\nn = Amount("n", $n)\nreset = Button("Reset", @Reset($n))\n';
    const view = bridge.view('m', text, true);
    await bridge.act('m', byComponent(view, 'n').id, 'edit', '-');
    expect(bridge.view('m', text, true).form[0]?.value).toBe('-');
    await bridge.act('m', byComponent(view, 'reset').id, 'press', '');
    expect(bridge.view('m', text, true).form[0]?.value).toBe('4');
  });
});

describe('edits', () => {
  test('an edit patch keeps the state a person produced, and the base keeps its own', async () => {
    // Bug: the patch's message started a fresh store, so $item went back to its default A (language.md §5.1, §7).
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const base =
      '$item = "A"\nroot = Stack([pick, clear, Text($item)])\npick = Button("Pick", @Set($item, "B"))\nclear = Button("Clear", @Set($item, "Z"))\n';
    const baseView = bridge.view('b', base, true);
    await bridge.act('b', byComponent(baseView, 'pick').id, 'press', '');
    const patched = bridge.view('p', 'pick = Button("Choose", @Set($item, "B"))\n', true, 'b');
    expect(state(patched)).toEqual({ $item: 'B' });
    expect(byComponent(patched, 'pick').label).toBe('Choose');
    await bridge.act('p', byComponent(patched, 'clear').id, 'press', '');
    expect(state(bridge.view('b', base, true))).toEqual({ $item: 'B' });
  });
});

describe('Timers', () => {
  test('two Timers with one label run apart, and a later start gets a full first second', async () => {
    // Bug: the running flag was keyed by the field name, so both "Countdown" Timers started and paused together.
    const bridge = createOpenUIBridge({ library });
    const text =
      '$a = 3\n$b = 3\nroot = Stack([a, b])\na = Amount("Countdown", $a, null, "timer")\nb = Amount("Countdown", $b, null, "timer")\n';
    const view = bridge.view('m', text, true);
    await bridge.act('m', byComponent(view, 'a').id, 'edit', 'start');
    await bridge.act('m', '', 'edit', 'tick');
    expect(state(bridge.view('m', text, true))).toEqual({ $a: 2, $b: 3 });
    await bridge.act('m', byComponent(view, 'b').id, 'edit', 'start');
    // The shared clock was already running: its next tick comes less than a second after b started.
    await bridge.act('m', '', 'edit', 'tick');
    expect(state(bridge.view('m', text, true))).toEqual({ $a: 1, $b: 3 });
    await bridge.act('m', '', 'edit', 'tick');
    expect(state(bridge.view('m', text, true))).toEqual({ $a: 0, $b: 2 });
  });
});

describe('the nesting guard', () => {
  test('a long one-line list of negative numbers is not cut', () => {
    // Bug: unary minus signs counted as one operator chain across the list, so 2,100 numbers read as too-deep.
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const numbers = Array.from({ length: 2100 }, (_, i) => -(i + 1)).join(', ');
    const view = bridge.view('m', `root = Stack([Text("n: " + @Count(xs))])\nxs = [${numbers}]\n`, true);
    expect(view.errors).toEqual([]);
    expect(view.nodes[1]?.label).toBe('n: 2100');
  });
});

const slowProgram = (label: string) =>
  `root = Stack([go, Text("${label}")])\n` +
  'm = Mutation("slow", {})\n' +
  'go = Button("Go", Action([@Run(m), @ToAssistant("After")]))\n';

describe('act serialization, epochs, error drain, and adopt reset', () => {
  test('concurrent act() calls on one message run serially without interleaving mutations', async () => {
    // Bug: two concurrent presses interleaved across await, clobbering s.actionErrors and state order.
    const order: string[] = [];
    const first = deferred();
    const second = deferred();
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async (tool, args) => {
        order.push(`${tool}:${String(args.step)}`);
        if (tool === 'm1') return first.promise;
        return second.promise;
      },
    });
    const text =
      '$step = "init"\n' +
      'root = Stack([b1, b2])\n' +
      'm1 = Mutation("m1", {step: $step})\n' +
      'm2 = Mutation("m2", {step: $step})\n' +
      'b1 = Button("One", Action([@Run(m1), @Set($step, "after-1")]))\n' +
      'b2 = Button("Two", Action([@Run(m2), @Set($step, "after-2")]))\n';
    const view = bridge.view('m', text, true);
    const p1 = bridge.act('m', byComponent(view, 'b1').id, 'press', '');
    const p2 = bridge.act('m', byComponent(view, 'b2').id, 'press', '');
    await turns();
    // m2 must not start until p1 finishes.
    expect(order).toEqual(['m1:init']);
    first.answer({ ok: true });
    await turns();
    expect(order).toEqual(['m1:init', 'm2:after-1']);
    second.answer({ ok: true });
    const [a1, a2] = await Promise.all([p1, p2]);
    expect(a1.ok).toBe(true);
    expect(a2.ok).toBe(true);
    expect(state(bridge.view('m', text, true))).toEqual({ $step: 'after-2' });
  });

  test('a suspended act() aborts remaining steps on stream reset, base switch, and forget()', async () => {
    // Bug: a suspended act() resumed after reset/base-switch/forget and ran remaining steps on the new session.
    // 1. Stream reset
    {
      const slow = deferred();
      const bridge = createOpenUIBridge({ library: fixturesLibrary, tools: () => slow.promise });
      const view = bridge.view('r', slowProgram('v1'), true);
      const pending = bridge.act('r', byComponent(view, 'go').id, 'press', '');
      await turns();
      bridge.view('r', slowProgram('v2'), true);
      slow.answer({ ok: true });
      const ack = await pending;
      expect(ack.ok).toBe(false);
      expect(ack.error).not.toBe('');
      expect(bridge.view('r', slowProgram('v2'), true).events).toEqual([]);
    }

    // 2. switchedBase
    {
      const slow = deferred();
      const bridge = createOpenUIBridge({ library: fixturesLibrary, tools: () => slow.promise });
      bridge.view('a', slowProgram('baseA'), true);
      bridge.view('b', slowProgram('baseB'), true);
      const edited = bridge.view('e', 'note = Text("p")\n', true, 'a');
      const pending = bridge.act('e', byComponent(edited, 'go').id, 'press', '');
      await turns();
      bridge.view('e', 'note = Text("p")\n', true, 'b');
      slow.answer({ ok: true });
      const ack = await pending;
      expect(ack.ok).toBe(false);
      expect(bridge.view('e', 'note = Text("p")\n', true, 'b').events).toEqual([]);
    }

    // 3. forget() (also aborts a queued act())
    {
      const slow = deferred();
      const bridge = createOpenUIBridge({ library: fixturesLibrary, tools: () => slow.promise });
      const view = bridge.view('f', slowProgram('v1'), true);
      const p1 = bridge.act('f', byComponent(view, 'go').id, 'press', '');
      const p2 = bridge.act('f', byComponent(view, 'go').id, 'press', '');
      await turns();
      bridge.forget('f');
      slow.answer({ ok: true });
      const [a1, a2] = await Promise.all([p1, p2]);
      expect(a1.ok).toBe(false);
      expect(a2.ok).toBe(false);
    }
  });

  test('render() during formPasses or an interleaved view() does not steal runtime errors from an active act()', async () => {
    // Bug: render() called s.runtime.takeErrors(), draining errors emitted by earlier steps of act().

    // Case 1: formPasses() calls rerender() mid-action after @Run(q) emitted tool-not-found.
    {
      const bridge = createOpenUIBridge({ library });
      const text =
        'root = Stack([Form("f", [qty, send])])\n' +
        'q = Query("missing", {}, {n: 0})\n' +
        'qty = Amount("qty", 2, {required: true})\n' +
        'send = Button("Send", Action([@Run(q), @ToAssistant("Sent")]))\n';
      const view = bridge.view('m', text, true);
      const ack = await bridge.act('m', byComponent(view, 'send').id, 'press', '');
      expect(ack.ok).toBe(true);
      expect(bridge.view('m', text, true).errors.map((e) => [e.code, e.statementId])).toContainEqual([
        'tool-not-found',
        'q',
      ]);
    }

    // Case 2: a superseded mutation finishes while the new action is awaiting a tool.
    // Its cleanup must not let an interleaved view() drain the new action's error.
    {
      const abandoned = Promise.withResolvers<unknown>();
      const saving = Promise.withResolvers<void>();
      const save = Promise.withResolvers<unknown>();
      const boomLib = extendLibrary(fixturesLibrary, {
        functions: {
          add: [
            {
              name: 'Boom',
              signature: 'Boom() -> number',
              params: {},
              fn: () => {
                throw new Error('step-zero-boom');
              },
            },
          ],
        },
      });
      const bridge = createOpenUIBridge({
        library: boomLib,
        tools: (name) => {
          if (name === 'slow') return abandoned.promise;
          saving.resolve();
          return save.promise;
        },
      });
      const old = bridge.view('m', slowProgram('old'), true);
      const stale = bridge.act('m', byComponent(old, 'go').id, 'press', '');
      const text =
        '$x = 0\n' +
        'root = Stack([Text("" + $x), go])\n' +
        'm = Mutation("save", {})\n' +
        'go = Button("Go", Action([@Set($x, @Boom()), @Run(m)]))\n';
      const view = bridge.view('m', text, true);
      const pending = bridge.act('m', byComponent(view, 'go').id, 'press', '');
      await saving.promise;
      abandoned.resolve({ ok: true });
      expect((await stale).ok).toBe(false);
      const mid = bridge.view('m', text, true);
      expect(mid.errors.some((e) => e.message.includes('step-zero-boom'))).toBe(true);
      save.resolve({ ok: true });
      const ack = await pending;
      expect(ack.ok).toBe(true);
      const after = bridge.view('m', text, true);
      expect(after.errors.some((e) => e.message.includes('step-zero-boom'))).toBe(true);
      expect(after.events).toEqual([]);
    }
  });

  test('transitioning a session from standalone (non-base) to base resets prior interactive state before adopt()', async () => {
    // Bug: adopting a base over a previously standalone session overlaid state instead of starting fresh.
    const bridge = createOpenUIBridge({ library });
    const standalone =
      '$stale = "old"\n' +
      'root = Stack([Form("f", [note, go]), Text($stale)])\n' +
      'note = Input("note", "Note", "")\n' +
      'go = Button("Go", Action([@Set($stale, "dirty"), @ToAssistant("standalone")]))\n';
    const v1 = bridge.view('e', standalone, true);
    await bridge.act('e', byComponent(v1, 'note').id, 'edit', 'typed-before');
    await bridge.act('e', byComponent(v1, 'go').id, 'press', '');
    expect(bridge.view('e', standalone, true).events.length).toBe(1);

    const base =
      '$sel = "A"\n' +
      'root = Stack([Form("f", [note, Text($sel)]), pick])\n' +
      'note = Input("note", "Note", "clean")\n' +
      'pick = Button("Pick", @Set($sel, "B"))\n';
    const bView = bridge.view('b', base, true);
    await bridge.act('b', byComponent(bView, 'pick').id, 'press', '');

    const patched = bridge.view('e', 'extra = Text("patched")\n', true, 'b');
    expect(state(patched)).toEqual({ $sel: 'B' });
    expect(patched.events).toEqual([]);
    expect(patched.form[0]?.value).toBe('clean');
  });

  // Bug: replacing a message left new presses queued behind the old slow tool, and its late rejection leaked under a reused mutation id.
  test('replacing a message does not block new controls or leak old mutation rejections', async () => {
    const first = Promise.withResolvers<unknown>();
    const bridge = createOpenUIBridge({
      library,
      tools: (name) => (name === 'slow' ? first.promise : Promise.resolve({ ok: true })),
    });
    const oldProg = 'root = Stack([go])\nm = Mutation("slow", {})\ngo = Button("Go", @Run(m))\n';
    const v1 = bridge.view('m', oldProg, true);
    const oldAct = bridge.act('m', byComponent(v1, 'go').id, 'press', '');
    await turns();

    const nextProg =
      '$n = 0\nroot = Stack([Text("" + $n), inc])\nm = Mutation("fast", {})\ninc = Button("Inc", @Set($n, 1))\n';
    const v2 = bridge.view('m', nextProg, true);
    // New press must settle immediately without waiting on `first.promise`.
    const newAck = await bridge.act('m', byComponent(v2, 'inc').id, 'press', '');
    expect(newAck.ok).toBe(true);
    expect(state(bridge.view('m', nextProg, true))).toEqual({ $n: 1 });

    // Reject the abandoned old mutation and verify the replacement view stays error-free.
    first.reject(new Error('old-boom'));
    const oldAck = await oldAct;
    expect(oldAck.ok).toBe(false);
    expect(bridge.view('m', nextProg, true).errors).toEqual([]);
  });

  // Bug: streaming an edit patch over a settled session kept the old epoch/queue so an in-flight mutation
  // could write into the replacement edit and a press during streaming could run after settle.
  test('streaming an edit patch over a settled session cancels pending mutations and refuses presses immediately', async () => {
    const slow = Promise.withResolvers<unknown>();
    const bridge = createOpenUIBridge({ library, tools: () => slow.promise });
    const base =
      '$x = "a"\n' +
      'root = Stack([Text($x), go, ping])\n' +
      'm = Mutation("save", {})\n' +
      'go = Button("Go", Action([@Run(m), @Set($x, "old-mutated")]))\n' +
      'ping = Button("Ping", @ToAssistant("ping"))\n';
    bridge.view('b', base, true);
    const settled = bridge.view('e', 'extra = Text("1")\n', true, 'b');

    // Launch a pending mutation on the settled edit, then start streaming a replacement patch.
    const pendingOld = bridge.act('e', byComponent(settled, 'go').id, 'press', '');
    await turns();
    const streaming = bridge.view('e', 'extra = Text("2', false, 'b');
    expect(streaming.nodes.every((n) => n.disabled)).toBe(true);

    // A press during streaming must fail immediately rather than queuing behind the old mutation.
    const duringStream = await bridge.act('e', byComponent(settled, 'ping').id, 'press', '');
    expect(duringStream.ok).toBe(false);
    expect(duringStream.error).toContain('stream to end');

    // Releasing the old mutation while streaming must abort and never apply @Set($x, "old-mutated").
    slow.resolve({ ok: true });
    const oldAck = await pendingOld;
    expect(oldAck.ok).toBe(false);

    // Settling the replacement patch must keep $x = "a" and zero spurious @ToAssistant events.
    const after = bridge.view('e', 'extra = Text("1")\n', true, 'b');
    expect(state(after)).toEqual({ $x: 'a' });
    expect(after.events).toEqual([]);
  });

  // Bug: edit(baseA) -> standalone -> edit(baseA) kept stale s.merged and leaked standalone $variables.
  test('returning to edit(baseA) after a standalone render resets standalone variables', async () => {
    const bridge = createOpenUIBridge({ library });
    bridge.view('b', '$x = "base"\nroot = Stack([Text($x)])\n', true);
    bridge.view('e', 'extra = Text("v1")\n', true, 'b');
    bridge.view('e', '$leak = "standalone"\nroot = Stack([Text($leak)])\n', true);
    const secondEdit = bridge.view('e', 'extra = Text("v2")\n', true, 'b');
    expect(state(secondEdit)).toEqual({ $x: 'base' });
  });

  // Bug: @OpenUrl forwarded unsafe schemes (javascript:) and form state skipped reserved field names like "constructor".
  test('open_url drops unsafe schemes and formState keeps reserved field names safely', async () => {
    const bridge = createOpenUIBridge({ library });
    const prog = [
      'root = Stack([Form("f", [ctor, badLink, okLink, send])])',
      'ctor = Input("constructor", "Ctor", "kept")',
      'badLink = Button("Bad", @OpenUrl("javascript:alert(1)"))',
      'okLink = Button("Ok", @OpenUrl("https://openui.com"))',
      'send = Button("Send", @ToAssistant("go"))',
    ].join('\n');
    const v = bridge.view('sec', prog, true);
    await bridge.act('sec', byComponent(v, 'badLink').id, 'press', '');
    await bridge.act('sec', byComponent(v, 'okLink').id, 'press', '');
    await bridge.act('sec', byComponent(v, 'send').id, 'press', '');
    const after = bridge.view('sec', prog, true);
    expect(after.events.map((e) => [e.type, e.params])).toEqual([
      ['open_url', '{"url":"https://openui.com"}'],
      ['continue_conversation', '{}'],
    ]);
    const formState = JSON.parse(after.events[1]!.formState) as { f: Record<string, { value: string }> };
    const ctorField = Object.getOwnPropertyDescriptor(formState.f, 'constructor')?.value as
      | { value: string }
      | undefined;
    expect(ctorField?.value).toBe('kept');
  });
});
