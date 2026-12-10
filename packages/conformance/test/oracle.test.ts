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
import { createOpenUIBridge } from '../../openui-exact/src/bridge/bridge.ts';
import { assertValidView } from '../../openui-exact/src/bridge/verify.ts';
import { defaultLibrary } from '../../openui-exact/src/library/default.ts';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import { findLibrary } from '../../openui-exact/src/library/libraries.ts';
import type { OpenUILibrary } from '../../openui-exact/src/library/types.ts';
import { dirs, genericLibrary, readJson, readText, ROOT, SPEC_DIR, UPSTREAM, type Dict } from '../src/drive.ts';
import { characters, oracle } from '../src/oracle.ts';
import { ratchetCase } from '../src/ratchet.ts';

const SUITE_FIXTURES = 'oracle-fixtures';
const SUITE_KOTLIN = 'oracle-kotlin';

/** Runs the differential oracle and verifies structural invariants on its view. */
function verifiedOracle(library: OpenUILibrary, chunks: string[]): string[] {
  const { diffs, view } = oracle(library, chunks);
  if (view) assertValidView(view);
  return diffs;
}

/** Streams `chunks` through a `verify: true` bridge so every intermediate and final snapshot is validated. */
function verifyStream(library: OpenUILibrary, message: string, chunks: string[]): void {
  const bridge = createOpenUIBridge({ library, verify: true });
  let text = '';
  for (const chunk of chunks) {
    text += chunk;
    bridge.view(message, text, false);
  }
  bridge.view(message, text, true);
}

/** Splits `text` into fixed-width code-point chunks for fast streaming invariant verification. */
function fixedChunks(text: string, size: number): string[] {
  const chars = [...text];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(''));
  return out;
}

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
      ratchetCase(SUITE_FIXTURES, id, () => verifiedOracle(fixturesLibrary, characters(text)));
    }
  }
  for (const file of [...new Glob('fixtures/streams/*.jsonl').scanSync({ cwd: ROOT })].sort()) {
    const id = `streams/${basename(file, '.jsonl')}`;
    fixturesIds.push(id, `${id}#every-character`);
    ratchetCase(SUITE_FIXTURES, id, async () => {
      const { header, chunks } = await readRecording(join(ROOT, file));
      return verifiedOracle(
        recordingLibrary(file, header.library),
        chunks.map((c) => c.text),
      );
    });
    ratchetCase(SUITE_FIXTURES, `${id}#every-character`, async () => {
      const { header, chunks } = await readRecording(join(ROOT, file));
      return verifiedOracle(recordingLibrary(file, header.library), characters(chunks.map((c) => c.text).join('')));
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
    ratchetCase(SUITE_KOTLIN, p.name, () => verifiedOracle(reactUi, characters(p.source)), { timeout: 60_000 });
  }
});

describe('structural invariants (verify: true)', () => {
  test('all spec/1.0 fixtures pass assertValidView on every streaming chunk', () => {
    let checked = 0;
    for (const area of dirs(SPEC_DIR)) {
      for (const name of dirs(SPEC_DIR, area)) {
        const folder = join(SPEC_DIR, area, name);
        const chunks = existsSync(join(folder, 'chunks.json'))
          ? readJson<string[]>(folder, 'chunks.json')
          : existsSync(join(folder, 'input.oui'))
            ? fixedChunks(readText(folder, 'input.oui'), 24)
            : null;
        if (chunks === null) continue;
        verifyStream(fixturesLibrary, `${area}/${name}`, chunks);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  test('all recorded streams pass assertValidView on every chunk', async () => {
    const files = [...new Glob('fixtures/streams/*.jsonl').scanSync({ cwd: ROOT })].sort();
    for (const file of files) {
      const { header, chunks } = await readRecording(join(ROOT, file));
      const lib = recordingLibrary(file, header.library);
      const name = basename(file, '.jsonl');
      const base = typeof header.base === 'string' && header.base !== '' ? header.base : '';
      if (base) {
        const baseRec = await readRecording(join(ROOT, 'fixtures/streams', `${base}.jsonl`));
        const bridge = createOpenUIBridge({ library: lib, verify: true });
        let baseText = '';
        for (const chunk of baseRec.chunks) {
          baseText += chunk.text;
          bridge.view(base, baseText, false);
        }
        bridge.view(base, baseText, true);
        let patchText = '';
        for (const chunk of chunks) {
          patchText += chunk.text;
          bridge.view(name, patchText, false, base);
        }
        const finalView = bridge.view(name, patchText, true, base);
        expect(finalView.nodes.length).toBeGreaterThan(5);
      } else {
        verifyStream(
          lib,
          name,
          chunks.map((c) => c.text),
        );
      }
    }
    expect(files.length).toBeGreaterThan(0);
  });

  test('all upstream Intelligent UI examples pass assertValidView on every streaming chunk', () => {
    const examplesDir = join(UPSTREAM, 'openui/intelligent-ui/Examples');
    const files = [...new Glob('*.oui').scanSync({ cwd: examplesDir })].sort();
    for (const file of files) {
      const source = readText(examplesDir, file)
        .split('\n')
        .filter((line) => !line.startsWith('//'))
        .join('\n');
      verifyStream(defaultLibrary, file, fixedChunks(source, 32));
    }
    expect(files.length).toBeGreaterThan(0);
  });

  test('all Kotlin programs pass assertValidView on every streaming chunk', () => {
    for (const p of programs) {
      verifyStream(reactUi, p.name, fixedChunks(p.source, 32));
    }
    expect(programs.length).toBe(29);
  });
});
