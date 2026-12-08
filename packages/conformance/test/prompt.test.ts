// Catches: a system prompt that differs by one byte from lang-core's
// generateSystemPrompt for the same library: a library spec that drifted from
// the vendored library.json, a prompt CLI flag that maps to the wrong option,
// or a lang-core upgrade that changes the prompt without anyone noticing.
//
// fixtures/prompts/*.prompt.txt were written once by lang-core 1.2.1's
// generateSystemPrompt from fixtures/spec/1.0/library.json. The pattern is
// thesysdev/openui's expected-prompt.txt parity (Kotlin openui-fixture-it,
// Swift SharedFixtureTests). The default library's prompt is checked by
// intelligent-ui.test.ts once that library exists.
import { describe } from 'bun:test';
import { join, resolve } from 'node:path';
import { generateSystemPrompt, type SystemPromptOptions } from '@openuidev/lang-core';
import { fixturesLibrary } from '../../openui-exact/src/library/fixtures.ts';
import { generatePrompt } from '../../openui-exact/src/library/library.ts';
import { readJson, readText, ROOT, SPEC_DIR } from '../src/drive.ts';
import { ratchetCase, ratchetEntriesExist } from '../src/ratchet.ts';

const SUITE = 'prompt';
const PROMPTS = resolve(import.meta.dir, '../fixtures/prompts');

const variants: [string, string[], SystemPromptOptions][] = [
  ['fixtures', [], {}],
  ['fixtures.edit', ['--edit'], { editMode: true }],
  ['fixtures.inline', ['--inline'], { inlineMode: true }],
];

/** Where two texts first differ, for a readable failure. */
function firstDiff(want: string, got: string): string {
  let i = 0;
  while (i < want.length && want[i] === got[i]) i++;
  return `first difference at byte ${i}: expected ${JSON.stringify(want.slice(i, i + 40))}, got ${JSON.stringify(got.slice(i, i + 40))}`;
}
const compare = (what: string, want: string, got: string) => (want === got ? [] : [`${what}: ${firstDiff(want, got)}`]);

const ids: string[] = [];
describe('system prompt byte parity', () => {
  for (const [name, flags, options] of variants) {
    const want = readText(join(PROMPTS, `${name}.prompt.txt`));
    ids.push(`${name}/lang-core`, `${name}/library`, `${name}/cli`);
    ratchetCase(SUITE, `${name}/lang-core`, () =>
      compare(
        'lang-core over library.json',
        want,
        generateSystemPrompt({ library: readJson(SPEC_DIR, 'library.json'), promptOptions: options }),
      ),
    );
    ratchetCase(SUITE, `${name}/library`, () =>
      compare('generatePrompt(fixturesLibrary)', want, generatePrompt(fixturesLibrary, options)),
    );
    ratchetCase(SUITE, `${name}/cli`, () => {
      const proc = Bun.spawnSync([process.execPath, 'run', 'prompt', 'fixtures', ...flags], {
        cwd: ROOT,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      if (proc.exitCode !== 0) return [`bun run prompt exited ${proc.exitCode}: ${proc.stderr.toString()}`];
      return compare(`bun run prompt fixtures ${flags.join(' ')}`, want, proc.stdout.toString());
    });
  }
  ratchetEntriesExist(SUITE, ids);
});
