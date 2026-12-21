// The GUI views of OpenUI for Exact 3 (Contract Slate v1), made from the
// package's own Exact 2 Contract views: shapes.contract, the component views
// under components/, the generated levels.contract and renderer.contract. Each
// file is read, its imports are dropped, its retired spellings are rewritten
// to Slate v1, and the files are joined into one text that an app appends
// below its own root component:
//
//   OpenUIRenderer(ui=ui, press=press, edit=edit)
//
// with `press(id: string)` and `edit(id: string, value: string)` actions.
// `views(host)` adapts the few places a host draws differently.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { portable } from '../portable.ts';
import { accents } from '../colors.ts';

type Host = 'ios' | 'android' | 'macos' | 'web' | 'linux' | 'windows';
export const HOSTS: readonly Host[] = ['ios', 'android', 'macos', 'web', 'linux', 'windows'];

const PACKAGE = resolve(import.meta.dir, '../../openui-exact');

// Declarations first, then helpers and leaf views, then the levels and the
// renderer, each file once. A file is a path from the package root.
const FILES = [
  'components/generated/views.contract',
  'shapes.contract',
  'components/core/helpers.contract',
  'components/text/Tokens.contract',
  'components/text/Runs.contract',
  'components/core/target.contract',
  'components/core/RemoteButton.contract',
  'components/core/Unknown.contract',
  'components/forms/field.contract',
  'components/layout/Container.contract',
];

// Every leaf view's file, in the order levels.contract imports them.
function leafFiles(levels: string): string[] {
  const files: string[] = [];
  for (const m of levels.matchAll(/^use \w+(?:, \w+)* from "\.\/(components\/[^"]+)"$/gm)) {
    const file = m[1]!;
    if (!FILES.includes(file) && !files.includes(file)) files.push(file);
  }
  return files;
}

const read = (file: string) => readFileSync(resolve(PACKAGE, file), 'utf8');

// No host draws an SVG from data. iOS, macOS, Android, Linux and Windows draw
// an svg from the vector catalogue: fixed geometry, with only its paints bound
// to state, and no loop, viewBox, transform, text or transition. The web binds
// a style only to one of a finite set of literals, which a program's colours,
// opacities and transforms are not. So every host draws a chart's marks as
// boxes (contract/plot.contract) and a drawing as the rows of text the Svg
// adapter rasterised (contract/drawing.contract).
const ALL = HOSTS;
// Hosts that bind no display, grid tracks or overflow to state: a grid or a
// carousel wraps its cells in a row there. (Windows shares the Linux presenter.)
const NATIVE: readonly Host[] = ['ios', 'macos', 'android', 'linux', 'windows'];
const APPLE: readonly Host[] = ['ios', 'macos'];
const WEB: readonly Host[] = ['web'];

