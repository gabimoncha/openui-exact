// The message protocol (prompt.md §7): strips the `]]>openui:` marker lines
// from a growing reply and keeps only the program, as lang-core's
// `parseMessage` reads it, so a reply means the same here as in every other
// OpenUI client.
//
// - Text before the first marker is the program, until a `content` marker
//   starts one; the last `content` section wins. A content marker in the middle
//   of a line starts a new line.
// - `context`, `end` and unknown kinds open sections that are not the program.
// - The line end before a marker is not part of the program.
// - While streaming, a last line that is or may become a marker is held back,
//   and so is a partial content marker at the end of a line.
import { parseMessage } from '@openuidev/lang-core';

export class Framer {
  private raw = '';
  private streaming = false;
  private program = '';

  /** The program in `raw`, the reply so far. */
  push(raw: string, streaming: boolean): string {
    if (raw !== this.raw || streaming !== this.streaming) {
      this.program = parseMessage(raw, { streaming }).content;
      this.raw = raw;
      this.streaming = streaming;
    }
    return this.program;
  }
}
