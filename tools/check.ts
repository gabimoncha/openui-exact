// The static checks, each named with its result; exits 1 if any fails.
//
//   bun run check
//
// - pin: apps/demo/exact.mjs records the commit the root package.json pins
// - gen-library, gen-seam, gen-levels: every generated file matches its
//   generator (`bun run gen` rewrites them)
// - shape-order: each shape of shapes.contract adds fields only at its end,
//   against the merge base with origin/main
// - poly-lint, poly-fmt: polylint lints and checks the format of every file
//   but Contract and the vendored ones (poly.toml); `bun run fix` fixes both
// - contract-fmt: every hand-written .contract file of the package, the demo
//   and the terminal entry is as `contract fmt` writes it
// - build: openui-exact's dist/ (JS and declarations)
// - telemetry: the web bundle imports no React, DOM or Node module, and
//   lang-core's runtime telemetry sends nothing (tools/check-telemetry.ts)
// - contract: the demo compiles (with the package's Contract) and Exact
//   type-checks app.ts against the built package; this writes app.contract.d.ts
// - contract-terminal: apps/terminal/terminal.contract compiles and the
//   terminal profile admits every view it reaches
// - cargo-terminal: Clippy finds no warning in apps/terminal's binary
// - size: the demo's web build stays within its byte budgets (`BUDGET`), and
//   the heaviest components are named
// - tsc: TypeScript 7 type-checks the repo's TypeScript, including
//   apps/demo/tools/seam-types.ts, which compares Exact's generated types
//   with the package's, both ways
// - no-tells: no literal colour, font size or weight in the Contract
// - oui-lint: the recorded streams and the spec's error-free programs parse
//   with no error; so do the Intelligent UI examples under fixtures/upstream,
//   when present, but for the ones that hold errors on purpose
// - wire: each LibrarySpec file and recording matches its zod schema
// - fallow: dead-code and unused-export check (.fallowrc.json)
// - spock: Spock specification models in specs/, including their negative controls
// - eval-prompt: offline prompt budgets, coverage and fence balance
// - links: every relative link and anchor in the docs resolves
//   (tools/check-links.ts)
// - pack: `bun pm pack` from no dist/ ships dist/index.js and its
//   declarations, none of the vendored ones; an app with the tarball
//   installed compiles on the web and as a terminal surface, and a strict
//   tsc consumer of `openui-exact` type-checks
import { Glob } from 'bun';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, relative, resolve } from 'node:path';
import { web as webPackage } from '../packages/openui-exact/exact.json';
import { LibrarySpecSchema } from '../packages/openui-exact/src/wire/library-spec.ts';
import { parseRecording } from '../packages/openui-exact/src/wire/recording.ts';
import { formatContracts } from './contract-fmt.ts';
import { DEMO, PACKAGE, PIN, ROOT, TERMINAL, contractSources, exactRustChannel, git, movieApp } from './exact.ts';
import { type ContractShape, parseContract } from './gen-seam.ts';
import { withLock } from './heavy-lock.ts';
import { lintFile, lintRecordings } from './oui-lint.ts';
import { ensureExact } from './pin-exact.ts';

const exact = ensureExact();
const bin = (name: string) => resolve(ROOT, 'node_modules/.bin', name);
const bun = process.execPath;
const env = { ...process.env, EXACT: exact, OPENUI_TELEMETRY_DISABLED: '1' };

/**
 * Intelligent UI examples the default library refuses: those with errors on
 * purpose (upstream ExamplesTests.swift), and those that use a cut component.
 */
const DELIBERATE_ERRORS = new Set([
  'Chart-8.oui',
  'Chart-9.oui',
  'Popover-1.oui',
  'Math-1.oui',
  'Flashcard-1.oui',
  'Flashcard-2.oui',
  'Celebration-1.oui',
]);

type Result = { ok: boolean; out: string };

