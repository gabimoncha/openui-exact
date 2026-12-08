// tools/oui-lint.ts on whole files, as `bun run oui:lint` and `bun run check` read them.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { lintFile } from '../../../tools/oui-lint.ts';

const dir = mkdtempSync(resolve(tmpdir(), 'oui-lint-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function write(name: string, text: string): string {
  const path = resolve(dir, name);
  writeFileSync(path, text);
  return path;
}

const recording = (name: string, library: string, chunks: string[]) =>
  [
    JSON.stringify({ name, source: 'synthetic: test', library }),
    ...chunks.map((text, i) => JSON.stringify({ t: i * 10, text })),
  ].join('\n');

const codes = (problems: { id: string; severity: string }[]) =>
  problems.filter((p) => p.severity === 'error').map((p) => p.id);

describe('oui-lint', () => {
  // Bug: a file that ends inside the root statement passed with exit 0.
  test('a program cut inside a statement is an error', async () => {
    const problems = await lintFile(write('cut.oui', 'root = Stack([Text("ok")'));
    expect(codes(problems)).toEqual(['openui-incomplete']);
    expect(problems[0]).toMatchObject({ line: 1, col: 1 });
  });

  // Bug: a line missing its `=` was skipped by the parser and passed.
  test('a line that is no statement is an error at its line', async () => {
    const problems = await lintFile(write('skip.oui', 'root = Stack([a])\na = Text("x")\nb Text("y")\n'));
    expect(codes(problems)).toEqual(['openui-skipped-statement']);
    expect(problems[0]).toMatchObject({ line: 3, col: 1 });
  });

  test('a fenced reply with prose and comments has no problem', async () => {
    const text = 'Here it is:\n```openui\nroot = Stack([a]) // the page\na = Text("x")\n```\nDone.';
    expect(await lintFile(write('fenced.oui', text))).toEqual([]);
  });

  // Bug: a recording naming a library by its id (`openui-exact@0.1.0`) threw "unknown library".
  test('a recording names its library by id and version', async () => {
    const path = write('by-id.jsonl', recording('by-id', 'openui-exact@0.1.0', ['root = Col([Title("Hi")])\n']));
    expect(await lintFile(path)).toEqual([]);
  });

  test('an unknown library is a problem at the header line', async () => {
    const path = write('unknown.jsonl', recording('unknown', 'nope@1.0.0', ['root = Stack([])\n']));
    const problems = await lintFile(path);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ id: 'openui-unknown-library', severity: 'error', line: 1 });
  });

  // Bug: a recording's problems pointed at lines of the joined program, not of the JSONL file.
  test("a recording's problem points at the JSONL line and column of its chunk", async () => {
    const path = write(
      'placed.jsonl',
      recording('placed', 'fixtures@1.0.0', ['root = Stack([a, b])\n', 'a = Text("x")\n', 'b = Tag("y", "purple")\n']),
    );
    const problems = await lintFile(path);
    expect(codes(problems)).toEqual(['openui-type-mismatch']);
    // Line 4 holds the third chunk; its text starts after `{"t":20,"text":"`.
    expect(problems[0]).toMatchObject({ line: 4, col: '{"t":20,"text":"'.length + 1 });
    expect(problems[0]!.message).toContain('chunk 3, program 3:1');
  });

  // Bug: with the same text in two content sections, a problem pointed into the first.
  test('a problem in a message points into the content section that wins', async () => {
    const body = 'root = Stack([t])\nt = Tag("y", "purple")\n';
    const text = `]]>openui:content\n${body}]]>openui:content\n${body}`;
    const problems = await lintFile(write('sections.oui', text));
    expect(codes(problems)).toEqual(['openui-type-mismatch']);
    // `t` is on line 3 in the first section and line 6 in the second.
    expect(problems[0]).toMatchObject({ line: 6, col: 1 });
  });
});
