// The bridge, driven as the demo drives it: the recorded order stream fed one
// chunk at a time, then a press and an edit.
import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { readRecording } from '../../../apps/server/server.ts';
import { createOpenUIBridge, fixturesLibrary, type OpenUIView } from '../src/index.ts';

const recording = await readRecording(resolve(import.meta.dir, '../../../fixtures/streams/order.jsonl'));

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

const byId = (view: OpenUIView, id: string) => view.nodes.find((n) => n.id === id);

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
    for (const node of final.nodes) {
      const children = final.nodes.slice(node.childStart, node.childStart + node.childCount);
      expect(children.every((c) => c.parent === node.id)).toBe(true);
    }
    expect(final.nodes.filter((n) => n.parent === '').map((n) => n.id)).toEqual(['root']);
  });

  test('controls are disabled while the message streams', () => {
    const { views, final } = stream();
    const mid = views.find((v) => byId(v, 'pick'))!;
    expect(byId(mid, 'pick')?.disabled).toBe(true);
    expect(byId(final, 'pick')?.disabled).toBe(false);
  });

  test('companion tables carry the table and the metrics', () => {
    const { final } = stream();
    const items = byId(final, 'items')!;
    expect(items.family).toBe('table');
    expect(final.table[items.props]?.columns.map((c) => c.cells)).toEqual([
      ['Tea', 'Cups', 'Tray'],
      ['2', '4', '1'],
    ]);
  });

  test('message-protocol markers are stripped, and a partial marker line is held back', () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const marked = ']]>openui:content?library=fixtures%401.0.0\nroot = Stack([Text("hi")])\n]]>openui:';
    expect(bridge.view('p', marked, false).errors).toEqual([]);
    expect(bridge.view('p', `${marked}end\n`, true).nodes.map((n) => n.type)).toEqual(['Stack', 'Text']);
  });
});

describe('actions', () => {
  test('a press runs @Set at tap time and the next view shows the new state', async () => {
    const { bridge, final } = stream();
    expect(byId(final, 'order.0')?.label).toBe('a');
    expect(await bridge.act('m', 'pick', 'press', '')).toEqual({ seq: 0, ok: true, error: '' });
    const after = bridge.view('m', bridge.program('m'), true);
    expect(byId(after, 'order.0')?.label).toBe('b');
    expect(after.state).toEqual([{ name: '$sel', value: '"b"' }]);
  });

  test('@ToAssistant becomes a host event; presses wait for the stream to end', async () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text = recording.chunks.map((c) => c.text).join('');
    bridge.view('m', text, false);
    expect((await bridge.act('m', 'save', 'press', '')).ok).toBe(false);
    bridge.view('m', text, true);
    expect((await bridge.act('m', 'save', 'press', '')).ok).toBe(true);
    const event = bridge.view('m', text, true).events[0];
    expect(event).toMatchObject({ seq: 1, node: 'save', type: 'continue_conversation', message: 'Save order' });
  });

  test('an edit writes the field and its bound $variable', async () => {
    const bridge = createOpenUIBridge({ library: fixturesLibrary });
    const text = '$q = ""\nroot = Stack([Form("f", [q]), Text($q)])\nq = Input("query", "Search", $q)\n';
    bridge.view('e', text, true);
    expect((await bridge.act('e', 'q', 'edit', 'tea')).ok).toBe(true);
    const view = bridge.view('e', text, true);
    expect(view.form[0]).toMatchObject({ form: 'f', name: 'query', value: 'tea' });
    expect(view.nodes.find((n) => n.type === 'Text')?.label).toBe('tea');
  });
});