async function spawnAsync(cmd: string[], cwd = ROOT, extra: Record<string, string | undefined> = {}): Promise<Result> {
  try {
    const proc = Bun.spawn(cmd, { cwd, env: { ...env, ...extra }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    return { ok: code === 0, out: (stdout + stderr).trim() };
  } catch (error) {
    return { ok: false, out: error instanceof Error ? error.message : String(error) };
  }
}

function spawn(cmd: string[], cwd = ROOT, extra: Record<string, string | undefined> = {}): Result {
  try {
    const proc = Bun.spawnSync(cmd, { cwd, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: proc.exitCode === 0, out: (proc.stdout.toString() + proc.stderr.toString()).trim() };
  } catch (error) {
    return { ok: false, out: error instanceof Error ? error.message : String(error) };
  }
}

type ContractDiag = { id: string; severity: string; message: string; file?: string; line?: number };

function parseContractDiags(out: string): ContractDiag[] | null {
  const at = out.lastIndexOf('\n[');
  const json = at >= 0 ? out.slice(at + 1) : out.trim();
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as ContractDiag[]) : null;
  } catch {
    return null;
  }
}

/**
 * Compiles `app.contract` and fails on any error or any non-zod warning.
 * It can build Exact's compiler on a cold checkout.
 */
function contractBuild(directory: string | (() => string)): Promise<Result> {
  return withLock('contract build (check)', () => {
    const cwd = typeof directory === 'string' ? directory : directory();
    const result = spawn([bun, resolve(cwd, 'exact.mjs'), 'contract', 'build', 'app.contract', '--json'], cwd);
    const diags = parseContractDiags(result.out);
    if (!diags) return { ok: false, out: result.out };
    const bad = diags.filter((d) => d.severity === 'error' || !String(d.file ?? '').startsWith('zod@'));
    return {
      ok: result.ok && bad.length === 0,
      out: bad.map((d) => `${d.file ?? ''}:${d.line ?? 0} [${d.id}] ${d.message}`).join('\n'),
    };
  });
}

/** Compiles every gallery frame in `apps/demo/frames/*.contract` and fails on any error or warning. */
async function contractFrames(): Promise<Result> {
  const framesDir = resolve(DEMO, 'frames');
  const frames = (await files('*.contract', framesDir)).sort();
  if (!frames.length) return { ok: true, out: 'no frames' };
  const compiler = resolve(exact, 'target/debug/contract');
  const cmdFor = (file: string) =>
    existsSync(compiler)
      ? [compiler, 'build', file, '--json']
      : [bun, resolve(DEMO, 'exact.mjs'), 'contract', 'build', file, '--json'];
  return withLock('contract frames (check)', async () => {
    const results = await Promise.all(
      frames.map(async (file) => ({ file, res: await spawnAsync(cmdFor(file), framesDir) })),
    );
    const problems: string[] = [];
    for (const { file, res } of results) {
      const diags = parseContractDiags(res.out);
      if (!diags) {
        problems.push(`${file}: ${res.out}`);
        continue;
      }
      const bad = diags.filter((d) => d.severity === 'error' || !String(d.file ?? '').startsWith('zod@'));
      for (const d of bad) problems.push(`${file}:${d.line ?? 0} [${d.id}] ${d.message}`);
      if (!res.ok && bad.length === 0) problems.push(`${file}: ${res.out}`);
    }
    return {
      ok: problems.length === 0,
      out: problems.length ? problems.join('\n') : `${frames.length} frames`,
    };
  });
}

/**
 * The terminal entry compiles, and its terminal profile admits every view it
 * reaches: as a terminal surface, what the profile refuses is a `terminal-*`
 * warning, which the binary's build.rs refuses as an error.
 */
function terminalBuild(cwd = TERMINAL, launcher = resolve(DEMO, 'exact.mjs')): Promise<Result> {
  return withLock('contract build terminal (check)', () => {
    const result = spawn(
      [bun, launcher, 'contract', 'build', 'terminal.contract', '--surface', 'terminal', '--json'],
      cwd,
    );
    const json = result.out.slice(result.out.lastIndexOf('\n[') + 1);
    let found: { id: string; severity: string; message: string; file?: string; line?: number }[];
    try {
      found = JSON.parse(json);
    } catch {
      return { ok: false, out: result.out };
    }
    const bad = found.filter((d) => d.severity === 'error' || d.id.startsWith('terminal-'));
    return {
      ok: result.ok && bad.length === 0,
      out: bad.map((d) => `${d.file ? relative(ROOT, d.file) : ''}:${d.line ?? ''} [${d.id}] ${d.message}`).join('\n'),
    };
  });
}

/** Clippy denies every warning in the terminal binary, on the Rust toolchain Exact pins. */
async function cargoTerminal(): Promise<Result> {
  const channel = exactRustChannel(exact);
  return withLock('cargo clippy (terminal, check)', () =>
    spawnAsync(
      ['cargo', 'clippy', '--locked', '--profile', 'host-dev', '--all-targets', '--', '-D', 'warnings'],
      TERMINAL,
      {
        RUSTUP_TOOLCHAIN: channel,
      },
    ),
  );
}

/**
 * Budgets for the demo's web build, in bytes. Exact expands a component at
 * every use, so a leaf view is compiled once per level (12 times): its plan
 * bytes grow with the depth. Raise a budget only with the numbers in the commit.
 */
const BUDGET = { plan: 222_000, bundle: 176_000 };

/** `web-build` prints the plan's bytes (`app.js N B`), the heaviest components and the bundle's bytes. */
function size(): Promise<Result> {
  return withLock('web-build (check)', () => {
    const result = spawn([bun, resolve(DEMO, 'exact.mjs'), 'web-build'], DEMO);
    const plan = Number(/app\.js (\d+) B/.exec(result.out)?.[1] ?? NaN);
    // Rolldown names the bundle `app-<hash>.js`; its base64 hash may hold `-` and `_`.
    const bundle = Number(/app-[\w-]+\.js (\d+) B/.exec(result.out)?.[1] ?? NaN);
    const heaviest = /own plan code by component[^\n]*/.exec(result.out)?.[0] ?? '';
    const ok = result.ok && plan <= BUDGET.plan && bundle <= BUDGET.bundle;
    const line = `plan ${plan} B of ${BUDGET.plan}, bundle ${bundle} B of ${BUDGET.bundle}`;
    return { ok, out: !result.ok ? result.out : ok ? line : `${line}\n${heaviest.trim()}` };
  });
}

async function files(pattern: string, cwd = ROOT): Promise<string[]> {
  const found: string[] = [];
  for await (const file of new Glob(pattern).scan({ cwd, onlyFiles: true })) found.push(resolve(cwd, file));
  return found.sort();
}

async function contractFmt(): Promise<Result> {
  const all = contractSources();
  const result = await formatContracts(all, true, exact);
  return {
    ok: result.ok,
    out: result.ok
      ? `${all.length} files`
      : [
          `not as contract fmt writes them (run \`bun run fix\`): ${result.bad.map((f) => relative(ROOT, f)).join(', ')}`,
          ...result.stderr,
        ].join('\n'),
  };
}

async function ouiLint(): Promise<Result> {
  const { count: recorded, problems } = await lintRecordings();
  let count = recorded;
  // The spec's programs whose expected result lists no error.
  for (const file of await files('fixtures/spec/1.0/*/*/input.oui')) {
    const expected = (await Bun.file(resolve(dirname(file), 'expected.json')).json()) as { errors?: unknown[] };
    if (expected.errors?.length) continue;
    count++;
    problems.push(...(await lintFile(file, 'fixtures')));
  }
  for (const file of await files('fixtures/upstream/**/Examples/*.oui')) {
    if (DELIBERATE_ERRORS.has(basename(file))) continue;
    count++;
    problems.push(...(await lintFile(file, 'default')));
  }
  const errors = problems.filter((p) => p.severity === 'error');
  return {
    ok: errors.length === 0,
    out: errors.length
      ? errors.map((p) => `${p.file}:${p.line}:${p.col} [${p.id}] ${p.message}`).join('\n')
      : `${count} programs`,
  };
}

async function wire(): Promise<Result> {
  const lines: string[] = [];
  const specs = [
    resolve(ROOT, 'fixtures/spec/1.0/library.json'),
    ...(await files('src/library/generated/*.spec.json', PACKAGE)),
  ];
  for (const file of specs) {
    const parsed = LibrarySpecSchema.safeParse(await Bun.file(file).json());
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        lines.push(`${relative(ROOT, file)}: ${issue.path.join('.')}: ${issue.message}`);
  }
  const recordings = await files('fixtures/streams/*.jsonl');
  for (const file of recordings) {
    const { issues } = parseRecording(await Bun.file(file).text(), basename(file, '.jsonl'));
    for (const issue of issues) lines.push(`${relative(ROOT, file)}:${issue.line}: ${issue.message}`);
  }
  return {
    ok: lines.length === 0,
    out: lines.length ? lines.join('\n') : `${specs.length} specs, ${recordings.length} recordings`,
  };
}

/**
 * Each shape of shapes.contract keeps the fields it had on the merge base with
 * origin/main, in their order, and adds new ones only at its end: Exact
 * matches a shape's fields by position.
 */
async function shapeOrder(): Promise<Result> {
  const source = 'packages/openui-exact/shapes.contract';
  const refs = [process.env.OPENUI_BASE_REF?.trim(), 'origin/main', 'main'].filter((r): r is string => Boolean(r));
  let base: { ok: boolean; out: string } = { ok: false, out: '' };
  for (const ref of refs) {
    base = git(ROOT, 'merge-base', 'HEAD', ref);
    if (base.ok) break;
  }
  if (!base.ok) return { ok: true, out: 'skipped (no base ref; fetch origin/main or set OPENUI_BASE_REF)' };
  const before = git(ROOT, 'show', `${base.out}:${source}`);
  if (!before.ok) return { ok: true, out: `no ${source} on ${base.out.slice(0, 8)}` };
  const parse = (text: string) => {
    const parsed = parseContract(text, source);
    const enums = new Set(parsed.decls.filter((d) => d.kind === 'enum').map((d) => d.name));
    const shapes = new Map(
      parsed.decls
        .filter((d): d is ContractShape => d.kind === 'shape')
        .map((s) => [s.name, s.fields.map((f) => ({ name: f.name, type: f.type }))]),
    );
    return { enums, shapes };
  };
  const prev = parse(before.out);
  const curr = parse(await Bun.file(resolve(ROOT, source)).text());
  const bad: string[] = [];
  let count = 0;
  for (const [name, old] of prev.shapes) {
    const fields = curr.shapes.get(name);
    if (!fields) {
      bad.push(`${name}: shape removed (was ${old.map((f) => `${f.name}: ${f.type}`).join(', ')})`);
      continue;
    }
    count++;
    const incompatible = old.some((field, i) => {
      const next = fields[i];
      if (!next || next.name !== field.name) return true;
      return next.type !== field.type && !(field.type === 'string' && curr.enums.has(next.type));
    });
    if (incompatible)
      bad.push(
        `${name}: fields were ${old.map((f) => `${f.name}: ${f.type}`).join(', ')}; now ${fields.map((f) => `${f.name}: ${f.type}`).join(', ')} (add a field only at the end)`,
      );
  }
  return { ok: bad.length === 0, out: bad.length ? bad.join('\n') : `${count} shapes against ${base.out.slice(0, 8)}` };
}

/**
 * Packs the package from no dist/ (its `prepack` builds one), checks the
 * tarball's files, installs it into a copy of the demo outside the workspace,
 * and compiles both entries: `openui-exact` and `openui-exact/terminal`. A
 * plain strict tsc consumer then checks that the shipped declarations resolve.
 */
async function pack(): Promise<Result> {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-exact-pack-'));
  try {
    const packed = await withLock('pack renderer', () => {
      rmSync(resolve(PACKAGE, 'dist'), { recursive: true, force: true });
      return spawn([bun, 'pm', 'pack', '--destination', dir, '--quiet'], PACKAGE);
    });
    if (!packed.ok) return packed;
    const tarball = readdirSync(dir).find((f) => f.endsWith('.tgz'));
    if (!tarball) return { ok: false, out: 'bun pm pack wrote no tarball' };
    const listed = spawn(['tar', '-tzf', resolve(dir, tarball)]);
    if (!listed.ok) return listed;
    const entries = new Set(listed.out.split('\n'));
    const missing = ['dist/index.js', 'dist/src/index.d.ts', ...webPackage.assets].filter(
      (f) => !entries.has(`package/${f}`),
    );
    const vendored = [...entries].filter((f) => f.startsWith('package/dist/vendor/'));
    if (missing.length || vendored.length)
      return {
        ok: false,
        out: [...missing.map((f) => `tarball lacks ${f}`), ...vendored.map((f) => `tarball ships ${f}`)].join('\n'),
      };
    const app = resolve(dir, 'app');
    const modules = resolve(app, 'node_modules');
    mkdirSync(modules, { recursive: true });
    const untar = spawn(['tar', '-xzf', resolve(dir, tarball), '-C', dir]);
    if (!untar.ok) return untar;
    cpSync(resolve(dir, 'package'), resolve(modules, 'openui-exact'), { recursive: true });
    // The package's own dependencies, as an install would place them.
    for (const dep of ['@openuidev', 'zod']) symlinkSync(resolve(ROOT, 'node_modules', dep), resolve(modules, dep));
    for (const file of ['app.contract', 'app.ts', 'app.json', 'exact.mjs', 'package.json'])
      cpSync(resolve(DEMO, file), resolve(app, file));
    cpSync(resolve(TERMINAL, 'terminal.contract'), resolve(app, 'terminal.contract'));
    // A build can succeed with a blank map if the package skips a target.
    const { appleImplementations } = await import(resolve(exact, 'js/bake/src/typescript.mjs'));
    for (const host of ['ios', 'macos', 'tvos']) {
      const implementations = appleImplementations(app, host, { 'openui-exact': 'openui-exact' });
      if (!implementations.some((mod: { views: string[] }) => mod.views.includes('openui-map')))
        return { ok: false, out: `no openui-map implementation for ${host} in the package` };
    }
    const web = await contractBuild(app);
    if (!web.ok) return web;
    const terminal = await terminalBuild(app, resolve(app, 'exact.mjs'));
    if (!terminal.ok) return terminal;
    const consumer = resolve(dir, 'consumer');
    mkdirSync(consumer);
    symlinkSync(modules, resolve(consumer, 'node_modules'));
    await Bun.write(
      resolve(consumer, 'consumer.ts'),
      `import { createOpenUIBridge, defaultLibrary } from 'openui-exact/renderer';
import type { OpenUIAck, OpenUIView } from 'openui-exact';
const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
const view: OpenUIView = bridge.view('trip', 'root = Col([])', true);
const ack: Promise<OpenUIAck> = bridge.act(view.message, 'stop', 'edit', 'Jamaica');
// @ts-expect-error: arbitrary strings must not cross the Contract action boundary.
bridge.act(view.message, 'stop', 'tap', '');
`,
    );
    await Bun.write(
      resolve(consumer, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          exactOptionalPropertyTypes: true,
          noEmit: true,
          module: 'preserve',
          moduleResolution: 'bundler',
          target: 'es2023',
          lib: ['es2023', 'dom'],
          types: [],
          skipLibCheck: false,
        },
        files: ['consumer.ts'],
      }),
    );
    const typed = spawn([bin('tsc'), '-p', 'tsconfig.json'], consumer);
    return typed.ok ? { ok: true, out: `${entries.size} files; web, terminal and tsc consumers compile` } : typed;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function resolveSpock(): string[] {
  const onPath = Bun.which('spock');
  if (onPath) return [onPath];
  for (const candidate of [
    resolve(homedir(), '.local/share/mise/installs/github-leostera-spock/latest/spock'),
    resolve(homedir(), '.local/share/mise/installs/github-leostera-spock/latest/bin/spock'),
  ]) {
    if (existsSync(candidate)) return [candidate];
  }
  return ['mise', 'exec', 'github:leostera/spock@latest', '--', 'spock'];
}

/** Detects TS import cycles and layer-boundary violations in `packages/openui-exact/src/`. */
async function cyclesCheck(): Promise<Result> {
  const srcRoot = resolve(PACKAGE, 'src');
  const all = (await files('**/*.ts', srcRoot)).map((f) => resolve(srcRoot, f)).sort();
  const transpiler = new Bun.Transpiler({ loader: 'ts' });
  const graph = new Map<string, string[]>();
  const problems: string[] = [];

  for (const file of all) {
    const source = await Bun.file(file).text();
    const rel = relative(srcRoot, file);
    const layer = rel.split('/')[0] ?? '';
    const deps: string[] = [];
    for (const imp of transpiler.scanImports(source)) {
      if (!imp.path.startsWith('.')) continue;
      const target = resolve(dirname(file), imp.path);
      const resolved = existsSync(target) ? target : existsSync(`${target}.ts`) ? `${target}.ts` : null;
      if (!resolved || !resolved.endsWith('.ts')) continue;
      deps.push(resolved);
      const targetLayer = relative(srcRoot, resolved).split('/')[0] ?? '';
      if ((layer === 'wire' || layer === 'runtime') && (targetLayer === 'bridge' || targetLayer === 'library')) {
        problems.push(`${rel} imports forbidden layer ${relative(srcRoot, resolved)}`);
      }
    }
    graph.set(file, deps);
  }

  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (node: string) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const s = state.get(next);
      if (s === 1) {
        const at = stack.indexOf(next);
        const cycle = [...stack.slice(at), next].map((p) => relative(srcRoot, p)).join(' -> ');
        problems.push(`import cycle: ${cycle}`);
      } else if (!s) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const file of all) if (!state.has(file)) visit(file);

  return {
    ok: problems.length === 0,
    out: problems.length ? problems.join('\n') : `${all.length} files, 0 cycles`,
  };
}

