// Catches: streaming that does not equal parsing (language.md §4). The bridge
// keeps state from chunk to chunk (one incremental parser, the framing strip,
// the runtime's store, adapter memos keyed by content); any of them going stale
// shows a node, a prop, an error or a state value at some prefix that a fresh
// parse of the same prefix does not have.
//
// The differential oracle (src/oracle.ts), at every chunk boundary of each program:
// 1. bridge: the snapshot streamed chunk by chunk equals a fresh bridge's
//    snapshot of the same prefix (revision and perf aside);
// 2. lang-core: the parse result the bridge evaluated equals lang-core's fresh
//    streaming parse of that prefix, and its batch parse once the stream ends.
//
// Programs: the spec/fixtures/1.0 inputs on the fixtures library, the
// fixtures/streams recordings on the library each header names, and Kotlin's 29 programs.json (thesysdev/openui
// packages/kotlin-lang, MIT, 3fc8310a) on a test-only generic library.
// Chunk boundaries: every character, plus each recording's own chunks.
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Glob } from 'bun';
import { readRecording } from '../../../apps/server/server.ts';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import { findLibrary } from '../../openui-exact/src/library/libraries.ts';
import type { OpenUILibrary } from '../../openui-exact/src/library/types.ts';
import { dirs, genericLibrary, readJson, readText, ROOT, SPEC_DIR, UPSTREAM, type Dict } from '../src/drive.ts';
import { characters, oracle } from '../src/oracle.ts';
import { ratchetCase } from '../src/ratchet.ts';

const SUITE_FIXTURES = 'oracle-fixtures';
const SUITE_KOTLIN = 'oracle-kotlin';

/** The library a recording's header names, as `bun run oui:lint` reads it. */
function recordingLibrary(file: string, wanted: string): OpenUILibrary {
  const library = findLibrary(wanted);
  if (!library) throw new Error(`${file}: no library ${wanted}`);
  return library;
}

// ─── fixtures library ───

const fixturesIds: string[] = [];
describe('differential oracle, fixtures library', () => {
  for (const area of dirs(SPEC_DIR)) {
    for (const name of dirs(SPEC_DIR, area)) {
      const folder = join(SPEC_DIR, area, name);
      const text = existsSync(join(folder, 'chunks.json'))
        ? readJson<string[]>(folder, 'chunks.json').join('')
        : existsSync(join(folder, 'input.oui'))
          ? readText(folder, 'input.oui')
          : null;
      if (text === null) continue;
      const id = `${area}/${name}`;
      fixturesIds.push(id);
      ratchetCase(SUITE_FIXTURES, id, () => oracle(fixturesLibrary, characters(text)).diffs);
    }
  }
  for (const file of [...new Glob('fixtures/streams/*.jsonl').scanSync({ cwd: ROOT })].sort()) {
    const id = `streams/${basename(file, '.jsonl')}`;
    fixturesIds.push(id, `${id}#every-character`);
    ratchetCase(SUITE_FIXTURES, id, async () => {
      const { header, chunks } = await readRecording(join(ROOT, file));
      return oracle(
        recordingLibrary(file, header.library),
        chunks.map((c) => c.text),
      ).diffs;
    });
    ratchetCase(SUITE_FIXTURES, `${id}#every-character`, async () => {
      const { header, chunks } = await readRecording(join(ROOT, file));
      return oracle(recordingLibrary(file, header.library), characters(chunks.map((c) => c.text).join(''))).diffs;
    });
  }
});

// ─── Kotlin's programs.json on react-ui's library ───

const programs = readJson<{ name: string; source: string }[]>(UPSTREAM, 'openui/kotlin-lang/programs.json');

/**
 * react-ui's openuiLibrary spec needs a react-ui build; its checked-in subset is
 * docs/generated/playground-system-prompt.spec.json. Components the programs
 * call that it lacks are added as permissive placeholders (eight optional
 * untyped positional props), so they parse as components, not as errors.
 */
function reactUiSpec(): Dict {
  const spec = structuredClone(readJson<Dict>(UPSTREAM, 'openui/react-ui/playground.spec.json')) as {
    components: Record<string, { signature: string; description: string }>;
    schema: { properties: Dict; $defs: Dict };
  };
  const reserved = new Set(['Action', 'Query', 'Mutation']);
  const called = new Set(programs.flatMap((p) => [...p.source.matchAll(/(?<![@\w])([A-Z]\w*)\(/g)].map((m) => m[1]!)));
  for (const name of [...called].filter((n) => !reserved.has(n) && !spec.components[n]).sort()) {
    const keys = Array.from({ length: 8 }, (_, i) => `a${i}`);
    spec.components[name] = {
      signature: `${name}(${keys.map((k) => `${k}?: any`).join(', ')})`,
      description: 'placeholder',
    };
    spec.schema.properties[name] = { $ref: `#/$defs/${name}` };
    spec.schema.$defs[name] = { type: 'object', properties: Object.fromEntries(keys.map((k) => [k, {}])) };
  }
  return spec as unknown as Dict;
}
const reactUi = genericLibrary(reactUiSpec());

describe("differential oracle, Kotlin's programs.json", () => {
  test('has the 29 programs', () => expect(programs.length).toBe(29));
  for (const p of programs) {
    ratchetCase(SUITE_KOTLIN, p.name, () => oracle(reactUi, characters(p.source)).diffs, { timeout: 60_000 });
  }
});
