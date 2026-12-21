import { $ } from 'bun';
import { strict as assert } from 'node:assert';
import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createOpenUIBridge,
  findLibrary,
  assertValidView,
  type OpenUIView,
} from '../packages/openui-exact/src/index.ts';
import layout from '../apps/demo/frames/w3-layout.fixture.mts';
import text from '../apps/demo/frames/w3-text.fixture.mts';
import forms from '../apps/demo/frames/w4-forms.fixture.mts';
import { DATA_PROGRAM, DRAWING_PROGRAM } from '../apps/demo/frames/w5-programs.ts';
import { packet, recordings } from '../apps/ibex/recordings.ts';
import { ROOT } from './exact.ts';
import { bin, sdk } from './ibex-sdk.ts';
import { root } from './ibex-package.ts';

type Action = [id: string, value?: string];
type Args = [string, string, string, boolean, string, string | true, string, string, string];

async function cases() {
  const shows = recordings();
  const inputs: Args[][] = [];
  const views: OpenUIView[] = [];
  const names: string[] = [];
  function append(args: Args, ui: OpenUIView, steps: Args[]) {
    names.push(args[1] + ':' + (args[6] || args[7] || steps.length));
    views.push(ui);
    steps.push(args);
  }
  async function scenario(
    library: string,
    name: string,
    source: string,
    actions: Action[],
    base = '',
    parts: string[] = [],
  ) {
    const steps: Args[] = [];
    inputs.push(steps);
    const bridge = createOpenUIBridge({
      library: findLibrary(library)!,
      verify: true,
      ...(name === 'tools' ? { tools: async (_tool: string, args: Record<string, unknown>) => ({ n: args.n }) } : {}),
    });
    async function settled() {
      for (let i = 0; i < 64; i++) {
        const view = bridge.view(name, source, true, base);
        if (!view.loading) return view;
        await Promise.resolve();
      }
      throw new Error('Pending oracle query');
    }
    if (base) {
      const initial = shows.find((r) => r.name === base)!.text;
      append([library, base, initial, true, '', '', '', '', ''], bridge.view(base, initial, true), steps);
    }
    for (const prefix of parts) {
      append(
        [library, name, prefix, false, base, base ? true : '', '', '', ''],
        bridge.view(name, prefix, false, base),
        steps,
      );
    }
    let ui = await settled();
    append([library, name, source, true, base, base ? true : '', '', '', ''], ui, steps);
    for (const [id, value] of actions) {
      const node = id ? ui.nodes.find((n) => n.testId === name + ':' + id)?.id : '';
      if (node === undefined) throw new Error('Missing ' + name + ':' + id);
      const kind = value === undefined ? 'press' : 'edit';
      await bridge.act(name, node, kind, value ?? '');
      ui = await settled();
      append([library, name, source, true, base, true, node, kind, value ?? ''], ui, steps);
    }
  }
  const actions = new Map<string, Action[]>([
    ['order', [['pick'], ['save'], ['pick']]],
    ['rename', [['nameField', 'Fresh reply'], ['useDefault'], ['clear']]],
    [
      'airport',
      [
        ['route', 'Train'],
        ['trip', 'Jamaica'],
      ],
    ],
    ['orbit', [['panel', 'Radio']]],
    ['race', [['', 'frame'], ['', 'frame'], ['play'], ['play']]],
    ['form', [['submit'], ['nameField', 'Ada'], ['emailField', 'a@example.org'], ['submit']]],
  ]);
  for (const show of shows)
    await scenario(
      show.library,
      show.name,
      show.text,
      actions.get(show.name) ?? [],
      show.base,
      [0, 1, 2, 3, 4].map((i) => packet(show, i).text),
    );
  await scenario('default', 'layout', layout.openuiStream().text, []);
  await scenario('default', 'text', text.openuiStream().text, []);
  await scenario('default', 'controls', forms.openuiStream().text, [
    ['send'],
    ['name', 'Ada'],
    ['qty', '1.'],
    ['more'],
    ['drink', 'Tea'],
    ['agree', 'true'],
    ['tile'],
    ['send'],
    ['timer', 'start'],
    ['', 'tick'],
    ['', 'tick'],
    ['timer', 'reset'],
  ]);
  await scenario('default', 'data', DATA_PROGRAM, []);
  await scenario('default', 'drawing', DRAWING_PROGRAM, [['toggle'], ['panel', 'Radio'], ['trip', 'Park']]);
  await scenario(
    'default',
    'builtins',
    'root = Col([Text(@Format(1234.5, "currency")), Text(@FormatDate("2026-04-04", "long")), Text("hello")])',
    [],
  );
  await scenario(
    'fixtures',
    'missing',
    'root = Stack([Text("" + q.n), go])\nq = Query("missing", {}, {n: 0}, 1)\ngo = Button("Go", @Run(q))\n',
    [['go']],
  );
  await scenario('fixtures', 'applied', 'pick = Button("Pick C", @Set($sel, "c"))\n', [['pick'], ['save']], 'order');
  await scenario(
    'fixtures',
    'tools',
    '$n = 1\nroot = Stack([Text("" + q.n), go, send])\nq = Query("t", {n: $n}, {n: 0})\ngo = Button("Go", Action([@Set($n, 2), @Run(q)]))\nm = Mutation("create", {})\nsend = Button("Submit", Action([@Run(m), @ToAssistant("Done")]))\n',
    [['go'], ['send']],
  );
  return { inputs, views, names };
}

