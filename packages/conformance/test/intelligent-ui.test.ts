// Catches, for openui-exact's default library (Intelligent UI minus the
// outliers, plus Tabs and Accordion):
// - spec parity: a component, prop, signature or function that drifted from
//   upstream's Intelligent UI spec outside the allow-list;
// - function replay: a vendored function computing another value or error
//   than upstream's in any of four time zones, with the clock and random fixed;
// - examples: a real program for the library streaming to another result than
//   its batch parse, or reporting errors outside the allow-list.
//
// Data from thesysdev/openui packages/libraries/intelligent-ui-swift/Tests/
// OpenUIIntelligentUITests/Fixtures (MIT, 3fc8310a), vendored in
// fixtures/upstream/openui/intelligent-ui/. The pattern follows Swift's
// SpecParityTests, FunctionReplayTests and ExamplesTests.
//
// Without the default library (DEFAULT_LIBRARY below), every case here is
// skipped by that one check and counted as skipped in the table.
// - default prompt: a byte differing from lang-core's generateSystemPrompt over
//   the library lang-core builds from the zod schemas, through the library or
//   through `bun run prompt default`.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { generateSystemPrompt, type SystemPromptOptions } from '@openuidev/lang-core';
import { extendLibrary, generatePrompt } from '../../openui-exact/src/library/library.ts';
import type { OpenUILibrary } from '../../openui-exact/src/library/types.ts';
import {
  inspectedBridge,
  readJson,
  readText,
  ROOT,
  same,
  str,
  UPSTREAM,
  whereDiffers,
  type Dict,
} from '../src/drive.ts';
import { characters, oracle } from '../src/oracle.ts';
import { ratchetCase, skippedCase } from '../src/ratchet.ts';

const IUI = join(UPSTREAM, 'openui/intelligent-ui');

/** W0a's default library module; it exports `defaultLibrary`. */
const DEFAULT_LIBRARY = resolve(import.meta.dir, '../../openui-exact/src/library/default.ts');
const library: OpenUILibrary | null = existsSync(DEFAULT_LIBRARY)
  ? ((await import(DEFAULT_LIBRARY)) as { defaultLibrary: OpenUILibrary }).defaultLibrary
  : null;
const WAITING = 'the default library (W0a, src/library/default.ts) does not exist yet';

// ─── Allow-lists ───

/** Upstream components the default library leaves out (they fall back through `unknown-component`). */
const CUT = ['Math', 'Flashcard', 'Celebration'];
/** Components the default library adds on Exact's native tags. */
const ADDED = ['Tabs', 'TabItem', 'Accordion', 'AccordionItem', 'Map', 'InteractiveSvg', 'Motion'];
/**
 * The error codes each finished example reports, exactly; unlisted examples
 * report none. Upstream's deliberate ones (Swift ExamplesTests `beyondUpstream`)
 * and the cut components.
 */
const EXAMPLE_ERRORS: Record<string, string[]> = {
  'Chart-8': ['type-mismatch'],
  'Chart-9': ['type-mismatch'],
  // Swift and Kotlin refuse its lone-component trigger (`refusedByTheRuntime`); lang-core 1.2.1 accepts it.
  'Popover-1': [],
  'Math-1': ['unknown-component'],
  'Flashcard-1': ['unknown-component'],
  'Flashcard-2': ['unknown-component'],
  'Celebration-1': ['unknown-component'],
};

// ─── Spec parity ───

type Spec = {
  components: Record<string, unknown>;
  componentGroups?: { name: string; components: string[] }[];
  functions?: Record<string, unknown>;
  schema: { properties: Dict; $defs: Dict; required?: string[]; functions?: Dict };
};

/**
 * A JSON Schema with each `anyOf` of bare types written as one `type` list,
 * the form newer zod emits (`{type: ["string", "number"]}`) for what the
 * upstream spec's zod wrote as `{anyOf: [{type: "string"}, {type: "number"}]}`.
 */
function typeLists(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(typeLists);
  if (!v || typeof v !== 'object') return v;
  const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeLists(x)])) as Dict;
  const options = o.anyOf as Dict[] | undefined;
  if (
    Array.isArray(options) &&
    Object.keys(o).length === 1 &&
    options.every((x) => Object.keys(x).length === 1 && typeof x.type === 'string')
  )
    return { type: options.map((x) => x.type) };
  return o;
}

