// Catches: the bridge parsing, evaluating, validating or merging an OpenUI Lang
// program differently from the spec, and streaming giving another result than
// a batch parse of the same text.
//
// The 59 level 1 cases of spec/fixtures/1.0 (58 programs plus the validation
// rules case), driven through createOpenUIBridge with the fixtures library.
// Ported from thesysdev/openui packages/lang-core/src/__tests__/conformance.test.ts
// (MIT, 3fc8310a); comparison rules from spec/fixtures/1.0/README.md.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { jsonToOpenUI, type ElementNode } from '@openuidev/lang-core';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import { createRuntime, type OpenUIRuntime } from '../../openui-exact/src/runtime/runtime.ts';
import {
  canonical,
  dirs,
  inspectedBridge,
  langCoreLibrary,
  nodeOf,
  readJson,
  readText,
  same,
  SPEC_DIR,
  str,
  streamChunks,
  type Dict,
} from '../src/drive.ts';
import { ratchetCase } from '../src/ratchet.ts';

const SUITE = 'level1';
const library = fixturesLibrary;
const lcLibrary = langCoreLibrary(readJson(SPEC_DIR, 'library.json'));

// ─── Comparison (README, "Comparison") ───

/** Each expected entry claims its own actual entry that agrees on the keys it lists; entries listing more keys go first. */
function claims(expected: Dict[], actual: object[]): boolean {
  const pool = [...actual] as Dict[];
  return [...expected]
    .sort((a, b) => Object.keys(b).length - Object.keys(a).length)
    .every((e) => {
      const i = pool.findIndex((a) => Object.entries(e).every(([k, v]) => same(v, a[k] ?? null)));
      return i !== -1 && pool.splice(i, 1).length === 1;
    });
}

const asSet = (xs: unknown) => (Array.isArray(xs) ? [...new Set(xs)].sort() : xs);
const COMPARE: Record<string, (want: unknown, got: unknown) => boolean> = {
  root: same,
  errors: (w, g) => (w as Dict[]).length === (g as Dict[]).length && claims(w as Dict[], g as Dict[]),
  unresolved: (w, g) => same(asSet(w), asSet(g)),
  orphans: (w, g) => same(asSet(w), asSet(g)),
  incomplete: same,
  state: same,
  statements: same,
  errorObjects: (w, g) => claims(w as Dict[], g as Dict[]),
};
const OPTIONAL = new Set(['state', 'statements', 'errorObjects']);

let messages = 0;
const nextMessage = () => `m${++messages}`;

/** Parses `text` as one finished message through a fresh bridge. */
function batch(text: string) {
  const { bridge, last } = inspectedBridge(library);
  const message = nextMessage();
  const view = bridge.view(message, text, true);
  return { bridge, message, view, actual: canonical(view, last(message), library) };
}

function check(id: string, expected: Dict, actual: Dict): string[] {
  const diffs = Object.entries(COMPARE)
    .filter(([k, ok]) => (k in expected || !OPTIONAL.has(k)) && !ok(expected[k], actual[k]))
    .map(([k]) => `${k}: expected ${str(expected[k])}, got ${str(actual[k])}`);
  if (id.includes('-roundtrip-') && actual.tree) {
    const text = jsonToOpenUI(actual.tree as ElementNode, lcLibrary);
    const again = batch(text).actual.root;
    if (!same(again, expected.root)) diffs.push(`roundtrip: ${str(text)} parses to ${str(again)}`);
  }
  return diffs;
}

// ─── Running a case ───

