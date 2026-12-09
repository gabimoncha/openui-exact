// The static checks, each named with its result; exits 1 if any fails.
//
//   bun run check
//
// - pin: apps/demo/exact.mjs records the commit the root package.json pins
// - gen-library, gen-seam, gen-levels: every generated file matches its
//   generator (`bun run gen` rewrites them)
// - poly-lint, poly-fmt: polylint lints and checks the format of every file
//   but Contract and the vendored ones (poly.toml); `bun run fix` fixes both
// - contract-fmt: every .contract file of the package and the demo is as
//   `contract fmt` writes it
// - build: openui-exact's dist/ (JS and declarations)
// - telemetry: the web bundle imports no React, DOM or Node module, and
//   lang-core's runtime telemetry sends nothing (tools/check-telemetry.ts)
// - contract: the demo compiles (with the package's Contract) and Exact
//   type-checks app.ts against the built package; this writes app.contract.d.ts
// - contract-terminal: apps/terminal/terminal.contract compiles and the
//   terminal profile admits every view it reaches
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
// - links: every relative link and anchor in the docs resolves
//   (tools/check-links.ts)
// - pack: an app with openui-exact installed from `bun pm pack` compiles
import { Glob } from 'bun';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, relative, resolve } from 'node:path';
import { LibrarySpecSchema } from '../packages/openui-exact/src/wire/library-spec.ts';
import { parseRecording } from '../packages/openui-exact/src/wire/recording.ts';
import { DEMO, PACKAGE, PIN, ROOT, TERMINAL } from './exact.ts';
import { withLock } from './heavy-lock.ts';
import { lintFile, type Problem } from './oui-lint.ts';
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
type Step = [name: string, run: () => Result | Promise<Result>];

function spawn(cmd: string[], cwd = ROOT): Result {
  const proc = Bun.spawnSync(cmd, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: proc.exitCode === 0, out: (proc.stdout.toString() + proc.stderr.toString()).trim() };
}

/** `contract build --json --errors-only` prints `[]` when clean. It can build Exact's compiler on a cold checkout. */
function contractBuild(cwd: string): Promise<Result> {
  return withLock('contract build (check)', () => {
    const result = spawn(
      [bun, resolve(cwd, 'exact.mjs'), 'contract', 'build', 'app.contract', '--json', '--errors-only'],
      cwd,
    );
    return { ok: result.ok && result.out.endsWith('[]'), out: result.out };
  });
}

/**
 * The terminal entry compiles, and its terminal profile admits every view it
 * reaches: as a terminal surface, what the profile refuses is a `terminal-*`
 * warning, which the binary's build.rs refuses as an error.
 */