// Timing, memo counters and host-event history belong to the previous
// realm. Compare every visible field, event payload and error in full.
function semantic(ui: OpenUIView, seen: number) {
  const { revision: _, perf: __, events, ...view } = ui;
  return JSON.parse(JSON.stringify({ ...view, events: events.slice(seen) }));
}

export async function verify(archive: string) {
  const dir = resolve(root, 'verify');
  const dep = resolve(dir, 'node_modules/openui-exact-ibex');
  mkdirSync(dep, { recursive: true });
  await $`tar -xf ${archive} -C ${dep} --strip-components=1`;
  await Bun.write(
    resolve(dir, 'app.contract'),
    `component Verification:
  state request = ""
  resource result = check(request) when request != "" as shape string else empty()
  view:
    text result
`,
  );
  await Bun.write(
    resolve(dir, 'app.ts'),
    `import { createNativeIbexRenderer, renderNativeOpenUI } from 'openui-exact-ibex';
export const grants = 'clock\\ncrypto.random';
export async function check(request:string) {
  const args=JSON.parse(request) as Parameters<typeof renderNativeOpenUI>;
  const render=args[1]==='tools'?createNativeIbexRenderer({tools:async (_tool,params)=>({n:params.n})}):renderNativeOpenUI;
  return JSON.stringify(await render(...args));
}
`,
  );
  await $`${bin}/contract build app.contract --target ios -o app.plan`.cwd(dir);
  const { inputs, views, names } = await cases();
  await Bun.write(resolve(dir, 'cases.json'), JSON.stringify(inputs));
  const folder = resolve(sdk, 'js/ibex/examples');
  mkdirSync(folder, { recursive: true });
  copyFileSync(resolve(ROOT, 'apps/ibex/verify.rs'), resolve(folder, 'openui_renderer.rs'));
  await $`cargo run --locked --profile host-dev -p exact-js-ibex --example openui_renderer -- ${dir}`.cwd(sdk);
  const replies = (await Bun.file(resolve(dir, 'actual.json')).json()) as { ui: OpenUIView }[];
  assert.equal(replies.length, views.length);
  let failures = 0;
  let index = 0;
  for (const group of inputs) {
    let delivered = 0;
    for (const args of group) {
      const actual = replies[index]!.ui;
      const expected = views[index]!;
      try {
        for (const row of actual.svg) {
          const wire = row as typeof row & { payload?: string };
          const payload = wire.payload;
          delete wire.payload;
          assert.deepEqual(JSON.parse(payload!), row);
        }
        for (const row of actual.chart) {
          const wire = row as typeof row & { plot?: string };
          const payload = wire.plot;
          delete wire.plot;
          if (!row.empty) {
            const scene = JSON.parse(payload!);
            assert.ok(scene.shapes.length > 0);
            assert.equal(scene.layers.length, scene.parts.length);
            assert.deepEqual(
              scene.pointLabels,
              row.points.map((point) => point.label),
            );
          }
        }
        assertValidView(actual);
        assert.deepEqual(semantic(actual, 0), semantic(expected, delivered));
      } catch (error) {
        failures++;
        if (failures <= 6) console.error(names[index], String(error).slice(0, 840));
      }
      if (args[3]) delivered = expected.events.length;
      index++;
    }
  }
  if (failures) throw new Error(failures + ' of ' + views.length + ' Ibex views differ');
  console.log(views.length + ' Ibex views match the existing renderer in ' + inputs.length + ' journeys');
}
