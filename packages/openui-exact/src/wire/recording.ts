// A recorded stream (fixtures/streams/<name>.jsonl), as JSON Lines: a header
// that names the recording, then one chunk per line with the milliseconds
// since the stream started and the text that arrived.
import { z } from 'zod';

export const RecordingHeader = z
  .looseObject({
    name: z
      .string()
      .regex(/^[\w-]+$/)
      .describe('The file name without .jsonl'),
    source: z.string().min(1).describe('Where the text came from: a model and its prompt, or "synthetic: …"'),
    library: z
      .string()
      .regex(/^[\w-]+@[\w.-]+$/)
      .describe('The library the program is written for, as <library>@<version>'),
  })
  .describe('The first line of a recording');
export type RecordingHeader = z.infer<typeof RecordingHeader>;

export const RecordingChunk = z
  .strictObject({ t: z.number().nonnegative(), text: z.string() })
  .describe('One chunk: ms since the stream started, and its text');
export type RecordingChunk = z.infer<typeof RecordingChunk>;

export type Recording = { header: RecordingHeader; chunks: RecordingChunk[] };

/** A problem with one line of a recording; `line` counts from 1. */
export type RecordingIssue = { line: number; message: string };

/**
 * Reads a recording, checking each line against its schema, that chunk times
 * never go back, and that the header's name is the file's. Throws nothing:
 * `issues` lists every problem with its line. `chunkLines` holds the file line
 * of each chunk, and `headerLine` the header's, for tools that point into the file.
 */
export function parseRecording(
  text: string,
  name?: string,
): { recording: Recording | null; issues: RecordingIssue[]; chunkLines: number[]; headerLine: number } {
  const issues: RecordingIssue[] = [];
  const lines = text.split('\n');
  let header: RecordingHeader | null = null;
  const chunks: RecordingChunk[] = [];
  const chunkLines: number[] = [];
  let headerLine = 1;
  let last = 0;
  lines.forEach((raw, i) => {
    const line = i + 1;
    if (raw.trim() === '') return;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      issues.push({ line, message: `not JSON: ${(error as Error).message}` });
      return;
    }
    const schema = header === null && chunks.length === 0 && issues.length === 0 ? RecordingHeader : RecordingChunk;
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      const what = schema === RecordingHeader ? 'header' : 'chunk';
      issues.push({ line, message: `${what}: ${z.prettifyError(parsed.error).replace(/\n/g, '; ')}` });
      return;
    }
    if (schema === RecordingHeader) {
      header = parsed.data as RecordingHeader;
      headerLine = line;
      if (name !== undefined && header.name !== name)
        issues.push({ line, message: `header: name is ${header.name}, the file is ${name}.jsonl` });
      return;
    }
    const chunk = parsed.data as RecordingChunk;
    if (chunk.t < last) issues.push({ line, message: `chunk: t ${chunk.t} is before the previous chunk's ${last}` });
    last = chunk.t;
    chunks.push(chunk);
    chunkLines.push(line);
  });
  if (header === null && issues.length === 0) issues.push({ line: 1, message: 'no header line' });
  return { recording: header && issues.length === 0 ? { header, chunks } : null, issues, chunkLines, headerLine };
}
