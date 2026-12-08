// Lints OpenUI Lang offline: parses each file with lang-core against a
// library's spec and prints each problem at its place.
//
//   bun run oui:lint [--library fixtures|default] [--json] <file|glob>...
//
// A `.oui` file is a program, with or without message-protocol marker lines.
// A `.jsonl` file is a recorded stream: its lines are checked against the
// recording schema, then its chunks are joined into the program; its header's
// `library` picks the library unless `--library` is given. Without either,
// the library is `fixtures`.
//
// lang-core's errors name a statement, not a place, so a problem points at the
// start of the statement it names (`1:1` when it names none); in a recording,
// the line and column count in the joined program. Output: one
// `file:line:col [code] message` per problem, or with `--json` an array shaped
// like `contract build --json`. Exits 1 when any problem is an error.
import { Glob } from 'bun';
import { basename, relative, resolve } from 'node:path';
import { createParser, parseMessage, split, tokenize } from '@openuidev/lang-core';
import { libraries } from '../packages/openui-exact/src/library/libraries.ts';
import type { OpenUILibrary } from '../packages/openui-exact/src/library/types.ts';
import { parseRecording } from '../packages/openui-exact/src/wire/recording.ts';
import { ROOT } from './exact.ts';

export type Problem = {
  id: string;
  severity: 'error' | 'warning';
  message: string;
  file: string;
  line: number;
  col: number;
  end_col: number;
  related: unknown[];
};

const MARKER = ']]>openui:';

/** Line and column (from 1) of an offset in `text`. */
function place(text: string, offset: number): { line: number; col: number } {
  const before = text.slice(0, Math.max(0, offset));
  const line = before.split('\n').length;
  return { line, col: offset - (before.lastIndexOf('\n') + 1) + 1 };
}

/** Problems in one program, placed in `file` from `base` (the program's offset in the file's text). */
export function lintProgram(source: string, library: OpenUILibrary, file: string): Problem[] {
  // A program in the message protocol: lint the winning content section, placed where it sits.
  let program = source;
  let shift = 0;
  if (source.includes(MARKER)) {
    program = parseMessage(source).content;
    shift = Math.max(0, source.indexOf(program));
  }
  const starts = new Map<string, number>();
  for (const stmt of split(tokenize(program))) if (stmt.start !== undefined) starts.set(stmt.id, stmt.start);
  const at = (statementId: string | undefined, length: number) => {
    const start = statementId !== undefined ? starts.get(statementId) : undefined;
    const { line, col } = start === undefined ? { line: 1, col: 1 } : place(source, start + shift);
    return { line, col, end_col: col + (start === undefined ? 0 : length) };
  };
  const result = createParser(library.spec.schema, library.spec.root).parse(program);
  const problems: Problem[] = result.meta.errors.map((e) => ({
    id: `openui-${e.code}`,
    severity: e.severity ?? 'error',
    message: `${e.component ? `${e.component}${e.path}: ` : ''}${e.message}`,
    file,
    ...at(e.statementId, e.statementId?.length ?? 0),
    related: [],
  }));
  for (const name of result.meta.unresolved) {
    problems.push({
      // The spec evaluates an undefined name to null, so the program still renders.
      id: 'openui-unresolved',
      severity: 'warning',
      message: `${name} is used but never defined; it evaluates to null`,
      file,
      ...at(undefined, 0),
      related: [],
    });
  }
  if (!result.root && !result.rootExpression && !problems.some((p) => p.severity === 'error')) {
    problems.push({
      id: 'openui-no-root',
      severity: 'error',
      message: 'the program has no root component',
      file,
      ...at(undefined, 0),
      related: [],
    });
  }
  return problems;
}

const libraryOf = (name: string): OpenUILibrary => {
  const library = (libraries as Record<string, OpenUILibrary>)[name];
  if (!library) throw new Error(`unknown library ${name}; one of: ${Object.keys(libraries).join(', ')}`);
  return library;
};

/** Problems in one `.oui` or `.jsonl` file. */
export async function lintFile(path: string, libraryName?: string): Promise<Problem[]> {
  const file = relative(ROOT, path);
  const text = await Bun.file(path).text();
  if (!path.endsWith('.jsonl')) return lintProgram(text, libraryOf(libraryName ?? 'fixtures'), file);
  const { recording, issues } = parseRecording(text, basename(path, '.jsonl'));
  if (!recording) {
    return issues.map((issue) => ({
      id: 'openui-recording',
      severity: 'error',
      message: issue.message,
      file,
      line: issue.line,
      col: 1,
      end_col: 1,
      related: [],
    }));
  }
  const name = libraryName ?? recording.header.library.split('@')[0]!;
  return lintProgram(recording.chunks.map((c) => c.text).join(''), libraryOf(name), file);
}

/** The files the arguments name: paths, or globs from the current folder. */
async function expand(patterns: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const pattern of patterns) {
    if (/[*?[{]/.test(pattern)) {
      const found: string[] = [];
      for await (const f of new Glob(pattern).scan({ cwd: process.cwd() })) found.push(resolve(f));
      if (found.length === 0) throw new Error(`no file matches ${pattern}`);
      files.push(...found.sort());
    } else files.push(resolve(pattern));
  }
  return files;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const libraryAt = args.indexOf('--library');
  const library = libraryAt >= 0 ? args[libraryAt + 1] : undefined;
  const patterns = args.filter((arg, i) => !arg.startsWith('--') && (libraryAt < 0 || i !== libraryAt + 1));
  if (patterns.length === 0) {
    console.error('usage: bun run oui:lint [--library fixtures|default] [--json] <file|glob>...');
    process.exit(2);
  }
  const problems: Problem[] = [];
  for (const path of await expand(patterns)) problems.push(...(await lintFile(path, library)));
  if (json) console.log(JSON.stringify(problems));
  else for (const p of problems) console.log(`${p.file}:${p.line}:${p.col} [${p.id}] ${p.message}`);
  process.exit(problems.some((p) => p.severity === 'error') ? 1 : 0);
}
