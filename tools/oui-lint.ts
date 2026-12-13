// Lints OpenUI Lang offline: parses each file with lang-core against a
// library's spec and prints each problem at its place.
//
//   bun run oui:lint [--library <name>] [--json] <file|glob>...
//
// A `.oui` file is a program, with or without message-protocol marker lines.
// A `.jsonl` file is a recorded stream: its lines are checked against the
// recording schema, then its chunks are joined into the program; its header's
// `library` (`<id>@<version>`, or a name of src/library/libraries.ts) picks the
// library unless `--library` is given. Without either, the library is
// `fixtures`. `--library` takes a name or a library id.
//
// A file is complete, as a finished reply is: a statement the file ends inside
// (an unclosed bracket or string) and a line that is no statement, which the
// parser skips, are errors.
//
// lang-core's errors name a statement, not a place, so a problem points at the
// start of the statement it names (the file's first line when it names none).
// In a recording, a place is the JSONL line of the chunk that holds it, and the
// column inside that line's `text` string. Output: one
// `file:line:col [code] message` per problem, or with `--json` an array shaped
// like `contract build --json`. Exits 1 when any problem is an error.
import { Glob } from 'bun';
import { basename, dirname, relative, resolve } from 'node:path';
import { createParser, parseMessage, split, tokenize } from '@openuidev/lang-core';
import { findLibrary, libraries } from '../packages/openui-exact/src/library/libraries.ts';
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

/** Where an offset of the linted text sits in the file. */
type Locate = (offset: number) => { line: number; col: number; note?: string };

const MARKER = ']]>openui:';

/** Line and column (from 1) of an offset in `text`. */
function place(text: string, offset: number): { line: number; col: number } {
  const before = text.slice(0, Math.max(0, offset));
  const line = before.split('\n').length;
  return { line, col: offset - (before.lastIndexOf('\n') + 1) + 1 };
}

/**
 * Where the program sits in a message-protocol text: the body of the last
 * `content` section, as lang-core's `parseMessage` picks it.
 */
function programOffset(source: string, program: string): number {
  if (!source.includes(MARKER)) return 0;
  const markers = [...source.matchAll(/^\]\]>openui:content[^\n]*\n/gm)];
  const last = markers.at(-1);
  if (last) {
    const start = last.index + last[0].length;
    if (source.startsWith(program, start)) return start;
  }
  return Math.max(0, source.lastIndexOf(program));
}

const blank = (s: string) => s.replace(/[^\n]/g, ' ');

/**
 * The program with what lang-core's parser leaves out blanked, offsets kept:
 * prose outside ``` fences when the program has fences, the fence lines, and
 * `//` and `#` comments.
 */
function codeOnly(program: string): string {
  const lines = program.split('\n');
  const fenced = lines.some((line) => /^\s*```/.test(line));
  let inFence = false;
  return lines
    .map((line) => {
      if (fenced && /^\s*```/.test(line)) {
        inFence = !inFence;
        return blank(line);
      }
      if (fenced && !inFence) return blank(line);
      let quote = '';
      for (let i = 0; i < line.length; i++) {
        const c = line[i]!;
        if (quote) {
          if (c === '\\') i++;
          else if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if ((c === '/' && line[i + 1] === '/') || c === '#') return line.slice(0, i) + blank(line.slice(i));
      }
      return line;
    })
    .join('\n');
}

/** Problems in one complete program; `locate` places an offset of `source` in the file. */
export function lintProgram(source: string, library: OpenUILibrary, file: string, locate: Locate): Problem[] {
  const program = source.includes(MARKER) ? parseMessage(source).content : source;
  const shift = programOffset(source, program);
  const code = codeOnly(program);
  const stmts = split(tokenize(code));
  // The last definition of a name wins, as in the language.
  const starts = new Map<string, number>();
  for (const stmt of stmts) if (stmt.start !== undefined) starts.set(stmt.id, stmt.start);
  const problem = (
    id: string,
    message: string,
    offset?: number,
    length = 0,
    severity: Problem['severity'] = 'error',
  ) => {
    const at = locate(offset === undefined ? 0 : offset + shift);
    return {
      id,
      severity,
      message: at.note ? `${message} (${at.note})` : message,
      file,
      line: at.line,
      col: at.col,
      end_col: at.col + length,
      related: [],
    } satisfies Problem;
  };

  const result = createParser(library.spec.schema, library.spec.root).parse(program);
  const problems: Problem[] = result.meta.errors.map((e) =>
    problem(
      `openui-${e.code}`,
      `${e.component ? `${e.component}${e.path}: ` : ''}${e.message}`,
      e.statementId === undefined ? undefined : starts.get(e.statementId),
      e.statementId?.length ?? 0,
      e.severity ?? 'error',
    ),
  );
  // The spec evaluates an undefined name to null, so the program still renders.
  for (const name of result.meta.unresolved)
    problems.push(
      problem('openui-unresolved', `${name} is used but never defined; it evaluates to null`, undefined, 0, 'warning'),
    );

  // A line no statement covers holds words the parser skips, such as `b Text("y")` without its `=`.
  const spans = stmts.filter((s) => s.start !== undefined).map((s) => [s.start!, s.end ?? code.length] as const);
  const skipped = new Set<number>();
  for (const token of tokenize(code)) {
    const at = token.start;
    if (at === undefined || at >= code.length || code[at] === '\n') continue;
    if (spans.some(([from, to]) => at >= from && at <= to)) continue;
    const lineStart = code.lastIndexOf('\n', at - 1) + 1;
    if (skipped.has(lineStart)) continue;
    skipped.add(lineStart);
    const lineEnd = code.indexOf('\n', at);
    const text = code.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim();
    problems.push(
      problem(
        'openui-skipped-statement',
        `\`${text}\` is not a statement (name = expression); the parser skips it`,
        lineStart + (code.slice(lineStart).length - code.slice(lineStart).trimStart().length),
        text.length,
      ),
    );
  }

  if (result.meta.incomplete) {
    const last = stmts.at(-1);
    problems.push(
      problem(
        'openui-incomplete',
        `the program ends inside ${last ? `statement ${last.id}` : 'a statement'}: an unclosed bracket or string`,
        last?.start,
        last?.id.length ?? 0,
      ),
    );
  }
  if (!result.root && !result.rootExpression && !problems.some((p) => p.severity === 'error'))
    problems.push(problem('openui-no-root', 'the program has no root component'));
  return problems;
}

