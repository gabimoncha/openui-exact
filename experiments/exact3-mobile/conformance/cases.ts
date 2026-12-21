// Builds the conformance cases and their expected results from a reference
// lang-core: every program in fixtures/spec/1.0, every recording's chunks,
// and duplicate-id and partial-statement regressions. Each case is one Ibex
// call. A case replays a window of chunks after `set` of the prefix, so a call
// stays small, and parses with the same `run` that app.ts runs.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type * as LangCore from '@openuidev/lang-core';
import { findLibrary } from '../../../packages/openui-exact/src/library/libraries.ts';
import { parseRecording } from '../../../packages/openui-exact/src/wire/recording.ts';
import { run, type Parsers, type Step } from './run.ts';

type Reference = Parsers<LangCore.LibraryJSONSchema> & Pick<typeof LangCore, 'mergeStatements' | 'parseMessage'>;
type Case = { name: string; library: string; steps: Step[]; expected: unknown[] };
type Cases = {
  libraries: Record<string, { schema: string; root: string }>;
  fixtures: { total: number; parsed: number; skipped: { name: string; reason: string }[] };
  cases: Case[];
};

const ROOT = resolve(import.meta.dir, '../../..');
const SPEC = join(ROOT, 'fixtures/spec/1.0');
const STREAMS = join(ROOT, 'fixtures/streams');
/** Chunks per call. Every call gets a fresh realm and the engine's runaway budget. */
const WINDOW = 8;

const read = (...path: string[]) => readFileSync(join(...path), 'utf8');
const folders = (path: string) =>
  readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/**
 * A whole parse, then windows of the chunks: `push` each chunk after `set` of
 * the prefix, and `set` each longer prefix. The last window ends the stream.
 */
function streamed(name: string, chunks: string[]): { name: string; steps: Step[] }[] {
  const text = chunks.join('');
  const whole: Step[] = [
    { op: 'parse', text },
    { op: 'set', text },
    { op: 'set', text, complete: true },
    { op: 'result' },
  ];
  const out = [{ name: `${name} whole`, steps: whole }];
  for (let start = 0; start < chunks.length; start += WINDOW) {
    const end = Math.min(start + WINDOW, chunks.length);
    const window = chunks.slice(start, end);
    const pushed: Step[] = start ? [{ op: 'set', text: chunks.slice(0, start).join('') }] : [];
    pushed.push(...window.map((chunk): Step => ({ op: 'push', text: chunk })));
    const grown = window.map((_, i): Step => ({ op: 'set', text: chunks.slice(0, start + i + 1).join('') }));
    if (end === chunks.length) {
      pushed.push({ op: 'push', text: '', complete: true }, { op: 'result' });
      grown.push({ op: 'set', text, complete: true });
    }
    out.push({ name: `${name} push ${start}-${end}`, steps: pushed });
    out.push({ name: `${name} set ${start}-${end}`, steps: grown });
  }
  return out;
}

/** A program in lines, then in code points. */
const program = (name: string, text: string) => [
  ...streamed(`${name} lines`, lines(text)),
  ...streamed(`${name} chars`, [...text]),
];

// Redefinitions, with and without a statement still open at the end.
const REGRESSIONS: Record<string, string> = {
  'redefined child': 'root = Stack([a])\na = Text("A")\na = Text("A2")\n',
  'redefined while open': 'root = Stack([a, b])\na = Text("A")\nb = Text("B")\na = Text("A2")\nb = Text("B2',
  'redefined root and state':
    '$n = 1\nroot = Stack([Text(s)])\ns = $n > 0 ? "yes" : "no"\n$n = 2\nroot = Stack([Text(s), t])\nt = Text("T")\n',
  'repeated reference': 'root = Stack([a, a, missing])\na = Card("x", [Text("in")])\n',
  'redefined query while open':
    'root = Stack([Text(x.rows)])\nq = Query("listTickets", {}, { rows: [] })\nx = q\nq = Query("listTickets", { page: 2 }, { rows: [',
};

