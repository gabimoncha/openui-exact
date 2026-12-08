// The demo's data module: the openui-exact bridge answers every source.
import { createOpenUIBridge, fixturesLibrary, streamProgram } from 'openui-exact';
import type { Answer, Sources } from './app.contract.d.ts';

// The replay server's origin, fixed at build; `bun run dev` sets it to the port it found free.
const ORIGIN = import.meta.env.OPENUI_STREAM_ORIGIN ?? 'http://127.0.0.1:4350';
export const grants = `net.fetch ${ORIGIN}`;

const bridge = createOpenUIBridge({ library: fixturesLibrary });

const sources: Sources = {
  ...bridge.sources,
  openuiStream: ([path, run]) => streamProgram(`${ORIGIN}${path}`, run),
};
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
