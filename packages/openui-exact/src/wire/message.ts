// The message protocol (prompt.md §7): a stored reply is the program, or
// sections each opened by a marker line `]]>openui:<kind>[?<attributes>]`.
// lang-core's `parseMessage` and `buildMessage` read and write it; these
// schemas describe its marker lines and what `parseMessage` gives back.
import { z } from 'zod';

export const MESSAGE_MARKER = ']]>openui:';

/** The section kinds the protocol defines. A reader skips any other kind. */
export const MessageFrameKind = z.enum(['content', 'context', 'end']);
export type MessageFrameKind = z.infer<typeof MessageFrameKind>;

/** A marker line, such as `]]>openui:content?lang=openui`. */
export const MessageMarker = z
  .string()
  .regex(/^\]\]>openui:(content|context|end)(\?[^\n]*)?$/)
  .describe('A marker line that opens a content, context or end section');

/** One section of a stored message. */
export const MessageFrame = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('content'), attributes: z.record(z.string(), z.string()), body: z.string() }),
  z.strictObject({ kind: z.literal('context'), body: z.string() }),
  z.strictObject({ kind: z.literal('end') }),
]);
export type MessageFrame = z.infer<typeof MessageFrame>;

/** What lang-core's `parseMessage` gives back. */
export const ParsedMessage = z.strictObject({
  content: z.string().describe('The body of the last content section, or the whole text when there is none'),
  context: z.unknown().describe('The context section: parsed JSON, else raw text; null when absent'),
  attributes: z.record(z.string(), z.string()).describe("The winning content marker's attributes"),
  end: z.boolean().describe('An end line follows the winning content section'),
});
export type ParsedMessage = z.infer<typeof ParsedMessage>;