function specParity(ours: Spec): string[] {
  const upstream = typeLists(readJson<Spec>(IUI, 'expected-spec.json')) as Spec;
  ours = typeLists(ours) as Spec;
  const diffs: string[] = [];
  const kept = Object.keys(upstream.components).filter((n) => !CUT.includes(n));
  const want = new Set([...kept, ...ADDED]);
  const have = new Set(Object.keys(ours.components));
  for (const n of want) if (!have.has(n)) diffs.push(`missing component ${n}`);
  for (const n of have) if (!want.has(n)) diffs.push(`component ${n} is neither upstream's nor in ADDED`);
  for (const n of kept) {
    if (!have.has(n)) continue;
    if (!same(ours.components[n], upstream.components[n]))
      diffs.push(`components.${n}: ${whereDiffers(ours.components[n], upstream.components[n])}`);
    if (!same(ours.schema.$defs[n], upstream.schema.$defs[n]))
      diffs.push(`schema.$defs.${n}: ${whereDiffers(ours.schema.$defs[n], upstream.schema.$defs[n])}`);
  }
  if (!same(ours.functions, upstream.functions))
    diffs.push(`functions: ${whereDiffers(ours.functions, upstream.functions)}`);
  if (!same(ours.schema.functions, upstream.schema.functions))
    diffs.push(`schema.functions: ${whereDiffers(ours.schema.functions, upstream.schema.functions)}`);
  return diffs;
}

// ─── Function replay ───

type ReplayCase = {
  function: string;
  source: string;
  value: unknown;
  errors: Dict[];
  parseErrors?: Dict[];
  zone?: string;
  draws?: number[];
};
type Replay = { header: { zones: string[]; clock: number; seed: number }; cases: ReplayCase[] };

/** The recording's form of a value: tags for what JSON cannot carry (FunctionReplayTests.swift). */
function tagged(v: unknown): unknown {
  if (v === undefined) return { $undefined: true };
  if (typeof v === 'number') {
    if (Object.is(v, -0)) return { $num: '-0' };
    if (!Number.isFinite(v)) return { $num: Number.isNaN(v) ? 'NaN' : v < 0 ? '-Infinity' : 'Infinity' };
    return v;
  }
  if (typeof v === 'string') {
    // A built-in function's source text depends on the engine (one line or three), and the
    // recording holds both forms; a value like @Join over a row's `constructor` holds one.
    const native = /^function (\w*)\(\) \{\s*\[native code\]\s*\}$/.exec(v);
    if (native) return `function ${native[1]}() { [native code] }`;
    const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    return loneSurrogate.test(v) ? { $utf16: Array.from({ length: v.length }, (_, i) => v.charCodeAt(i)) } : v;
  }
  if (Array.isArray(v)) return v.map(tagged);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tagged(x)]));
  return v;
}

/** Runs `fn` with Date and Math.random fixed and TZ set, then restores them. */
function withEnvironment<T>(
  zone: string,
  clock: number,
  draws: number[],
  fn: () => T,
): { result: T; drawsLeft: number; extra: boolean } {
  const RealDate = Date;
  const realRandom = Math.random;
  const realTz = process.env.TZ;
  const queue = [...draws];
  let extra = false;
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static override now() {
      return clock;
    }
  }
  globalThis.Date = FixedDate as DateConstructor;
  Math.random = () => {
    const next = queue.shift();
    if (next === undefined) extra = true;
    return next ?? Number.NaN;
  };
  process.env.TZ = zone;
  try {
    return { result: fn(), drawsLeft: queue.length, extra };
  } finally {
    globalThis.Date = RealDate;
    Math.random = realRandom;
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  }
}

function replayFunction(lib: OpenUILibrary, replay: Replay, cases: ReplayCase[]): string[] {
  const probe = extendLibrary(lib, {
    id: 'replay',
    components: {
      add: [
        {
          name: 'Probe',
          signature: 'Probe(value?: any)',
          description: 'Holds one value for the replay.',
          schema: { type: 'object', properties: { value: {} } },
          adapter: { adapt: () => ({}) },
        },
      ],
    },
  });
  const { bridge, last } = inspectedBridge(probe);
  const diffs: string[] = [];
  for (const c of cases) {
    for (const zone of c.zone ? [c.zone] : replay.header.zones) {
      const { result, drawsLeft, extra } = withEnvironment(zone, replay.header.clock, c.draws ?? [], () => {
        bridge.forget('m');
        const view = bridge.view('m', c.source, true);
        const render = last('m');
        return {
          value: (render?.root?.props as Dict | undefined)?.value,
          errors: view.errors
            .filter((e) => e.source !== 'parser')
            .map((e) => ({ code: e.code, statementId: e.statementId })),
          parseErrors: (render?.result.meta.errors ?? []).map((e) => e.code),
        };
      });
      const where = `${str(c.source)} in ${zone}`;
      if (!same(tagged(result.value), tagged(c.value)))
        diffs.push(`${where}: value ${whereDiffers(tagged(result.value), tagged(c.value))}`);
      const wantErrors = c.errors.map((e) => ({ code: e.code, statementId: e.statementId }));
      if (!same(result.errors, wantErrors)) diffs.push(`${where}: errors ${str(result.errors)} ≠ ${str(wantErrors)}`);
      const wantParse = (c.parseErrors ?? []).map((e) => e.code);
      if (!same(result.parseErrors, wantParse))
        diffs.push(`${where}: parse errors ${str(result.parseErrors)} ≠ ${str(wantParse)}`);
      if (drawsLeft || extra) diffs.push(`${where}: wrong number of Math.random draws`);
      if (diffs.length >= 5) return diffs;
    }
  }
  return diffs;
}