// Edits to one file that no general rewrite covers, for every host or the
// hosts named. Each must still match its file, so a change to the Exact 2
// view fails here rather than on a device.
type Patch = { file: string; hosts?: readonly Host[]; find: RegExp; replace: string; why: string };
const PATCHES: Patch[] = [
  {
    file: 'components/data/DefaultChart.contract',
    find: /font-size=\(tv \? "-exact-title2" : "-exact-footnote"\)/,
    replace: 'font=(tv ? "-exact-title2" : "-exact-footnote")',
    why: 'Use the semantic font property for a text style.',
  },
  {
    file: 'components/data/DefaultChart.contract',
    find: /\n {6}if c\.kind == "pie" or c\.kind == "donut"\n[\s\S]*?(?=\n {6}if data\n)/,
    replace: '\n      NativePlot(n=n, c=c, active=active, pick=pick)',
    why: 'No host draws an SVG from data: NativePlot draws the marks as boxes.',
  },
  {
    file: 'levels.contract',
    hosts: NATIVE,
    find: /\n *display=\(l\.columns != "" \? "grid" : "flex"\)\n *grid-template-columns=.*/g,
    replace: '',
    why: 'These hosts bind no display or grid tracks to state: a grid wraps its cells in a row.',
  },
  {
    file: 'levels.contract',
    hosts: NATIVE,
    find: /flex-direction=\(n\.direction == "row" \? "row" : "column"\)\n( *)flex-wrap=\(n\.wrap \? "wrap" : "nowrap"\)/g,
    replace:
      'flex-direction=(l.columns != "" or n.surface == "carousel" or n.direction == "row" ? "row" : "column")\n' +
      '$1flex-wrap=(l.columns != "" or n.surface == "carousel" or n.wrap ? "wrap" : "nowrap")',
    why: 'These hosts bind no display or grid tracks to state: a grid wraps its cells in a row.',
  },
  {
    file: 'levels.contract',
    hosts: NATIVE,
    find: /\n *overflow-x=\(n\.surface == "carousel" \? "auto" : "visible"\)\n *scroll-snap-type=.*/g,
    replace: '',
    why: 'These hosts bind no overflow to state: a carousel wraps its slides.',
  },
  {
    file: 'levels.contract',
    hosts: WEB,
    find: /display=\(l\.columns != "" \? "grid" : "flex"\)\n( *)grid-template-columns=\(l\.columns != "" \? l\.columns : "none"\)/g,
    replace:
      'display=(l.columns != "" and n.surface != "carousel" ? "grid" : "flex")\n' +
      '$1grid-template-columns=gridTracks(l.columns)',
    why: 'The web binds grid tracks only to one of a finite set of literals: a grid keeps its column count (up to 6), not its minimum widths.',
  },
  {
    file: 'levels.contract',
    hosts: WEB,
    find: /flex-wrap=\(n\.wrap \? "wrap" : "nowrap"\)/g,
    replace: 'flex-wrap=(n.surface == "carousel" or n.wrap ? "wrap" : "nowrap")',
    why: 'The web sizes no carousel slide without its grid track: a carousel wraps its slides.',
  },
  ...[
    'components/data/DefaultChart.contract',
    'components/data/DefaultTable.contract',
    'components/data/FixturesTable.contract',
    'components/text/DefaultMarkdown.contract',
  ].map((file): Patch => ({
    file,
    hosts: NATIVE,
    find: / border-spacing=0/g,
    replace: '',
    why: 'These hosts draw a table without cell spacing and refuse border-spacing.',
  })),
  {
    file: 'components/data/DefaultTable.contract',
    find: /\n *vertical-align="middle"/,
    replace: '',
    why: 'No host but the web of Exact 2 aligns a cell vertically; a row centres its cells.',
  },
  {
    file: 'components/text/DefaultMarkdown.contract',
    hosts: WEB,
    find: /text r\.text markup="markdown"/,
    replace: 'text r.plain white-space="pre-wrap"',
    why: 'The web draws Markdown only from a resource baked at build time: a live block shows its plain text.',
  },
  ...[
    'components/text/DefaultMarkdown.contract',
    'components/text/DefaultQuote.contract',
    'components/text/DefaultText.contract',
  ].map((file): Patch => ({
    file,
    hosts: WEB,
    find: /\n? *markup="markdown"/g,
    replace: '',
    why: 'The web draws Markdown only from a resource baked at build time: live text shows as written.',
  })),
  {
    file: 'components/text/DefaultText.contract',
    hosts: WEB,
    find: /line-clamp=t\.lines/,
    replace: 'line-clamp=clampLines(t.lines)',
    why: 'The web binds a style only to one of a finite set of literals.',
  },
  {
    file: 'components/forms/DefaultTextArea.contract',
    hosts: ['linux', 'windows'],
    find: /rows=f\.rows/,
    replace: 'min-height=(max(1, f.rows) * 22)',
    why: 'Linux sizes a text area by its height, not by rows: a row is 22 points.',
  },
  {
    file: 'components/text/DefaultQuote.contract',
    hosts: APPLE,
    find: /\n *role="blockquote"/,
    replace: '',
    why: 'UIKit and AppKit present no blockquote role.',
  },
  {
    file: 'components/forms/DefaultTimer.contract',
    hosts: APPLE,
    find: /\n *role="timer"/,
    replace: '',
    why: 'UIKit and AppKit present no timer role.',
  },
];

// A file a host draws with its own views from views/contract, or with none
// when another file of the set already holds them.
type Override = { files: string[]; hosts: readonly Host[]; with: string };
const OVERRIDES: Override[] = [
  {
    files: [
      'components/drawing/DefaultSvg.contract',
      'components/drawing/DefaultMotion.contract',
      'components/drawing/DefaultInteractiveSvg.contract',
      'components/drawing/DefaultMap.contract',
    ],
    hosts: ALL,
    with: 'drawing.contract',
  },
  // UIKit, Linux and the web open a popover only from a literal target.
  {
    files: ['components/layout/DefaultPopover.contract'],
    hosts: ['ios', 'linux', 'windows', 'web'],
    with: 'popover.contract',
  },
  {
    files: [
      'components/forms/DefaultSelect.contract',
      'components/forms/FixturesSelect.contract',
      'components/forms/DefaultDatePicker.contract',
      'components/forms/DefaultSlider.contract',
    ],
    hosts: ['android'],
    with: 'android-forms.contract',
  },
];

