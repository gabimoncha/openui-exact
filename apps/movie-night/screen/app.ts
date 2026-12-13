import { createOpenUIBridge, defaultLibrary, streamProgram } from 'openui-exact/renderer';
import { requestBooking } from 'openui-exact-server/booking';
import type { Answer, Sources } from './app.contract.d.ts';

const origin = import.meta.env.MOVIE_ORIGIN ?? 'http://127.0.0.1:4360';
export const grants = `net.fetch ${origin}`;
export const turnBudgets = { openuiView: 400, openuiAct: 400 } as const;
const bridge = createOpenUIBridge({ library: defaultLibrary });
let previous = '';

const sources: Sources = {
  openuiStream: ([mood, run]) => streamProgram(`${origin}/recommend?mood=${encodeURIComponent(mood)}`, run),
  openuiView: (args) => {
    if (previous && previous !== args[0]) bridge.forget(previous);
    previous = args[0];
    return bridge.view(...args);
  },
  openuiAct: bridge.sources.openuiAct,
  hold: ([mood, seats]) => requestBooking(origin, { action: 'hold', mood, seats }),
  checkHold: ([action, code, id]) => requestBooking(origin, { action, code, id }),
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