// ─── Registration ───

const examples = readdirSync(join(IUI, 'Examples'))
  .filter((f) => f.endsWith('.oui'))
  .sort();
const replay = readJson<Replay>(IUI, 'intelligent-ui-functions.json');
const byFunction = new Map<string, ReplayCase[]>();
for (const c of replay.cases) byFunction.set(c.function, [...(byFunction.get(c.function) ?? []), c]);

describe('Intelligent UI: vendored data', () => {
  test('66 examples, 3125 replay cases, the replay header', () => {
    expect(examples.length).toBe(66);
    expect(replay.cases.length).toBe(3125);
    expect(replay.header.clock).toBe(1791581400000);
    expect(replay.header.seed).toBe(24301);
    expect(replay.header.zones).toEqual(['UTC', 'America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe']);
  });
});

describe('Intelligent UI: spec parity', () => {
  if (!library) skippedCase('iui-spec', 'expected-spec.json', WAITING);
  else ratchetCase('iui-spec', 'expected-spec.json', () => specParity(library.spec as unknown as Spec));
});

describe('Intelligent UI: function replay', () => {
  for (const [fn, cases] of [...byFunction].sort(([a], [b]) => a.localeCompare(b))) {
    const id = `@${fn} (${cases.length} cases)`;
    if (!library) skippedCase('iui-replay', id, WAITING);
    else if (!library.functions[fn]) skippedCase('iui-replay', id, `the default library has no @${fn}`);
    else ratchetCase('iui-replay', id, () => replayFunction(library, replay, cases), { timeout: 60_000 });
  }
});

describe('Intelligent UI: examples', () => {
  const ids = examples.map((f) => basename(f, '.oui'));
  for (const id of ids) {
    if (!library) {
      skippedCase('iui-examples', id, WAITING);
      continue;
    }
    ratchetCase('iui-examples', id, () => {
      const source = readText(IUI, 'Examples', `${id}.oui`);
      const { diffs } = oracle(library, characters(source));
      // The finished program, checked on its own: a root draws and the error codes are exactly the expected ones.
      const final = inspectedBridge(library).bridge.view('m', source, true);
      if (final.nodes.length === 0) diffs.push('final: nothing drawn');
      const codes = [...new Set(final.errors.map((e) => e.code))].sort();
      const want = EXAMPLE_ERRORS[id] ?? [];
      if (!same(codes, want)) diffs.push(`final: error codes ${str(codes)}, expected exactly ${str(want)}`);
      return diffs;
    });
  }
});

/**
 * Default prompt byte parity. fixtures/prompts/default*.prompt.txt were written
 * once by lang-core 1.2.1's generateSystemPrompt over the spec lang-core builds
 * from the zod schemas (buildDefaultLibrary), not from the generated spec
 * file. Upstream's expected-prompt.txt cannot be the reference: it is written
 * with Intelligent UI's prompt options and lists the cut components.
 */
const PROMPTS = resolve(import.meta.dir, '../fixtures/prompts');
const promptVariants: [string, string[], SystemPromptOptions][] = [
  ['default', [], {}],
  ['default.edit', ['--edit'], { editMode: true }],
  ['default.inline', ['--inline'], { inlineMode: true }],
];
const firstDiff = (want: string, got: string) => {
  let i = 0;
  while (i < want.length && want[i] === got[i]) i++;
  return want === got
    ? []
    : [`first difference at byte ${i}: expected ${str(want.slice(i, i + 40))}, got ${str(got.slice(i, i + 40))}`];
};
describe('Intelligent UI: default prompt', () => {
  for (const [name, flags, options] of promptVariants) {
    if (!library) {
      for (const how of ['lang-core', 'library', 'cli']) skippedCase('iui-prompt', `${name}/${how}`, WAITING);
      continue;
    }
    const want = readText(join(PROMPTS, `${name}.prompt.txt`));
    ratchetCase('iui-prompt', `${name}/lang-core`, async () => {
      const { buildDefaultLibrary } = (await import('../../openui-exact/src/library/default-source.ts')) as {
        buildDefaultLibrary: () => OpenUILibrary;
      };
      return firstDiff(want, generateSystemPrompt({ library: buildDefaultLibrary().spec, promptOptions: options }));
    });
    ratchetCase('iui-prompt', `${name}/library`, () => firstDiff(want, generatePrompt(library, options)));
    ratchetCase('iui-prompt', `${name}/cli`, () => {
      const proc = Bun.spawnSync([process.execPath, 'run', 'prompt', 'default', ...flags], {
        cwd: ROOT,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      if (proc.exitCode !== 0) return [`bun run prompt exited ${proc.exitCode}: ${proc.stderr.toString()}`];
      return firstDiff(want, proc.stdout.toString()).map((d) => `bun run prompt default ${flags.join(' ')}: ${d}`);
    });
  }
  test('the upstream prompt is vendored', () => expect(readText(IUI, 'expected-prompt.txt').length).toBeGreaterThan(0));
});