// Views a host adds beside the package's, after the file named.
const ADDITIONS: { after: string; hosts: readonly Host[]; with: string }[] = [
  { after: 'components/data/DefaultChart.contract', hosts: ALL, with: 'plot.contract' },
  { after: 'components/core/helpers.contract', hosts: WEB, with: 'web.contract' },
];

const own = (file: string) => readFileSync(resolve(import.meta.dir, 'contract', file), 'utf8');

function patch(file: string, host: Host, text: string): string {
  for (const p of PATCHES) {
    if (p.file !== file || (p.hosts && !p.hosts.includes(host))) continue;
    if (text.search(p.find) < 0) throw new Error(`${file} no longer matches ${p.find}: ${p.why}`);
    text = text.replace(p.find, p.replace);
  }
  return text;
}

// The files that make the views for `host`, each with its text.
function sources(host: Host): { file: string; text: string }[] {
  const levels = read('levels.contract');
  const files = [...FILES, ...leafFiles(levels), 'levels.contract', 'renderer.contract'];
  const out: { file: string; text: string }[] = [];
  for (const file of files) {
    const o = OVERRIDES.find((entry) => entry.hosts.includes(host) && entry.files.includes(file));
    if (o) {
      if (o.files[0] === file) out.push({ file: `ibex/views/contract/${o.with}`, text: own(o.with) });
    } else {
      out.push({ file, text: patch(file, host, file === 'levels.contract' ? levels : read(file)) });
    }
    for (const a of ADDITIONS) {
      if (a.after === file && a.hosts.includes(host))
        out.push({ file: `ibex/views/contract/${a.with}`, text: own(a.with) });
    }
  }
  return out;
}

// Lists bounded by the largest count the bridge sends, so every derive and
// action over them stays within one evaluation's list steps.
const BOUNDS: Record<string, number> = {
  nodes: 2048,
  text: 512,
  form: 256,
  table: 64,
  chart: 32,
  svg: 64,
  layout: 1024,
  errors: 64,
  events: 64,
  state: 256,
  runs: 256,
  options: 256,
  marks: 64,
  notes: 256,
  columns: 32,
  cells: 1024,
  kinds: 1024,
  tones: 1024,
  labels: 1024,
  series: 16,
  values: 1024,
  bars: 1024,
  dots: 1024,
  xTicks: 64,
  yTicks: 64,
  points: 1024,
  headers: 32,
  shapes: 2048,
  layers: 256,
  groups: 1024,
  ascii: 256,
  targets: 256,
  detail: 512,
  parts: 256,
  active: 256,
  tracks: 64,
};

const STATE_BOUND = 256;

/** The Exact 3 Contract text of OpenUIView, its nested types, and OpenUIRenderer for `host`. */
export function views(host: string, graphics = false): string {
  if (!HOSTS.includes(host as Host)) throw new Error(`Unknown Exact host: ${host}`);
  const parts = sources(host as Host);
  const imports = new Set<string>();
  if (graphics) imports.add('use openui-map, openui-drawing from "local/illustration"');
  const declared = new Map<string, string>();
  const body = parts.map(({ file, text }) => {
    if (graphics && file === 'ibex/views/contract/drawing.contract')
      return readFileSync(resolve(import.meta.dir, '../illustration.contract'), 'utf8');
    let out = slate(text, host, imports, declared);
    if (graphics && file === 'ibex/views/contract/plot.contract')
      out = out.replace('component NativePlot:', 'component PortablePlot:');
    if (graphics && file === 'shapes.contract') {
      out = out
        .replace('  labelWidth: number,', '  labelWidth: number,\n  plot: string,')
        .replace('  geography: string,', '  geography: string,\n  payload: string,');
    }
    return `// ${file}\n${out.trim()}\n`;
  });
  const source = [
    `// OpenUI views for Exact 3 (${host}), made by packages/openui-exact-ibex/views from the package's Contract views.`,
    ...imports,
    '',
    ...body,
  ]
    .join('\n')
    .concat('\n');
  const adapted = portable(source, host);
  if (!APPLE.includes(host as Host)) return adapted;
  const palette = [...accents].map(([role, hex]) => '  case "' + role + '" => "' + hex + '",').join('\n');
  const bodyWithColors = adapted
    .replace(/some\("(-exact-system-[a-z]+)"\)/g, (_, role: string) => 'some("' + (accents.get(role) ?? role) + '")')
    .replaceAll('background-color=s.color', 'background-color=applePaint(s.color)')
    .replaceAll('color=ink(n.tone)', 'color=applePaint(ink(n.tone))')
    .replaceAll('? n.tone :', '? applePaint(n.tone) :')
    .replaceAll('? r.tone :', '? applePaint(r.tone) :')
    .replaceAll('background-color=cell(c.tones, r)', 'background-color=applePaint(cell(c.tones, r))');
  return bodyWithColors + '\nfn applePaint(c: string) -> string = match c {\n' + palette + '\n  case _ => c\n}\n';
}

