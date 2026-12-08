// The wire and file formats around the renderer, as zod schemas: the SSE
// events of a stream, the replay server's list of streams, the message
// protocol, recorded streams and LibrarySpec files. `wireJsonSchemas()` gives
// each as JSON Schema, for tools outside TypeScript.
import { z } from 'zod';
import { LibrarySpecSchema } from './library-spec.ts';
import { MessageFrame, MessageMarker, ParsedMessage } from './message.ts';
import { RecordingChunk, RecordingHeader } from './recording.ts';
import { SseChunk, SseError, SseEvent } from './sse.ts';

export * from './library-spec.ts';
export * from './message.ts';
export * from './recording.ts';
export * from './sse.ts';

/** `GET /streams` on the replay server: the recordings' names, sorted. */
export const StreamList = z.array(z.string().regex(/^[\w-]+$/)).describe('The names of the recorded streams');
export type StreamList = z.infer<typeof StreamList>;

/** Every wire schema as JSON Schema (draft 2020-12), by name. */
export function wireJsonSchemas(): Record<string, unknown> {
  const schemas = {
    SseChunk,
    SseError,
    SseEvent,
    StreamList,
    MessageMarker,
    MessageFrame,
    ParsedMessage,
    RecordingHeader,
    RecordingChunk,
    LibrarySpec: LibrarySpecSchema,
  };
  return Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => [name, z.toJSONSchema(schema, { unrepresentable: 'any' })]),
  );
}