function runProgram(id: string, files: Record<string, string>): string[] {
  const expected = JSON.parse(files['expected.json']!) as Dict;

  if (files['chunks.json']) {
    const chunks = JSON.parse(files['chunks.json']) as string[];
    const { bridge, last } = inspectedBridge(library);
    const message = nextMessage();
    const view = streamChunks(bridge, message, chunks);
    return [
      ...check(id, expected, canonical(view, last(message), library)).map((d) => `streamed ${d}`),
      ...check(id, expected, batch(chunks.join('')).actual).map((d) => `batch ${d}`),
    ];
  }

  const patch = files['patch.oui'];
  if (patch === undefined) return check(id, expected, batch(files['input.oui']!).actual);

  // An edit: the patch streams as a new message based on the program's message.
  const { bridge, last } = inspectedBridge(library);
  const base = nextMessage();
  bridge.view(base, files['input.oui']!, true);
  const message = nextMessage();
  const view = streamChunks(bridge, message, [patch], base);
  const merged = bridge.program(message);
  const statements = merged.split('\n').flatMap((l) => /^(\$?\w+)\s*=(?!=)/.exec(l)?.[1] ?? []);
  return check(id, expected, { ...canonical(view, last(message), library), statements });
}

/**
 * Validation rules, in two parts:
 * - rules: every case's original value (string, number or list) goes through
 *   the runtime's `validate(value, rules)`, which answers the first failed
 *   rule's message or "" (the meaning of FormProps.error);
 * - field: each string value is typed into an Input of a Form that carries the
 *   rules, and the Input's own form row must show an error exactly when the
 *   value is invalid.
 */
async function runValidation(files: Record<string, string>): Promise<string[]> {
  const { cases } = JSON.parse(files['validation.json']!) as {
    cases: { rules: Dict; value: unknown; valid: boolean }[];
  };
  const diffs: string[] = [];
  // The rules themselves, on the original values (strings, numbers, lists).
  const runtime = createRuntime(library) as OpenUIRuntime & { validate?: (value: unknown, rules: unknown) => string };
  if (typeof runtime.validate !== 'function') {
    diffs.push('rules: the runtime has no validate(value, rules) returning the first failed rule\'s message or ""');
  } else {
    for (const [i, { rules, value, valid }] of cases.entries()) {
      const error = runtime.validate(value, rules);
      if ((error === '') !== valid)
        diffs.push(
          `rules: case ${i} ${str(rules)} ${str(value)}: expected ${valid ? 'valid' : 'invalid'}, got ${str(error)}`,
        );
    }
  }
  // The field the person sees: only string values can be typed into an Input.
  for (const [i, { rules, value, valid }] of cases.entries()) {
    if (typeof value !== 'string') continue;
    const { bridge } = inspectedBridge(library);
    const message = nextMessage();
    const program = `root = Stack([f])\nf = Form("f", [x])\nx = Input("x", null, null, ${JSON.stringify(rules)})\n`;
    const node = nodeOf(bridge.view(message, program, true), 'x');
    if (!node) {
      diffs.push(`field: case ${i}: the Input did not render`);
      continue;
    }
    const ack = await bridge.act(message, node.id, 'edit', value);
    if (!ack.ok) {
      diffs.push(`field: case ${i}: edit refused: ${ack.error}`);
      continue;
    }
    const after = bridge.view(message, program, true);
    const field = nodeOf(after, 'x');
    const row = field?.family === 'form' ? after.form[field.props] : undefined;
    if (!row || row.node !== field?.id) {
      diffs.push(`field: case ${i}: the Input has no form row`);
      continue;
    }
    if ((row.error === '') !== valid) {
      diffs.push(
        `field: case ${i} ${str(rules)} ${str(value)}: expected ${valid ? 'valid' : 'invalid'}, field error ${str(row.error)}`,
      );
    }
  }
  return diffs;
}

// ─── Registration ───

const ids: string[] = [];
describe('spec/fixtures/1.0 level 1, through the bridge', () => {
  for (const area of dirs(SPEC_DIR)) {
    for (const name of dirs(SPEC_DIR, area)) {
      const id = `${area}/${name}`;
      const folder = join(SPEC_DIR, id);
      const files = Object.fromEntries(readdirSync(folder).map((f) => [f, readText(folder, f)]));
      if (!files['validation.json'] && !existsSync(join(folder, 'expected.json'))) continue;
      ids.push(id);
      ratchetCase(SUITE, id, () => (files['validation.json'] ? runValidation(files) : runProgram(id, files)));
    }
  }
  test('finds all 59 level 1 cases', () => expect(ids.length).toBe(59));
});
