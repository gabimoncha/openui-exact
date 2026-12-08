// Writes packages/openui-exact/levels.contract: the OpenUI tree drawn as
// written-out levels, since a Contract component cannot use itself.
//
//   bun tools/gen-levels.ts           write the file
//   bun tools/gen-levels.ts --check   exit 1 when the file is out of date
//
// Level k draws a range of rows of the node table and matches each node's
// `view` (the `ViewType` enum tools/gen-library.ts writes), with a case for
// every member. `Container` draws its box and chrome (components/layout/
// Container.contract) and hands its children's range to Level k+1, at the one
// call site of Level k+1, so the inlined view grows linearly with the depth.
// Tabs narrow that range to the open tab, a closed accordion item to none;
// both keep what a person picked in the level's state. A leaf type draws
// through the component registered for it, or through `UnknownNode` until one is.
//
// The registry is the files under packages/openui-exact/components/<group>/:
// a file `<Library><Type>.contract` that declares `component <Library><Type>View`
// draws the leaf <Type> of the library whose `views` prefix is <Library>
// (`FixturesTextView` draws the fixtures `Text`). The generated call passes the props the
// component declares, from `n` (the node), `ui` (the snapshot), `press` and `edit`.
import { Glob } from 'bun';
import { resolve } from 'node:path';
import { MAX_DEPTH } from '../packages/openui-exact/src/bridge/flatten.ts';
import { PACKAGE } from './exact.ts';
import { emit, finish, header } from './gen-util.ts';
import { enumsOf } from './gen-seam.ts';

const OUT = resolve(PACKAGE, 'levels.contract');
const PASSED = ['n', 'ui', 'press', 'edit'] as const;
/** What each level reads from components/layout/Container.contract, which draws a container's box and chrome. */
const CONTAINER_USES = [
  'ContainerChrome',
  'hasChrome',
  'isPressable',
  'tabOf',
  'isOpen',
  'bodyStart',
  'bodyCount',
  'boxGap',
  'boxAlign',
  'boxJustify',
  'boxPadding',
  'boxRadius',
  'boxBorder',
  'boxBorderColor',
  'boxBackground',
  'boxColumns',
  'boxWidth',
  'boxHeight',
  'boxFlex',
  'boxRole',
].join(', ');

type View = { type: string; component: string; props: string[]; file: string };

export async function registry(): Promise<View[]> {
  const views: View[] = [];
  for await (const file of new Glob('components/*/*.contract').scan({ cwd: PACKAGE })) {
    const source = await Bun.file(resolve(PACKAGE, file)).text();
    for (const match of source.matchAll(/^component (\w+)View\n((?:[ \t]+.*\n|\n)*)/gm)) {
      const body = match[2] ?? '';
      const propsBlock = /^ {2}props\n((?: {4}.*\n)*)/m.exec(body)?.[1] ?? '';
      const props = [...propsBlock.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]!);
      const unknown = props.filter((p) => !(PASSED as readonly string[]).includes(p));
      if (unknown.length)
        throw new Error(`${file}: ${match[1]}View props ${unknown.join(', ')}; a view takes only ${PASSED.join(', ')}`);
      views.push({ type: match[1]!, component: `${match[1]}View`, props, file });
    }
  }
  const seen = new Set<string>();
  for (const view of views) {
    if (seen.has(view.type)) throw new Error(`two views draw ${view.type}`);
    seen.add(view.type);
  }
  return views.sort((a, b) => a.type.localeCompare(b.type));
}

const call = (view: View) => `${view.component}(${view.props.map((p) => `${p}=${p}`).join(', ')})`;

/** The members of `ViewType`, which tools/gen-library.ts writes from the libraries. */
async function viewTypes(): Promise<string[]> {
  const [viewType] = await enumsOf(resolve(PACKAGE, 'components/generated/views.contract'), ['ViewType']);
  if (!viewType) throw new Error('components/generated/views.contract declares no ViewType: run bun run gen');
  return viewType.members;
}

