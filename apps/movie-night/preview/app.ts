import { createOpenUIBridge, defaultLibrary } from 'openui-exact/renderer';
import type { Answer, Sources } from './app.contract.d.ts';
import schedule from './shows';

// Pages builds the same programs the box office streams, with every pair
// available. An individual preview never contacts the local server.
export const grants = '';
export const turnBudgets = { playback: 400, openuiAct: 400 } as const;
const bridge = createOpenUIBridge({ library: defaultLibrary });
let previous = '';

const sources: Sources = {
  openuiAct: bridge.sources.openuiAct,
  playback: ([mood, run, step]) => {
    const message = `show-${run}`;
    if (previous && previous !== message) bridge.forget(previous);
    previous = message;
    const show = schedule.shows.find((s) => s.mood === mood) ?? schedule.shows[0]!;
    const { chunks, title, date, screen, time, total } = show;
    const text = chunks.slice(0, step).join('\n');
    return { title, date, screen, time, total, ui: bridge.view(message, text, step >= chunks.length) };
  },
  issue: ([seats]) => {
    if (!schedule.pairs.includes(seats)) throw new Error('Choose an available pair.');
    return { reference: crypto.randomUUID().slice(0, 6).toUpperCase() };
  },
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
