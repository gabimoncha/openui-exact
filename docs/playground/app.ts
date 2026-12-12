import { createOpenUIBridge, defaultLibrary } from 'openui-exact/renderer';
import type { Answer, Sources } from './app.contract.d.ts';
import recordings from './recordings';

export const grants = '';
export const turnBudgets = { playback: 400, openuiAct: 400 } as const;
const bridge = createOpenUIBridge({ library: defaultLibrary, now: () => performance.now() });
let previous = '';

const sources: Sources = {
  openuiAct: bridge.sources.openuiAct,
  playback: ([name, run, step]) => {
    const message = `${name}-${run}`;
    if (previous && previous !== message) bridge.forget(previous);
    previous = message;
    const { prompt, chunks } = recordings[name]!;
    const count = Math.min(step, chunks.length);
    const program = chunks.slice(0, count).join('');
    return { prompt, program, count, ui: bridge.view(message, program, count === chunks.length) };
  },
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
