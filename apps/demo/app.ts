// The demo's data module: an openui-exact bridge per library answers every source.
import { defineComponent } from '@openuidev/lang-core';
import { createOpenUIBridge, defaultLibrary, extendLibrary, fixturesLibrary, streamProgram } from 'openui-exact';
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
const fixtures = extendLibrary(fixturesLibrary, {
  id: 'demo',
  components: {
    add: [{ component: Note, adapter: { adapt: ({ props }) => ({ node: { label: String(props.text ?? '') } }) } }],
  },
});

// app.contract names each message `<library>-<run>`: `demo-<run>` plays a
// fixtures recording, `default-<run>` a default-library one.
const fixturesBridge = createOpenUIBridge({ library: fixtures });
const defaultBridge = createOpenUIBridge({ library: defaultLibrary });
const bridgeOf = (message: string) => (message.startsWith('default-') ? defaultBridge : fixturesBridge);

const sources: Sources = {
  openuiView: (args) => bridgeOf(args[0]).sources.openuiView(args),
  openuiAct: (args) => bridgeOf(args[0]).sources.openuiAct(args),
  // A finished reply kept on screen: its program as the bridge holds it, ended.
  openuiLast: ([message]) => bridgeOf(message).view(message, bridgeOf(message).program(message), true),
  openuiStream: ([path, run]) => streamProgram(`${ORIGIN}${path}`, run),
};
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
