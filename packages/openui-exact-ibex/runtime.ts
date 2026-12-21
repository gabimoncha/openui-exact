// Exact's native hosts retire each JS realm after one call. Carry the small
// interactive state in Contract. Never replay a previous action or emit its
// host events a second time.
import { openSession, type BridgeOptions } from '../openui-exact/src/bridge/bridge.ts';
import { terminalFrame } from '../openui-exact/src/library/adapters/drawing.ts';
import { plot } from './plot.ts';
import { findLibrary } from '../openui-exact/src/library/libraries.ts';
import type { RuntimeState } from '../openui-exact/src/runtime/runtime.ts';
import type { OpenUIAck, OpenUIView } from '../openui-exact/src/schema.ts';

type Checkpoint = {
  library: string;
  message: string;
  program: string;
  runtime: RuntimeState;
  submitted: string[];
  timers: [string, { running: boolean; early: boolean; initial?: number }][];
  motion: [string, number][];
  seq: number;
  revision: number;
};

export type Reply = { ui: OpenUIView; checkpoint: string; ack: OpenUIAck };

export function createIbexRenderer(options: Omit<BridgeOptions, 'library'> = {}) {
  return async function render(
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
    const catalog = findLibrary(library);
    if (!catalog) throw new Error('Unknown OpenUI library');
    if (!message || text.length > 2 * 1024 * 1024) throw new Error('Invalid OpenUI message');
    const pending = new Set<Promise<unknown>>();
    const provider = options.tools;
    const { bridge, session } = openSession({
      ...options,
      library: catalog,
      ...(provider
        ? {
            tools: (name: string, args: Record<string, unknown>) => {
              const task = provider(name, args);
              pending.add(task);
              const remove = () => pending.delete(task);
              void task.then(remove, remove);
              return task;
            },
          }
        : {}),
    });
    const saved: Checkpoint | null = checkpoint ? JSON.parse(checkpoint) : null;
    // A completed edit becomes the next action's standalone program.
    const continuing = !!saved && saved.message === message && base !== '' && !!kind;
    const patch = !continuing && base !== '' && base !== message;
    if (saved && (saved.library !== library || saved.message !== (patch ? base : message))) {
      throw new Error('Mismatched OpenUI checkpoint');
    }
    if (patch && !saved) throw new Error('Missing base message');
    if (saved) {
      const prior = session(saved.message);
      prior.runtime.adopt(saved.runtime);
      prior.submitted = new Set(saved.submitted);
      prior.timers = new Map(saved.timers);
      prior.revision = saved.revision;
      if (patch) bridge.view(base, saved.program, true);
    }
    const read = () => bridge.view(message, continuing ? saved.program : text, done, patch ? base : '');
    let ui = read();
    // A provider can answer locally or call a module granted by its host.
    // Wait for this call's queries, never a timer or a background realm.
    async function settle() {
      for (let turn = 0; ui.loading && turn < 64; turn++) {
        if (pending.size) await Promise.allSettled(pending);
        else await Promise.resolve();
        ui = read();
      }
      if (ui.loading) throw new Error('OpenUI queries did not settle');
    }
    if (ui.loading) await settle();
    if (saved && done && !patch && saved.motion.length) {
      const samples = new Map(saved.motion);
      ui = { ...ui, svg: ui.svg.map((row) => terminalFrame(row, samples.get(row.node) ?? 0)) };
      session(message).snapshot = ui;
    }
    const offset = saved?.seq ?? 0;
    let ack: OpenUIAck = { seq: offset, ok: true, error: '' };
    if (kind) {
      if (kind !== 'edit' && kind !== 'press') throw new Error('Unknown OpenUI action');
      ack = await bridge.act(message, node, kind, value);
      ui = read();
      if (ui.loading) await settle();
      ack = { ...ack, seq: offset + ack.seq };
    }
    if (patch && !done) return { ui: { ...ui, events: [] }, checkpoint, ack };
    const current = session(message);
    const next: Checkpoint = {
      library,
      message,
      program: bridge.program(message),
      runtime: current.runtime.exportState(),
      motion: ui.svg.filter((s) => s.updatedAt === -1).map((s) => [s.node, s.elapsedMs]),
      submitted: [...current.submitted],
      timers: [...current.timers],
      revision: ui.revision,
      seq: offset + ui.events.length,
    };
    return {
      ui: { ...ui, events: ui.events.map((e) => ({ ...e, seq: offset + e.seq })) },
      checkpoint: JSON.stringify(next),
      ack,
    };
  };
}

export const renderOpenUI = createIbexRenderer();

// The module boundary accepts scalars. Serialize only the admitted drawing
// data, never the source text, checkpoint or host actions.
export function createNativeIbexRenderer(options: Omit<BridgeOptions, 'library'> = {}) {
  const render = createIbexRenderer(options);
  return async function native(...args: Parameters<typeof renderOpenUI>) {
    const reply = await render(...args);
    const svg = reply.ui.svg.map((row) => ({ ...row, payload: JSON.stringify(row) }));
    const chart = reply.ui.chart.map((row) => ({ ...row, plot: plot(row) }));
    return { ...reply, ui: { ...reply.ui, svg, chart } };
  };
}

export const renderNativeOpenUI = createNativeIbexRenderer();