const known = () =>
  Object.entries(libraries as Record<string, OpenUILibrary>)
    .map(([name, l]) =>
      l.spec.id && l.spec.id !== name ? `${name} (${l.spec.id}@${l.spec.version})` : `${name}@${l.spec.version}`,
    )
    .join(', ');

/**
 * An edit patch (a recording whose header `base` names another recording) is
 * linted as the program it streams over plus the patch: the last definition of
 * a name wins. This is that program with a final newline, "" without a base,
 * or null when the base recording is missing or invalid.
 */
async function baseProgram(path: string, base: string): Promise<string | null> {
  if (!base) return '';
  const where = resolve(dirname(path), `${base}.jsonl`);
  if (!(await Bun.file(where).exists())) return null;
  const parsed = parseRecording(await Bun.file(where).text(), base).recording;
  return parsed
    ? `${parsed.chunks
        .map((c) => c.text)
        .join('')
        .trimEnd()}\n`
    : null;
}

/** Problems in one `.oui` or `.jsonl` file. */
export async function lintFile(path: string, libraryName?: string): Promise<Problem[]> {
  const file = relative(ROOT, path);
  const text = await Bun.file(path).text();
  const unknown = (name: string, line: number): Problem[] => [
    {
      id: 'openui-unknown-library',
      severity: 'error',
      message: `no library ${name}; one of: ${known()}`,
      file,
      line,
      col: 1,
      end_col: 1,
      related: [],
    },
  ];
  if (!path.endsWith('.jsonl')) {
    const library = findLibrary(libraryName ?? 'fixtures');
    if (!library) return unknown(libraryName ?? 'fixtures', 1);
    return lintProgram(text, library, file, (offset) => place(text, offset));
  }

  const { recording, issues, chunkLines, headerLine } = parseRecording(text, basename(path, '.jsonl'));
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
  const wanted = libraryName ?? recording.header.library;
  const library = findLibrary(wanted);
  if (!library) return unknown(wanted, libraryName ? 1 : headerLine);

  // Each chunk's offset in the joined program, and where its text starts in its JSONL line.
  const lines = text.split('\n');
  const offsets: number[] = [];
  let at = 0;
  for (const chunk of recording.chunks) {
    offsets.push(at);
    at += chunk.text.length;
  }
  const base = typeof recording.header.base === 'string' ? recording.header.base : '';
  const prefix = await baseProgram(path, base);
  if (prefix === null) {
    const message = `the base recording ${base}.jsonl is missing or invalid`;
    return [
      { id: 'openui-recording', severity: 'error', message, file, line: headerLine, col: 1, end_col: 1, related: [] },
    ];
  }
  const patch = recording.chunks.map((c) => c.text).join('');
  const program = prefix + patch;
  const locate: Locate = (whole) => {
    if (whole < prefix.length) return { line: headerLine, col: 1, note: `in ${base}.jsonl` };
    const offset = whole - prefix.length;
    let i = offsets.length - 1;
    while (i > 0 && offsets[i]! > offset) i--;
    const chunk = recording.chunks[i];
    const line = chunkLines[i] ?? headerLine;
    if (!chunk) return { line, col: 1 };
    const raw = lines[line - 1] ?? '';
    const opening = /"text"\s*:\s*"/.exec(raw);
    const inChunk = offset - offsets[i]!;
    const escaped = JSON.stringify(chunk.text.slice(0, inChunk)).length - 2;
    const where = place(patch, offset);
    return {
      line,
      col: opening ? opening.index + opening[0].length + escaped + 1 : 1,
      note: `chunk ${i + 1}, program ${where.line}:${where.col}`,
    };
  };
  return lintProgram(program, library, file, locate);
}

/** A shipped recording must resolve every reference when the reply ends. */
export async function lintRecordings() {
  const paths = [...new Glob('fixtures/streams/*.jsonl').scanSync({ cwd: ROOT })].sort();
  if (!paths.length) throw new Error('No recorded streams in fixtures/streams/');
  const problems: Problem[] = [];
  for (const path of paths) {
    for (const p of await lintFile(resolve(ROOT, path))) {
      if (p.severity === 'error' || p.id === 'openui-unresolved') problems.push({ ...p, severity: 'error' });
    }
  }
  return { count: paths.length, problems };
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
    console.error('usage: bun run oui:lint [--library <name>] [--json] <file|glob>...');
    process.exit(2);
  }
  const problems: Problem[] = [];
  for (const path of await expand(patterns)) problems.push(...(await lintFile(path, library)));
  if (json) console.log(JSON.stringify(problems));
  else for (const p of problems) console.log(`${p.file}:${p.line}:${p.col} [${p.id}] ${p.message}`);
  process.exit(problems.some((p) => p.severity === 'error') ? 1 : 0);
}
