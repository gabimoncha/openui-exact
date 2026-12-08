// The demo's data module: the openui-exact bridge answers every source.
import { createOpenUIBridge, fixturesLibrary } from 'openui-exact';
import type { Answer, Sources } from './app.contract.d.ts';

export const grants = 'net.fetch http://127.0.0.1:4350';

const bridge = createOpenUIBridge({ library: fixturesLibrary });

const sources: Sources = { ...bridge.sources };
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