/**
 * One file's Exact 2 Contract as Slate v1 for `host`. Its local `use` lines are
 * dropped, and an `exact:` import is added to `imports`; `declared` holds the
 * `fn` lines seen so far, so a helper that two joined files both declare stays
 * once (a different second declaration throws). Pass one `imports` and one
 * `declared` across every file you join.
 */
export function slate(source: string, host: string, imports: Set<string>, declared: Map<string, string>): string {
  let lines = source.split('\n');
  lines = lines.filter((line, i) => {
    if (i === 0 && line.startsWith('// Generated by')) return false;
    // The host is known when the views are made: `page.platform` is its name.
    if (/^\s*resource page = exactPage\(\) as shape \w+$/.test(line)) return false;
    const use = /^use .* from "([^"]+)"$/.exec(line);
    if (!use) return true;
    if (use[1]!.startsWith('exact:')) imports.add(line);
    return false;
  });
  lines = blocks(lines);
  lines = lines.map((line) =>
    transitions(code(line))
      .replace(/\bpage\.platform\b/g, `"${host}"`)
      // A component's list state is bounded too (the open tabs and accordion items).
      .replace(/^(\s*state \w+: \w+)\[\]( =)/, `$1[${STATE_BOUND}]$2`),
  );
  if (ID_REFS_LITERAL.includes(host as Host)) lines = dropIdRefs(lines);
  // Linux (with Windows, on its presenter) widens no hit area past its box and
  // draws every button in its one style: a picked part or marker shows by
  // `aria-pressed`.
  if (host === 'linux' || host === 'windows') lines = dropAttrs(lines, LINUX_DROPS);
  if (host === 'web') lines = web(lines);
  lines = matchElse(lines);
  lines = svgHandlers(lines);
  lines = lines.filter((line) => {
    const fn = /^fn (\w+)\(/.exec(line);
    if (!fn) return true;
    const seen = declared.get(fn[1]!);
    if (seen === undefined) {
      declared.set(fn[1]!, line);
      return true;
    }
    if (seen !== line) throw new Error(`fn ${fn[1]} is declared twice, differently`);
    return false;
  });
  return lines.join('\n');
}

// The web refers only to ids it knows when it builds, and Linux (with Windows,
// on its presenter) reads no id reference: there a field's error, a tab's
// panel and a panel's tab are linked by their labels alone.
const ID_REFS_LITERAL: readonly Host[] = ['web', 'linux', 'windows'];
function dropIdRefs(lines: string[]): string[] {
  const refs = / aria-(describedby|controls|labelledby)=(\([^)]*\)|`[^`]*`|[\w.]+)(?=\s|$)/g;
  return lines.flatMap((line) => {
    if (/^\s*aria-(describedby|controls|labelledby)=/.test(line)) return [];
    return [line.replace(refs, '')];
  });
}

// The web binds a style only to one of a finite set of literals: a computed
// colour goes through contract/web.contract. It widens only a button's hit
// area, so a link keeps its own.
const WEB_PAINTS: Record<string, string> = {
  color: 'webInk',
  'background-color': 'webSurface',
  'border-color': 'webLine',
};
function web(lines: string[]): string[] {
  const out: string[] = [];
  for (const [i, raw] of lines.entries()) {
    let line = raw;
    // A symbol chosen between two literals is two texts, one shown.
    const pick = /^(\s*)image \((.+) \? ("[^"]+") : ("[^"]+")\)(.*)$/.exec(line);
    if (pick) {
      const [, indent, cond, a, b, rest] = pick;
      const next = lines[i + 1] ?? '';
      if (next.length - next.trimStart().length > indent!.length)
        throw new Error(`An image with a chosen source has attribute lines: ${line.trim()}`);
      out.push(
        `${indent}if ${cond}`,
        glyph(`${indent}  image ${a}${rest}`),
        `${indent}else`,
        glyph(`${indent}  image ${b}${rest}`),
      );
      continue;
    }
    line = glyph(line);
    if (/^\s*link /.test(line)) line = line.replace(/ -exact-hit-slop="[^"]*"/, '');
    for (const [name, fn] of Object.entries(WEB_PAINTS)) line = wrapAttr(line, name, fn);
    out.push(line);
  }
  return out;
}

// A symbol draws as its glyph (contract/web.contract `webSymbol`): in this
// renderer's live rows the web's check refuses every `symbol:` image
// ("symbol contents needs exactly one hook"), while a picture's address passes.
function glyph(line: string): string {
  const symbol = /^(\s*)image ((?:[nr])\.icon|"symbol:[^"]*"|`symbol:[^`]*`)(.*)$/.exec(line);
  if (!symbol) return line;
  const [, indent, source, rest] = symbol;
  return `${indent}text webSymbol(${source})${rest!.replace(/ alt=""/, '').replace(/ alt=(\S+)/, ' aria-label=$1')}`;
}

