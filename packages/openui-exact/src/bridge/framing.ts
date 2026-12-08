// An incremental reader of the message protocol (prompt.md §7): it strips the
// `]]>openui:` marker lines from a growing reply and keeps only the program.
// Each call reads only the lines that completed since the last one.
//
// - Text before the first marker is the program, until a `content` marker
//   starts one; the last `content` section wins.
// - `context`, `end` and unknown kinds open sections that are not the program.
// - While streaming, a last line that is or may become a marker is held back,
//   so the program never shows a marker and never shrinks when one arrives.

const MARKER = ']]>openui:';

export class Framer {
  /** The raw text read so far, up to the end of its last complete line. */
  private read = '';
  private section: 'program' | 'other' = 'program';
  private program = '';
  ended = false;

  /** The program in `raw`, which extends the raw text of the previous call. */
  push(raw: string, streaming: boolean): string {
    if (!raw.startsWith(this.read)) this.reset();
    const lastLine = raw.lastIndexOf('\n') + 1;
    if (lastLine > this.read.length) {
      for (const line of raw.slice(this.read.length, lastLine - 1).split('\n')) this.line(line);
      this.read = raw.slice(0, lastLine);
    }
    const tail = raw.slice(lastLine);
    if (this.section === 'other') return this.program;
    const marker = tail.startsWith(MARKER) || (streaming && MARKER.startsWith(tail) && tail !== '');
    return marker ? this.program : this.program + tail;
  }

  private line(line: string): void {
    if (!line.startsWith(MARKER)) {
      if (this.section === 'program') this.program += `${line}\n`;
      return;
    }
    const kind = line.slice(MARKER.length).split('?')[0]?.trim();
    if (kind === 'content') {
      this.program = '';
      this.section = 'program';
    } else {
      this.section = 'other';
      if (kind === 'end') this.ended = true;
    }
  }

  private reset(): void {
    this.read = '';
    this.section = 'program';
    this.program = '';
    this.ended = false;
  }
}