// A box with `press` is a control on every host, and Contract attaches no
// handler conditionally, so a container takes no press: a pressable one draws
// a button over its whole box (positioned, so it paints over its in-flow children).
function level(k: number, views: View[], members: string[]): string {
  const last = k === MAX_DEPTH - 1;
  const children = last
    ? '            text "…" testId=`${n.testId}/more` color="-exact-secondary-label"'
    : `            Level${k + 1}(
              ui=ui,
              start=bodyStart(picked, n),
              count=bodyCount(ui, picked, flipped, n),
              press=press,
              edit=edit
            )`;
  const byType = new Map(views.map((view) => [view.type, view]));
  // Every member has a case, so the match needs no `else`: a member added to
  // ViewType without a case here fails the Contract build.
  const dispatch = members
    .filter((member) => member !== 'Container')
    .map((member) => {
      const view = byType.get(member);
      return `        case "${member}"\n          ${view ? call(view) : 'UnknownNode(n=n)'}`;
    })
    .join('\n');
  return `
component Level${k}
  props
    ui: OpenUIView
    start: number
    count: number
    press: action
    edit: action
  // The tab each Tabs drawn here shows ("<id>=<index>"), and the accordion
  // items whose open state a person flipped. Both outlive the stream's chunks.
  state picked: string[] = []
  state flipped: string[] = []
  action pick(id: string, i: number)
    picked = picked.filter(p => not p.startsWith(\`\${id}=\`)).concat([\`\${id}=\${i}\`])
  action toggle(id: string)
    flipped = flipped.includes(id) ? flipped.filter(f => f != id) : flipped.concat([id])
  view
    for n in ui.nodes.slice(start, start + count) key=n.id
      match n.view
        case "Container"
          column testId=n.testId
            display=(boxColumns(ui, n) != "" ? "grid" : "flex")
            grid-template-columns=(boxColumns(ui, n) != "" ? boxColumns(ui, n) : "none")
            flex-direction=(n.direction == "row" ? "row" : "column")
            flex-wrap=(n.wrap ? "wrap" : "nowrap")
            gap=boxGap(n.gap)
            align-items=boxAlign(n.align, n.direction)
            justify-content=boxJustify(n.justify)
            overflow-x=(n.surface == "carousel" ? "auto" : "visible")
            position="relative"
            padding=boxPadding(ui, n)
            border-radius=boxRadius(ui, n)
            border-width=boxBorder(ui, n)
            border-style="solid"
            border-color=boxBorderColor(ui, n)
            background-color=boxBackground(ui, n)
            width=boxWidth(ui, n)
            height=boxHeight(ui, n)
            flex=boxFlex(ui, n)
            role=boxRole(n)
            aria-label=n.label
            if hasChrome(n)
              ContainerChrome(
                n=n,
                ui=ui,
                tab=tabOf(picked, n),
                open=isOpen(ui, flipped, n),
                pick=pick,
                toggle=toggle
              )
            if isPressable(n)
              view testId=\`\${n.testId}/press\`
                position="absolute"
                inset=0
                role="button"
                aria-label=n.label
                press=press(n.id)
${children}
${dispatch}
`;
}

export async function generate(): Promise<string> {
  const views = await registry();
  const members = await viewTypes();
  const orphans = views.filter((view) => !members.includes(view.type));
  if (orphans.length)
    throw new Error(
      `${orphans.map((v) => v.file).join(', ')}: ${orphans.map((v) => v.type).join(', ')} is not in ViewType; a view is named <Library><Type>View after a leaf of that library (FixturesTextView)`,
    );
  const uses = views.map((view) => `use ${view.component} from "./${view.file}"`).join('\n');
  const text = `${header('gen-levels.ts', 'packages/openui-exact/components/*/*.contract')}
// ${MAX_DEPTH} levels; each container hands its children to the next level.
use UINode, OpenUIView from "./shapes.contract"
use UnknownNode from "./components/core/Unknown.contract"
use ${CONTAINER_USES} from "./components/layout/Container.contract"
${uses}
${Array.from({ length: MAX_DEPTH }, (_, k) => level(k, views, members)).join('')}`;
  // Exact inlines each call of a level, so a second call site of Level k+1
  // doubles the code under it at every level. Containers share the one site.
  for (let k = 1; k < MAX_DEPTH; k++) {
    const sites = text.split(`Level${k}(`).length - 1;
    if (sites !== 1) throw new Error(`levels.contract calls Level${k} ${sites} times; each level has one call site`);
  }
  return text;
}

if (import.meta.main) {
  const outputs = new Map([[OUT, await generate()]]);
  finish('gen-levels', outputs, await emit(outputs));
}