/** `set` that goes back, forks, and moves on with `push`. */
function rewinds(text: string): Step[] {
  const half = text.slice(0, Math.floor(text.length / 2));
  return [
    { op: 'set', text },
    { op: 'set', text: half },
    { op: 'set', text },
    { op: 'push', text: '\nc = Text("C")\n' },
    { op: 'set', text: 'root = Stack([z])\n' },
    { op: 'set', text: half + '\n' },
    { op: 'result', complete: true },
  ];
}

export function generate(reference: Reference): Cases {
  const libraries: Cases['libraries'] = {};
  const cases: Case[] = [];
  const add = (library: string, list: { name: string; steps: Step[] }[]) => {
    const schema = JSON.parse(libraries[library]!.schema) as LangCore.LibraryJSONSchema;
    for (const { name, steps } of list) {
      // Both sides read the schema from the same JSON text and serialize with JSON.stringify.
      const expected = JSON.parse(JSON.stringify(run(reference, schema, libraries[library]!.root, steps))) as unknown[];
      cases.push({ name, library, steps, expected });
    }
  };
  const merged = (base: string, patch: string) =>
    reference.mergeStatements(reference.parseMessage(base).content, reference.parseMessage(patch).content, 'root');

  const spec = JSON.parse(read(SPEC, 'library.json')) as { root: string; schema: unknown };
  libraries.spec = { schema: JSON.stringify(spec.schema), root: spec.root };
  const fixtures: Cases['fixtures'] = { total: 0, parsed: 0, skipped: [] };
  for (const area of folders(SPEC)) {
    for (const folder of folders(join(SPEC, area))) {
      const name = `spec/${area}/${folder}`;
      const has = (file: string) => existsSync(join(SPEC, area, folder, file));
      fixtures.total++;
      const list = [];
      if (has('chunks.json')) {
        const chunks = JSON.parse(read(SPEC, area, folder, 'chunks.json')) as string[];
        list.push(...streamed(`${name} chunks`, chunks), ...program(name, chunks.join('')));
      } else if (has('input.oui')) {
        const input = read(SPEC, area, folder, 'input.oui');
        list.push(...program(name, input));
        if (has('patch.oui')) {
          const patch = read(SPEC, area, folder, 'patch.oui');
          list.push(...program(`${name} patch`, patch), ...streamed(`${name} merged`, lines(merged(input, patch))));
        }
      }
      if (list.length) fixtures.parsed++;
      else fixtures.skipped.push({ name, reason: 'no program: only validation.json' });
      add('spec', list);
    }
  }

  const recordings = new Map(
    readdirSync(STREAMS)
      .filter((file) => file.endsWith('.jsonl'))
      .sort()
      .map((file) => {
        const id = file.slice(0, -'.jsonl'.length);
        const { recording, issues } = parseRecording(read(STREAMS, file), id);
        if (!recording) throw new Error(`${file}: ${JSON.stringify(issues)}`);
        return [id, recording] as const;
      }),
  );
  const textOf = (id: string) => recordings.get(id)?.chunks.map((chunk) => chunk.text) ?? [];
  for (const [id, { header }] of recordings) {
    const library = findLibrary(header.library);
    if (!library) throw new Error(`${id}: no library ${header.library}`);
    libraries[header.library] ??= { schema: JSON.stringify(library.spec.schema), root: library.spec.root };
    add(header.library, streamed(`stream/${id}`, textOf(id)));
    // An edit's recording is a patch: also parse it merged into its base.
    if (typeof header.base === 'string') {
      if (!recordings.has(header.base)) throw new Error(`${id}: no base recording ${header.base}`);
      const patched = merged(textOf(header.base).join(''), textOf(id).join(''));
      add(header.library, streamed(`stream/${id} merged`, lines(patched)));
    }
  }

  for (const [name, text] of Object.entries(REGRESSIONS)) {
    add('spec', [...program(`regression/${name}`, text), { name: `regression/${name} rewinds`, steps: rewinds(text) }]);
  }
  return { libraries, fixtures, cases };
}
