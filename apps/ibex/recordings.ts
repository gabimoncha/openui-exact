import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRecording } from '../../packages/openui-exact/src/wire/recording.ts';

export function recordings() {
  const dir = resolve(import.meta.dir, '../../fixtures/streams');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .sort()
    .map((file) => {
      const name = file.slice(0, -6);
      const { recording } = parseRecording(readFileSync(resolve(dir, file), 'utf8'), name);
      if (!recording) throw new Error('Invalid recording ' + name);
      const { header, chunks } = recording;
      const library = header.library;
      const base = typeof header.base === 'string' ? header.base : '';
      const text = chunks.map((c) => c.text).join('');
      return { name, library, base, text, chunks: chunks.map((c) => c.text) };
    });
}

// Preserve original token boundaries while coalescing for hosts that pull
// successive text prefixes over HTTP. The last part is always complete.
export function packet(show: ReturnType<typeof recordings>[number], part: number) {
  const count = show.chunks.length;
  const end = Math.min(count, Math.ceil((count * (part + 1)) / 6));
  return { library: show.library, text: show.chunks.slice(0, end).join(''), done: end === count };
}