// What Linux's presenter (Windows shares it) does not read; `exact check linux`
// refuses each.
const LINUX_DROPS = ['-exact-hit-slop', 'buttonStyle', 'aria-required', 'aria-valuetext'];

// Drops each `name=<value>` attribute, and a line that held only one.
function dropAttrs(lines: string[], names: string[]): string[] {
  return lines.flatMap((line) => {
    let out = line;
    for (const name of names) out = mapAttr(out, name, () => null);
    return out.trim() === '' && line.trim() !== '' ? [] : [out];
  });
}

function wrapAttr(line: string, name: string, fn: string): string {
  return mapAttr(line, name, (value) =>
    value.startsWith('"') || value.startsWith(`${fn}(`) ? undefined : `${fn}(${value})`,
  );
}

// Each `name=<value>` attribute of a line through `f`: a new value, `null` to
// drop the attribute, or `undefined` to keep it.
function mapAttr(line: string, name: string, f: (value: string) => string | null | undefined): string {
  const at = new RegExp(`(^|\\s)${name.replace(/[-]/g, '\\-')}=`, 'g');
  let m: RegExpExecArray | null;
  let out = '';
  let last = 0;
  while ((m = at.exec(line))) {
    const start = m.index + m[0].length;
    let depth = 0;
    let i = start;
    for (; i < line.length; i++) {
      const c = line[i]!;
      if (c === '"' || c === '`') {
        const close = line.indexOf(c, i + 1);
        i = close < 0 ? line.length : close;
      } else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c) && --depth < 0) break;
      else if ((/\s/.test(c) || c === ',') && depth === 0) break;
    }
    const next = f(line.slice(start, i));
    if (next === undefined) continue;
    out += next === null ? line.slice(last, m.index) : `${line.slice(last, start)}${next}`;
    last = i;
  }
  return out + line.slice(last);
}

// Exact 3 lets no SVG element take a press, a hover or focus (a screen reader
// would not know it as a control), so a drawing's marks only show: every
// view that draws one also draws its parts, points or markers as buttons.
function svgHandlers(lines: string[]): string[] {
  const out: string[] = [];
  let svg = -1;
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    if (line.trim() !== '' && svg >= 0 && indent <= svg) svg = -1;
    if (svg < 0 && /^svg\b/.test(line.trimStart())) svg = indent;
    if (svg < 0) {
      out.push(line);
      continue;
    }
    const kept = outsideStrings(line, (c) => c.replace(/(^|\s)(press|hover|tabindex)=[^\s"`]+/g, ''));
    if (kept.trim() !== '' || line.trim() === '') out.push(kept);
  }
  return out;
}

// Exact 3 animates an element's transform through translate, scale and
// rotate only, so a transition drops its `transform` entry.
function transitions(line: string): string {
  return line.replace(/transition="([^"]*)"/g, (_, list: string) => {
    const kept = list
      .split(',')
      .map((s) => s.trim())
      .filter((s) => !s.startsWith('transform '));
    return `transition="${kept.join(', ')}"`;
  });
}

