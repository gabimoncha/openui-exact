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
// Check the node table at each character and each recorded chunk. An edit
// uses the recorded base, just like a follow-up in the demo.
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readRecording, recordings, STREAMS } from '../../../apps/server/server.ts';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import { findLibrary } from '../../openui-exact/src/library/libraries.ts';
import { dirs, genericLibrary, readJson, readText, SPEC_DIR, UPSTREAM, type Dict } from '../src/drive.ts';
import { exampleOracle, fixedChunks, oracle } from '../src/oracle.ts';
import { ratchetCase } from '../src/ratchet.ts';

const SUITE_FIXTURES = 'oracle-fixtures';
const SUITE_KOTLIN = 'oracle-kotlin';

describe('differential oracle, fixtures library', () => {
  for (const area of dirs(SPEC_DIR)) {
    for (const name of dirs(SPEC_DIR, area)) {
      const folder = join(SPEC_DIR, area, name);
      if (existsSync(join(folder, 'validation.json'))) continue;
      ratchetCase(SUITE_FIXTURES, `${area}/${name}`, () => {
        const chunks = existsSync(join(folder, 'chunks.json'))
          ? readJson<string[]>(folder, 'chunks.json')
          : fixedChunks(readText(folder, 'input.oui'), 24);
        const text = chunks.join('');
        const { diffs } = exampleOracle(fixturesLibrary, text, chunks);
        if (existsSync(join(folder, 'patch.oui'))) {
          const edit = oracle(fixturesLibrary, [...readText(folder, 'patch.oui')], text);
          diffs.push(...edit.diffs.map((d) => `patch: ${d}`));
        }
        return diffs;
      });
    }
  }
});

const names = await recordings();
describe('differential oracle, recorded replies', () => {
  for (const name of names) {
    for (const suffix of ['', '#every-character']) {
      ratchetCase(SUITE_FIXTURES, `streams/${name}${suffix}`, async () => {
        const { header, chunks } = await readRecording(join(STREAMS, `${name}.jsonl`));
        const library = findLibrary(header.library);
        if (!library) throw new Error(`${name}: no library ${header.library}`);
        let base: string | undefined;
        if (header.base !== undefined) {
          if (typeof header.base !== 'string' || !names.includes(header.base)) throw new Error(`${name}: invalid base`);
          const prior = await readRecording(join(STREAMS, `${header.base}.jsonl`));
          if (findLibrary(prior.header.library) !== library) throw new Error(`${name}: base uses another library`);
          base = prior.chunks.map((c) => c.text).join('');
        }
        const parts = chunks.map((c) => c.text);
        const { diffs, view, unresolved } = oracle(library, suffix ? [...parts.join('')] : parts, base);
        if (!view.nodes.length || view.incomplete) diffs.push('final: missing or incomplete reply');
        if (unresolved.length) diffs.push(`final: unresolved references ${unresolved.join(', ')}`);
        for (const error of view.errors) diffs.push(`final: ${error.code} ${error.message}`);
        return diffs;
      });
    }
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
    ratchetCase(SUITE_KOTLIN, p.name, () => exampleOracle(reactUi, p.source, fixedChunks(p.source, 32)).diffs, {
      timeout: 60_000,
    });
  }
});
