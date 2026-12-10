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
//
// It also writes packages/openui-exact/terminal-levels.contract, the same
// levels for Exact's terminal host, from components/terminal/: there a
// `component Term<Library><Type>View` draws the leaf, and a leaf without one
// draws through `TermUnknown`. The GUI registry skips that folder.
import { Glob } from 'bun';
import { resolve } from 'node:path';
import { MAX_DEPTH } from '../packages/openui-exact/src/bridge/flatten.ts';
import { PACKAGE } from './exact.ts';
import { emit, finish, header } from './gen-util.ts';
import { enumsOf } from './gen-seam.ts';

const OUT = resolve(PACKAGE, 'levels.contract');
const TERMINAL_OUT = resolve(PACKAGE, 'terminal-levels.contract');
const PASSED = ['n', 'ui', 'press', 'edit'] as const;
/** What each level reads from components/layout/Container.contract, which draws a container's box and chrome. */
const CONTAINER_USES = [
  'ContainerChrome',
  'hasChrome',
  'boxState',
  'isPressable',
  'itemMarker',
  'itemLine',
  'boxOf',
  'boxGap',
  'boxAlign',
  'boxJustify',
  'boxBorderColor',
  'boxRole',
].join(', ');

type View = { type: string; component: string; props: string[]; file: string };