// `shape Name` and `enum Name` blocks in their Slate v1 forms.
function blocks(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const head = /^(shape|enum) (\w+)$/.exec(line);
    if (!head) {
      out.push(line);
      continue;
    }
    const body: string[] = [];
    while (i + 1 < lines.length && /^(  |$)/.test(lines[i + 1]!) && lines[i + 1] !== '') body.push(lines[++i]!);
    if (head[1] === 'enum') {
      out.push(`enum ${head[2]} =`);
      for (const member of body) out.push(member.trim().startsWith('//') ? member : `  | ${member.trim()}`);
    } else {
      out.push(`type ${head[2]} = {`);
      for (const field of body) {
        const f = /^  (\w+): (.+?)(\s*\/\/.*)?$/.exec(field);
        out.push(f ? `  ${f[1]}: ${bound(f[1]!, f[2]!)},${f[3] ?? ''}` : field);
      }
      out.push('}');
    }
  }
  return out;
}

function bound(name: string, type: string): string {
  const list = /^(\w+)\[\]$/.exec(type);
  if (!list) return type;
  const n = BOUNDS[name];
  return n ? `${list[1]}[${n}]` : type;
}

// Rewrites outside strings and comments: `fn f(…): T` to `-> T`, `option<T>`
// to `T?`, `and`/`or`/`not` to `&&`/`||`/`!`, a `match` expression's `else =>`
// to `case _ =>`.
function code(line: string): string {
  const fn = /^(fn \w+\()/.exec(line);
  let text = line;
  if (fn) {
    let depth = 0;
    for (let i = fn[1]!.length - 1; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')' && --depth === 0) {
        if (text.slice(i + 1, i + 3) === ': ') text = `${text.slice(0, i + 1)} -> ${text.slice(i + 3)}`;
        break;
      }
    }
  }
  return outsideStrings(text, (chunk) =>
    chunk
      .replace(/\boption<([\w[\]]+)>/g, '$1?')
      .replace(/\band\b/g, '&&')
      .replace(/\bor\b/g, '||')
      .replace(/\bnot\s+/g, '!')
      .replace(/^(\s*)else =>/, '$1case _ =>')
      .replace(/^(\s*)else if /, '$1elif '),
  );
}

// Applies `f` to the code of a line, never to its strings, its template text,
// or its comment.
function outsideStrings(line: string, f: (code: string) => string): string {
  let out = '';
  let start = 0;
  let i = 0;
  const flush = (end: number) => {
    out += f(line.slice(start, end));
  };
  while (i < line.length) {
    const c = line[i]!;
    if (c === '/' && line[i + 1] === '/') {
      flush(i);
      return out + line.slice(i);
    }
    if (c === '"') {
      flush(i);
      let j = i + 1;
      while (j < line.length && line[j] !== '"') j += line[j] === '\\' ? 2 : 1;
      out += line.slice(i, j + 1);
      i = start = j + 1;
      continue;
    }
    if (c === '`') {
      flush(i);
      // A template's text stays; its `${…}` parts are code.
      let j = i + 1;
      out += '`';
      let seg = j;
      while (j < line.length && line[j] !== '`') {
        if (line[j] === '$' && line[j + 1] === '{') {
          out += line.slice(seg, j + 2);
          let depth = 1;
          let k = j + 2;
          while (k < line.length && depth > 0) {
            if (line[k] === '{') depth++;
            else if (line[k] === '}') depth--;
            if (depth > 0) k++;
          }
          out += outsideStrings(line.slice(j + 2, k), f) + '}';
          j = seg = k + 1;
          continue;
        }
        j += line[j] === '\\' ? 2 : 1;
      }
      out += line.slice(seg, j + 1);
      i = start = j + 1;
      continue;
    }
    i++;
  }
  flush(line.length);
  return out;
}

// A view `match`'s `else` arm is `case _`: an `else` whose previous sibling,
// the last line before it at its indent, is a `case`.
function matchElse(lines: string[]): string[] {
  return lines.map((line, i) => {
    const m = /^(\s*)else(:?)\s*$/.exec(line);
    if (!m) return line;
    const indent = m[1]!.length;
    for (let j = i - 1; j >= 0; j--) {
      const prev = lines[j]!;
      if (prev.trim() === '' || prev.trim().startsWith('//')) continue;
      const at = prev.length - prev.trimStart().length;
      if (at < indent) return line;
      if (at === indent) return prev.trimStart().startsWith('case ') ? `${m[1]}case _${m[2]}` : line;
    }
    return line;
  });
}

if (import.meta.main) {
  const host = process.argv[2] ?? 'web';
  process.stdout.write(views(host));
}
