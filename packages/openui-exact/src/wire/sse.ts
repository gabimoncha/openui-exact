// The replay server's and the live proxy's server-sent events, as
// `streamProgram` reads them: each chunk of program text is one default
// (`message`) event whose data is `{"t": "<text>"}`, so newlines survive SSE
// framing; an `end` event ends the stream, and an `error` event ends it with
// a reason.
import { z } from 'zod';

/** The data of a default event: one chunk of the reply's text. */
export const SseChunk = z.strictObject({ t: z.string() }).describe('One chunk of program text');
export type SseChunk = z.infer<typeof SseChunk>;

/** The data of an `error` event. */
export const SseError = z.strictObject({ message: z.string() }).describe('Why the stream stopped');
export type SseError = z.infer<typeof SseError>;

/** One event, with its data parsed from JSON. The `end` event's data is the empty string. */
export const SseEvent = z.discriminatedUnion('event', [
  z.strictObject({ event: z.literal('message'), data: SseChunk }),
  z.strictObject({ event: z.literal('end'), data: z.literal('') }),
  z.strictObject({ event: z.literal('error'), data: SseError }),
]);
export type SseEvent = z.infer<typeof SseEvent>;

/** Writes one event as SSE text. */
export function sseText(event: SseEvent): string {
  const data = JSON.stringify(event.data);
  return event.event === 'message' ? `data: ${data}\n\n` : `event: ${event.event}\ndata: ${data}\n\n`;
}

/** Reads one event's type and raw data, as `fetch`'s `exactStream` and EventSource hand them over. */
export function readSseEvent(type: string, data: string): SseEvent {
  return SseEvent.parse({ event: type, data: data === '' || data === '""' ? '' : JSON.parse(data) });
}