function terminalBuild(): Promise<Result> {
  return withLock('contract build terminal (check)', () => {
    const result = spawn(
      [bun, resolve(DEMO, 'exact.mjs'), 'contract', 'build', 'terminal.contract', '--surface', 'terminal', '--json'],
      TERMINAL,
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

/**
 * Budgets for the demo's web build, in bytes. Exact expands a component at
 * every use, so a leaf view is compiled once per level (12 times): its plan
 * bytes grow with the depth. Raise a budget only with the numbers in the commit.
 */
const BUDGET = { plan: 201_000, bundle: 613_000 };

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
  const all = [
    ...(await files('**/*.contract', PACKAGE)),
    ...(await files('**/*.contract', DEMO)),
    ...(await files('*.contract', TERMINAL)),
  ].filter((f) => !/\/(node_modules|dist|\.exact|target)\//.test(f));
  const bad = all.filter((f) => !spawn([bun, resolve(DEMO, 'exact.mjs'), 'contract', 'fmt', '--check', f], DEMO).ok);
  return {
    ok: bad.length === 0,
    out: bad.length
      ? `not as contract fmt writes them (run bun apps/demo/exact.mjs contract fmt <file>): ${bad.map((f) => relative(ROOT, f)).join(', ')}`
      : `${all.length} files`,
  };
}

async function ouiLint(): Promise<Result> {
  const problems: Problem[] = [];
  let count = 0;
  for (const file of await files('fixtures/streams/*.jsonl')) {
    count++;
    problems.push(...(await lintFile(file)));
  }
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

/** Installs the packed package into a copy of the demo, outside the workspace, and compiles it. */
async function pack(): Promise<Result> {
  const dir = mkdtempSync(resolve(tmpdir(), 'openui-exact-pack-'));
  try {
    const packed = spawn([bun, 'pm', 'pack', '--destination', dir, '--quiet'], PACKAGE);
    if (!packed.ok) return packed;
    const tarball = readdirSync(dir).find((f) => f.endsWith('.tgz'));
    if (!tarball) return { ok: false, out: 'bun pm pack wrote no tarball' };
    const app = resolve(dir, 'app');
    const modules = resolve(app, 'node_modules');
    mkdirSync(modules, { recursive: true });
    const untar = spawn(['tar', '-xzf', resolve(dir, tarball), '-C', dir]);
    if (!untar.ok) return untar;
    cpSync(resolve(dir, 'package'), resolve(modules, 'openui-exact'), { recursive: true });
    // The package's own dependencies, as an install would place them.
    for (const dep of ['@openuidev', 'zod']) symlinkSync(resolve(ROOT, 'node_modules', dep), resolve(modules, dep));
    for (const file of ['app.contract', 'app.ts', 'app.json', 'exact.mjs'])
      cpSync(resolve(DEMO, file), resolve(app, file));
    return await contractBuild(app);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const steps: Step[] = [
  ['gen-library', () => spawn([bun, 'tools/gen-library.ts', '--check'])],
  ['gen-seam', () => spawn([bun, 'tools/gen-seam.ts', '--check'])],
  ['gen-levels', () => spawn([bun, 'tools/gen-levels.ts', '--check'])],
  ['poly-lint', () => spawn([bin('poly'), 'lint', '--quiet', '.'])],
  ['poly-fmt', () => spawn([bin('poly'), 'fmt', '--quiet', '.'])],
  ['contract-fmt', contractFmt],
  ['build', () => spawn([bun, 'run', 'build'])],
  ['telemetry', () => spawn([bun, 'tools/check-telemetry.ts'])],
  ['contract', () => contractBuild(DEMO)],
  ['contract-terminal', terminalBuild],
  ['size', size],
  ['tsc', () => spawn([bin('tsc'), '-p', 'tsconfig.json'])],
  [
    'no-tells',
    () => spawn([bun, resolve(exact, 'scripts/no-tells.mjs'), PACKAGE, DEMO, resolve(TERMINAL, 'terminal.contract')]),
  ],
  ['oui-lint', ouiLint],
  ['wire', wire],
  ['links', () => spawn([bun, 'tools/check-links.ts'])],
  ['pack', pack],
];

const failed: string[] = [];
const demoLauncher = await Bun.file(resolve(DEMO, 'exact.mjs')).text();
if (!demoLauncher.includes(`const commit = "${PIN.commit}";`)) {
  console.error(
    `pin: apps/demo/exact.mjs records another Exact commit than ${PIN.commit}; run bun apps/demo/exact.mjs update`,
  );
  failed.push('pin');
} else console.log('pin: ok');

for (const [name, run] of steps) {
  const { ok, out } = await run();
  const summary = ok && out && !out.includes('\n') && out.length < 120 ? ` (${out})` : '';
  console.log(`${name}: ${ok ? 'ok' : 'FAILED'}${summary}`);
  if (!ok) {
    console.log(out.split('\n').slice(-40).join('\n'));
    failed.push(name);
  }
}
if (failed.length) {
  console.error(`\ncheck failed: ${failed.join(', ')}`);
  process.exit(1);
}
console.log('\ncheck passed');
