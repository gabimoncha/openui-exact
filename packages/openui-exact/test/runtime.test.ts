// The Level 2 runtime behind the bridge, where the spec fixtures say nothing:
// typed bindings, submit blocking, the Timer's commands and the host's clock.
import { describe, expect, test } from 'bun:test';
import { defineComponent, markReactive } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { createOpenUIBridge, fixturesLibrary, type OpenUIView } from '../src/index.ts';
import { extendLibrary } from '../src/library/library.ts';
import type { Adapter } from '../src/library/types.ts';
import { timerRunningKey, validate } from '../src/runtime/forms.ts';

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
  adapt: ({ props, form, field, submitted }) => {
    const name = String(props.name ?? '');
    const value = field(name) ?? (props.value == null ? '' : String(props.value));
    submittedSeen ||= !!submitted;
    return {
      node: { label: name },
      family: {
        name: 'form',
        row: {
          form,
          name,
          kind: typeof props.kind === 'string' ? props.kind : 'number',
          value,
          placeholder: '',
          options: [],
          checked: field(timerRunningKey(name)) === 'true',
          required: false,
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

  test('a query refreshes after its interval of ticks, and the view waits for its fetch', async () => {
    // Bug: refreshInterval ran on lang-core's setInterval, which Exact's data module has no clock for.
    let calls = 0;
    const bridge = createOpenUIBridge({
      library: fixturesLibrary,
      tools: async () => ({ n: ++calls }),
    });
    const text = 'root = Stack([Text("" + q.n)])\nq = Query("count", {}, {n: 0}, 2)\n';
    const first = await bridge.sources.openuiView(['m', text, true, '']);
    expect(first.nodes[1]?.label).toBe('1');
    expect(first.ticking).toBe(true);
    await bridge.act('m', '', 'edit', 'tick');
    expect(calls).toBe(1);
    await bridge.act('m', '', 'edit', 'tick');
    expect(calls).toBe(2);
    expect(bridge.view('m', text, true).nodes[1]?.label).toBe('2');
  });
});