/** Contract tests drive with `clock`, never `sleep()`. */
async function noSleepCheck(): Promise<Result> {
  const testFiles = contractSources().filter((file) => file.endsWith('.test.contract'));
  const hits: string[] = [];
  for (const file of testFiles) {
    const lines = (await Bun.file(file).text()).split('\n');
    lines.forEach((line, idx) => {
      if (/^\s*\/\//.test(line)) return;
      if (/\bsleep\s*\(/.test(line)) hits.push(`${relative(ROOT, file)}:${idx + 1}: ${line.trim()}`);
    });
  }
  return { ok: hits.length === 0, out: hits.length ? hits.join('\n') : `${testFiles.length} test files` };
}

/** Every `[tasks.<name>]` in `mise.toml` must have a matching `package.json` script. */
async function taskParityCheck(): Promise<Result> {
  const mise = await Bun.file(resolve(ROOT, 'mise.toml')).text();
  const pkg = (await Bun.file(resolve(ROOT, 'package.json')).json()) as { scripts?: Record<string, string> };
  const scripts = new Set(Object.keys(pkg.scripts ?? {}));
  const tasks = [...mise.matchAll(/^\[tasks\.(?:"([^"]+)"|([A-Za-z0-9:_-]+))\]/gm)].map((m) => m[1] ?? m[2]!);
  const missing = tasks.filter((t) => !scripts.has(t));
  return {
    ok: missing.length === 0,
    out: missing.length ? `mise tasks missing in package.json: ${missing.join(', ')}` : `${tasks.length} tasks synced`,
  };
}

const args = process.argv.slice(2);
const fast = args.includes('--fast');
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? new Set((args[onlyAt + 1] ?? '').split(',').filter(Boolean)) : null;

const stepMap = new Map<string, () => Result | Promise<Result>>([
  ['gen-library', () => spawnAsync([bun, 'tools/gen-library.ts', '--check'])],
  ['gen-seam', () => spawnAsync([bun, 'tools/gen-seam.ts', '--check'])],
  ['gen-levels', () => spawnAsync([bun, 'tools/gen-levels.ts', '--check'])],
  ['shape-order', shapeOrder],
  ['poly-lint', () => spawnAsync([bin('poly'), 'lint', '--quiet', '.'])],
  ['poly-fmt', () => spawnAsync([bin('poly'), 'fmt', '--quiet', '.'])],
  ['contract-fmt', contractFmt],
  ['build', () => withLock('build renderer', () => spawn([bun, 'run', 'build']))],
  ['telemetry', () => spawnAsync([bun, 'tools/check-telemetry.ts'])],
  ['contract', () => contractBuild(DEMO)],
  ['movie-screen', () => contractBuild(() => movieApp('screen'))],
  ['movie-phone', () => contractBuild(() => movieApp('phone'))],
  ['contract-frames', contractFrames],
  ['contract-terminal', () => terminalBuild()],
  ['cargo-terminal', cargoTerminal],
  ['size', size],
  ['tsc', () => spawnAsync([bin('tsc'), '-p', 'tsconfig.json'])],
  [
    'no-tells',
    () =>
      spawnAsync([
        bun,
        resolve(exact, 'scripts/no-tells.mjs'),
        PACKAGE,
        DEMO,
        resolve(ROOT, 'apps/movie-night'),
        resolve(TERMINAL, 'terminal.contract'),
      ]),
  ],
  ['oui-lint', ouiLint],
  ['wire', wire],
  ['fallow', () => spawnAsync([bun, bin('fallow'), 'dead-code', '--no-cache', '--quiet', '--fail-on-issues'])],
  ['spock', () => spawnAsync([...resolveSpock(), 'check', 'specs', '--workers', '2'])],
  ['eval-prompt', () => spawnAsync([bun, 'tools/eval-prompt.ts', ...(want('oui-lint') ? ['--prompts-only'] : [])])],
  ['cycles', cyclesCheck],
  ['no-sleep', noSleepCheck],
  ['task-parity', taskParityCheck],
  ['links', () => spawnAsync([bun, 'tools/check-links.ts'])],
  ['pack', pack],
]);

if (only) {
  if (!only.size) {
    console.error('--only needs one or more comma-separated check names');
    process.exit(2);
  }
  const unknown = [...only].filter((name) => !stepMap.has(name));
  if (unknown.length) {
    console.error(`unknown check step(s): ${unknown.join(', ')} (valid: ${[...stepMap.keys()].join(', ')})`);
    process.exit(2);
  }
}

const want = (name: string) => (only ? only.has(name) : true);
const failed: string[] = [];

if (!only) {
  const demoLauncher = await Bun.file(resolve(DEMO, 'exact.mjs')).text();
  if (!demoLauncher.includes(`const commit = "${PIN.commit}";`)) {
    console.error(
      `pin: apps/demo/exact.mjs records another Exact commit than ${PIN.commit}; run bun apps/demo/exact.mjs update`,
    );
    failed.push('pin');
  } else console.log('pin: ok');
}

const report = (name: string, { ok, out }: Result) => {
  const summary = ok && out && !out.includes('\n') && out.length < 120 ? ` (${out})` : '';
  console.log(`${name}: ${ok ? 'ok' : 'FAILED'}${summary}`);
  if (!ok) {
    console.log(out.split('\n').slice(-40).join('\n'));
    failed.push(name);
  }
};

const runStep = async (name: string) => {
  const fn = stepMap.get(name)!;
  return [name, await fn()] as const;
};

// Independent read-only checks run in parallel; Exact/Cargo steps serialize
// through heavy-lock while overlapping with the read-only wave.
const readOnly = [
  'gen-library',
  'gen-seam',
  'gen-levels',
  'shape-order',
  'poly-lint',
  'poly-fmt',
  'contract-fmt',
  'no-tells',
  'oui-lint',
  'wire',
  'fallow',
  'spock',
  'eval-prompt',
  'cycles',
  'no-sleep',
  'task-parity',
  'links',
  ...(fast ? [] : ['telemetry']),
].filter(want);

// `pack` builds `dist/` from clean sources via `prepack`, so when `pack` runs
// it replaces `build` and runs BEFORE `size` and `tsc` so `size`'s web-build
// cache keeps `dist/`'s exact mtime across consecutive `check` runs.
// `contract` checks `app.contract` warnings (not just errors) and `contract-frames`
// compiles every gallery frame in `apps/demo/frames/*.contract`.
const runPack = !fast && want('pack');
const heavy = fast
  ? ['build'].filter(want)
  : [
      ...(runPack ? ['pack'] : ['build']),
      'contract',
      'movie-screen',
      'movie-phone',
      'contract-frames',
      'size',
      'contract-terminal',
      'cargo-terminal',
    ].filter(want);

if (only && fast) {
  const skipped = [...only].filter((name) => name !== 'tsc' && !readOnly.includes(name) && !heavy.includes(name));
  if (skipped.length) {
    console.error(`remove --fast to run: ${skipped.join(', ')}`);
    process.exit(2);
  }
}

const readOnlyPromise = Promise.all(readOnly.map(runStep));

const heavyResults: (readonly [string, Result])[] = [];
for (const name of heavy) heavyResults.push(await runStep(name));

for (const [name, res] of await readOnlyPromise) report(name, res);
for (const [name, res] of heavyResults) report(name, res);

// `tsc` reads `dist/` and `app.contract.d.ts`, so it runs after `build`/`pack` and `size`.
if (want('tsc')) {
  const [name, res] = await runStep('tsc');
  report(name, res);
}

if (failed.length) {
  console.error(`\ncheck failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`\ncheck${fast ? ' (fast)' : ''} passed`);
