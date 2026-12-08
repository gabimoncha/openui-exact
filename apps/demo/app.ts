// The demo's data module: the openui-exact bridge answers every source.
import { defineComponent } from '@openuidev/lang-core';
import { createOpenUIBridge, extendLibrary, fixturesLibrary, streamProgram } from 'openui-exact';
import { z } from 'zod';
import type { Answer, Sources } from './app.contract.d.ts';

// The replay server's origin, fixed at build; `bun run dev` sets it to the port it found free.
const ORIGIN = import.meta.env.OPENUI_STREAM_ORIGIN ?? 'http://127.0.0.1:4350';
export const grants = `net.fetch ${ORIGIN}`;

// The fixtures library plus one component written with zod, extended while the
// module loads as an app would: the Exact tests boot only if that works there.
const Note = defineComponent({
  name: 'Note',
  props: z.object({ text: z.string() }),
  description: 'A short aside under the content.',
  component: null,
});
const library = extendLibrary(fixturesLibrary, {
  id: 'demo',
  components: {
    add: [{ component: Note, adapter: { adapt: ({ props }) => ({ node: { label: String(props.text ?? '') } }) } }],
  },
});

const bridge = createOpenUIBridge({ library });

const sources: Sources = {
  ...bridge.sources,
  openuiStream: ([path, run]) => streamProgram(`${ORIGIN}${path}`, run),
};
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
