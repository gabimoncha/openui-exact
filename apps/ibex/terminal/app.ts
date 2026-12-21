// The terminal app's TypeScript: the recorded replies, which terminal()
// writes beside this file as shows.ts, and the portable Ibex renderer.
// The terminal host has no loopback HTTP: only the transport differs from
// apps/ibex. Ibex still receives raw OpenUI Lang, prefix by prefix.
import { renderOpenUI, type Reply } from '../../../packages/openui-exact-ibex/runtime.ts';
import { recordings } from '../recordings.ts';

const shows = recordings();

export const grants = `clock
crypto.random`;

type Packet = { library: string; text: string; done: boolean };

export function catalog(): { name: string; library: string }[] {
  return shows.map((s) => ({ name: s.name, library: s.library }));
}

// Six coalesced parts that keep the recording's token boundaries, as the
// replay server sends them. The last part is always complete.
export function program(name: string, _run: number, part: number): Packet {
  const show = shows.find((s) => s.name === name);
  if (!show) throw new Error('Unknown reply');
  const count = show.chunks.length;
  const end = Math.min(count, Math.ceil((count * (part + 1)) / 6));
  return { library: show.library, text: show.chunks.slice(0, end).join(''), done: end === count };
}

export function openui(
  library: string,
  message: string,
  text: string,
  done: boolean,
  base: string,
  checkpoint: string,
  node: string,
  kind: string,
  value: string,
): Promise<Reply> {
  return renderOpenUI(library, message, text, done, base, checkpoint, node, kind, value);
}
