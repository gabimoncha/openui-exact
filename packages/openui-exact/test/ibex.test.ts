import { expect, test } from 'bun:test';
import { createIbexRenderer, renderOpenUI } from '../../openui-exact-ibex/runtime.ts';

const source = `$n = 0
root = Stack(@Each(rows, "x", Button(x, Action([@Set($n, $n + 1), @ToAssistant(x + $n)]))))
rows = ["A", "B"]
`;

test('a fresh realm restores row state and returns each event exactly once', async () => {
  const view = (checkpoint = '', id = '') =>
    renderOpenUI('fixtures', 'reply', source, true, '', checkpoint, id, id ? 'press' : '', '');
  const first = await view();
  const [a, b] = first.ui.nodes.filter((n) => n.type === 'Button');
  const second = await view(first.checkpoint, b!.id);
  const third = await view(second.checkpoint, a!.id);
  expect(second.ui.events.map((e) => [e.seq, e.message])).toEqual([[1, 'B1']]);
  expect(third.ui.events.map((e) => [e.seq, e.message])).toEqual([[2, 'A2']]);
  expect((await view(third.checkpoint)).ui.events).toEqual([]);
  await expect(
    renderOpenUI('fixtures', 'other', source, true, '', third.checkpoint, b!.id, 'press', ''),
  ).rejects.toThrow('Mismatched OpenUI checkpoint');
});

test('an unfinished reply cannot invoke a mutation', async () => {
  const calls: string[] = [];
  const render = createIbexRenderer({
    tools: async (name) => {
      calls.push(name);
      return { ok: true };
    },
  });
  const lang = 'root = Stack([submit])\nm = Mutation("write", {})\nsubmit = Button("Confirm", @Run(m))\n';
  const first = await render('fixtures', 'm', lang, false, '', '', '', '', '');
  const submit = first.ui.nodes.find((n) => n.type === 'Button')!;
  const early = await render('fixtures', 'm', lang, false, '', first.checkpoint, submit.id, 'press', '');
  expect(early.ack.ok).toBe(false);
  expect(calls).toEqual([]);
  const done = await render('fixtures', 'm', lang, true, '', early.checkpoint, '', '', '');
  const accepted = await render('fixtures', 'm', lang, true, '', done.checkpoint, submit.id, 'press', '');
  expect(accepted.ack.ok).toBe(true);
  await render('fixtures', 'm', lang, true, '', accepted.checkpoint, '', '', '');
  expect(calls).toEqual(['write']);
});