export async function registry(): Promise<View[]> {
  const views: View[] = [];
  for await (const file of new Glob('components/*/*.contract').scan({ cwd: PACKAGE })) {
    if (file.startsWith('components/terminal/')) continue;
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

function level(k: number, views: View[], members: string[]): string {
  const last = k === MAX_DEPTH - 1;
  const children = last
    ? '                text "…" testId=`${n.testId}/more` color="-exact-secondary-label"'
    : `                Level${k + 1}(
                  ui=ui,
                  start=(n.surface == "tabs" ? n.childStart + s.tab : n.childStart),
                  count=(n.surface == "tabs" ? min(1, n.childCount) : (s.open ? n.childCount : 0)),
                  parent=start + i,
                  press=press,
                  edit=edit,
                  picked=picked,
                  flipped=flipped,
                  pick=pick,
                  toggle=toggle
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
    // The index in \`ui.nodes\` of the node whose children these are, or -1.
    parent: number
    press: action
    edit: action
    // The reply's picked tabs and flipped accordion items, which OpenUIReply
    // keeps, and the actions that change them.
    picked: string[]
    flipped: string[]
    pick: action
    toggle: action
  view
    for n, i in ui.nodes.slice(start, start + count) key=n.id
      match n.view
        case "Container"
          // The node's picked tab and open state, and its layout row, each read once.
          for s in [boxState(ui, picked, flipped, n)] key=n.id
            for l in [boxOf(ui, n)] key=n.id
              column testId=n.testId
                id=n.testId
                display=(l.columns != "" ? "grid" : "flex")
                grid-template-columns=(l.columns != "" ? l.columns : "none")
                flex-direction=(n.direction == "row" ? "row" : "column")
                flex-wrap=(n.wrap ? "wrap" : "nowrap")
                gap=(l.space >= 0 ? l.space : boxGap(n.gap))
                align-items=boxAlign(n.align, n.direction)
                justify-content=boxJustify(n.justify)
                overflow-x=(n.surface == "carousel" ? "auto" : "visible")
                scroll-snap-type=(n.surface == "carousel" ? "x mandatory" : "none")
                scroll-snap-align="start"
                position="relative"
                pointer-events=(isPressable(n) ? "none" : "auto")
                padding=l.padding
                border-radius=l.radius
                border-width=(l.border ? 1 : 0)
                border-style="solid"
                border-color=boxBorderColor(ui, n)
                background-color=(l.background != "" ? l.background : "transparent")
                width=(l.width != "" ? l.width : "auto")
                height=(l.height != "" ? l.height : "auto")
                flex=l.flex
                role=boxRole(n)
                aria-label=n.label
                aria-labelledby=(n.surface == "tab" ? \`\${n.testId}/tab\` : "")
                if hasChrome(n)
                  ContainerChrome(
                    n=n,
                    ui=ui,
                    tab=s.tab,
                    open=s.open,
                    marker=itemMarker(ui, parent, n, i),
                    line=itemLine(ui, parent),
                    pick=pick,
                    toggle=toggle
                  )
                // A Pressable's whole tile is one button under its content,
                // which takes no pointer events, so a press anywhere is the button's.
                if isPressable(n)
                  button press=press(n.id)
                    aria-label=n.label
                    testId=\`\${n.testId}/press\`
                    position="absolute"
                    inset=0
                    pointer-events="auto"
                    -exact-hit-slop="6px"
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

/** The terminal views: each `component Term<Library><Type>View` under components/terminal/. */
export async function terminalRegistry(): Promise<View[]> {
  const views: View[] = [];
  for await (const file of new Glob('components/terminal/*.contract').scan({ cwd: PACKAGE })) {
    const source = await Bun.file(resolve(PACKAGE, file)).text();
    for (const match of source.matchAll(/^component Term(\w+)View\n((?:[ \t]+.*\n|\n)*)/gm)) {
      const propsBlock = /^ {2}props\n((?: {4}.*\n)*)/m.exec(match[2] ?? '')?.[1] ?? '';
      const props = [...propsBlock.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1]!);
      const unknown = props.filter((p) => !(PASSED as readonly string[]).includes(p));
      if (unknown.length)
        throw new Error(
          `${file}: Term${match[1]}View props ${unknown.join(', ')}; a view takes only ${PASSED.join(', ')}`,
        );
      views.push({ type: match[1]!, component: `Term${match[1]}View`, props, file });
    }
  }
  const seen = new Set<string>();
  for (const view of views) {
    if (seen.has(view.type)) throw new Error(`two terminal views draw ${view.type}`);
    seen.add(view.type);
  }
  return views.sort((a, b) => a.type.localeCompare(b.type));
}

function terminalLevel(k: number, views: View[], members: string[]): string {
  const children =
    k === MAX_DEPTH - 1
      ? '              text "…" testId=`${n.testId}/more` color="-exact-secondary-label"'
      : `              TermLevel${k + 1}(
                ui=ui,
                start=(n.surface == "tabs" ? n.childStart + tab : n.childStart),
                count=(n.surface == "tabs" ? min(1, n.childCount) : (termOpen(ui, flipped, n) ? n.childCount : 0)),
                parent=start + i,
                press=press,
                edit=edit,
                picked=picked,
                flipped=flipped,
                pick=pick,
                toggle=toggle
              )`;
  const byType = new Map(views.map((view) => [view.type, view]));
  const dispatch = members
    .filter((member) => member !== 'Container')
    .map((member) => {
      const view = byType.get(member);
      return `        case "${member}"\n          ${view ? call(view) : 'TermUnknown(n=n)'}`;
    })
    .join('\n');
  return `
component TermLevel${k}
  props
    ui: OpenUIView
    start: number
    count: number
    // The index in \`ui.nodes\` of the node whose children these are, or -1.
    parent: number
    press: action
    edit: action
    // The reply's picked tabs and flipped accordion items, which
    // OpenUITerminalRenderer keeps, and the actions that change them.
    picked: string[]
    flipped: string[]
    pick: action
    toggle: action
  view
    for n, i in ui.nodes.slice(start, start + count) key=n.id
      match n.view
        case "Container"
          // The node's picked tab, read once.
          for tab in [termTab(ui, picked, n)] key=n.id
            column testId=n.testId
              flex-direction=(n.direction == "row" ? "row" : "column")
              flex-wrap=(n.direction == "row" ? "wrap" : "nowrap")
              row-gap=(n.direction == "row" ? "0" : columnGap(n))
              column-gap=(n.direction == "row" ? rowGap(n) : "0")
              flex-grow=(inRow(ui, parent) ? 1 : 0)
              flex-basis=(inRow(ui, parent) ? "16ch" : "auto")
              padding=(framed(n) ? "0 1ch" : "0")
              border-width=(framed(n) ? 1 : 0)
              border-style="solid"
              border-radius=(framed(n) ? 1 : 0)
              border-color="-exact-separator"
              role=(n.surface == "tab" ? "tabpanel" : "none")
              aria-label=n.label
              TermChrome(
                n=n,
                ui=ui,
                tab=tab,
                open=termOpen(ui, flipped, n),
                parent=parent,
                place=i,
                pick=pick,
                toggle=toggle
              )
${children}
${dispatch}
`;
}

export async function generateTerminal(): Promise<string> {
  const views = await terminalRegistry();
  const members = await viewTypes();
  const orphans = views.filter((view) => !members.includes(view.type));
  if (orphans.length)
    throw new Error(
      `${orphans.map((v) => v.file).join(', ')}: ${orphans.map((v) => v.type).join(', ')} is not in ViewType; a terminal view is named Term<Library><Type>View after a leaf of that library (TermFixturesTextView)`,
    );
  const files = [...new Set(views.map((view) => view.file))].sort();
  const uses = files
    .map((file) => {
      const names = views.filter((view) => view.file === file).map((view) => view.component);
      return `use ${names.join(', ')} from "./${file}"`;
    })
    .join('\n');
  const text = `${header('gen-levels.ts', 'packages/openui-exact/components/terminal/*.contract')}
// ${MAX_DEPTH} levels for the terminal host; each container hands its children to the next level.
use UINode, OpenUIView from "./shapes.contract"
use TermUnknown from "./components/terminal/Unknown.contract"
use TermChrome, framed, inRow, columnGap, rowGap, termTab, termOpen from "./components/terminal/Box.contract"
${uses}
${Array.from({ length: MAX_DEPTH }, (_, k) => terminalLevel(k, views, members)).join('')}`;
  for (let k = 1; k < MAX_DEPTH; k++) {
    const sites = text.split(`TermLevel${k}(`).length - 1;
    if (sites !== 1)
      throw new Error(`terminal-levels.contract calls TermLevel${k} ${sites} times; each level has one call site`);
  }
  return text;
}

if (import.meta.main) {
  const outputs = new Map([
    [OUT, await generate()],
    [TERMINAL_OUT, await generateTerminal()],
  ]);
  finish('gen-levels', outputs, await emit(outputs));
}
