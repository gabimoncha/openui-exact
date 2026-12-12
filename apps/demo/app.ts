// The demo's data module: an openui-exact bridge per library answers every
// source, plus live mode (the replay server's gateway proxy) and the timings
// of the perf overlay.
import {
  buildMessage,
  createOpenUIBridge,
  defaultLibrary,
  defineComponent,
  extendLibrary,
  fixturesLibrary,
  streamProgram,
  type OpenUIStream,
  type OpenUIView,
} from 'openui-exact/renderer';
import { z } from 'zod';
import type { Answer, Result, Sources } from './app.contract.d.ts';

// The replay server's origin, fixed at build; `bun run dev` sets it to the port it found free.
const ORIGIN = import.meta.env.OPENUI_STREAM_ORIGIN ?? 'http://127.0.0.1:4350';
const LIVE_TOKEN = import.meta.env.OPENUI_LIVE_TOKEN ?? '';
export const grants = `net.fetch ${ORIGIN}`;
// A slow phone's turn on a long reply may pass Exact's 100 ms default; the bridge runs one chunk per turn.
export const turnBudgets = { openuiView: 400, openuiAct: 400 } as const;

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
// fixtures recording, `default-<run>` a default-library reply. Timings read
// the page's clock: the real one in a browser, Exact's frozen one under its
// driver and on native hosts, where they stay 0.
const now = () => performance.now();
// A Query or Mutation posts its arguments to `/tools/<name>` on the replay
// server; an HTTP error status fails the call.
const tools = async (tool: string, args: Record<string, unknown>): Promise<unknown> => {
  if (!tool || tool === '.' || tool === '..') throw new Error(`invalid tool name: ${tool}`);
  const response = await fetch(`${ORIGIN}/tools/${encodeURIComponent(tool)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`${tool} answered ${response.status}`);
  return response.json();
};
const fixturesBridge = createOpenUIBridge({ library: fixtures, now, tools });
const defaultBridge = createOpenUIBridge({ library: defaultLibrary, now, tools });
const bridgeOf = (message: string) => (message.startsWith('default-') ? defaultBridge : fixturesBridge);

// Each message's latest snapshot (its state goes to the model as context) and
// the time of each update that saw new text.
const views = new Map<string, OpenUIView>();
const times = new Map<string, number[]>();
const added = new Map<string, string>();
const ends = new Map<string, boolean>();

/**
 * Where the demo scrolls once an edit patch merges: the shallowest node the
 * base page lacks. A container's element id is its testId, so the demo
 * scrolls to its start; a leaf has no element id, so the demo scrolls to its
 * parent's end, where an appended leaf sits (`end`). While the patch streams,
 * `view` is the base's.
 */
function merged(view: OpenUIView, base: string): OpenUIView {
  const before = views.get(base);
  if (before && view.message !== base && !added.has(view.message)) {
    const ids = new Set(before.nodes.map((n) => n.id));
    const { nodes } = view;
    const i = nodes.findIndex((n) => !ids.has(n.id));
    const node = nodes[i];
    const leaf = node !== undefined && node.view !== 'Container';
    // Breadth-first, a node's parent comes before it, so this scan stops before it.
    const parent = leaf
      ? nodes.find((p) => p.childCount > 0 && p.childStart <= i && i < p.childStart + p.childCount)
      : node;
    added.set(view.message, parent?.testId ?? '');
    ends.set(view.message, leaf);
  }
  return view;
}

function viewed(view: OpenUIView): OpenUIView {
  const before = views.get(view.message);
  if (before !== view) {
    views.set(view.message, view);
    const { parseMs, evalMs, flattenMs, chunks } = view.perf;
    if (!before || chunks !== before.perf.chunks) {
      const list = times.get(view.message) ?? [];
      list.push(parseMs + evalMs + flattenMs);
      times.set(view.message, list);
    }
  }
  return view;
}

function percentile(sorted: number[], p: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]! : 0;
}

const ms = (n: number) => (n < 1 ? n.toFixed(2) : n.toFixed(1));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * What the demo shows about a message: the perf overlay's two lines, the live
 * model ("" without live mode), and where a merged edit patch scrolls.
 */
async function info(message: string, liveModel: Promise<string>): Promise<Result<'demoInfo'>> {
  const live = await liveModel;
  const perf = views.get(message)?.perf;
  const counts = perf
    ? `${plural(perf.chunks, 'chunk')} · ${plural(perf.nodeCount, 'node')} · created ${perf.created} · retired ${perf.retired}`
    : '';
  const sorted = [...(times.get(message) ?? [])].sort((a, b) => a - b);
  const p95 = percentile(sorted, 95);
  return {
    counts,
    timing:
      p95 > 0
        ? `parse + eval + flatten p50 ${ms(percentile(sorted, 50))} ms · p95 ${ms(p95)} ms (${plural(sorted.length, 'update')})`
        : 'parse + eval + flatten: n/a (virtual clock)',
    live,
    added: added.get(message) ?? '',
    end: ends.get(message) ?? false,
  };
}

/**
 * The conversation for `POST /live`, from the live URL app.contract builds:
 * `e` (1 asks for an edit patch), then each turn's message `m` and the user's
 * words `q`, the current turn last. A default-library reply goes back as a
 * stored message: its program, and its `$state` as context.
 */
export function buildConversation(
  path: string,
  lookup: { view(message: string): OpenUIView | undefined; program(message: string): string },
): {
  messages: { role: 'user' | 'assistant'; content: string }[];
  edit: boolean;
  message: string;
} {
  const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
  const turns = query.getAll('m');
  const words = query.getAll('q');
  const messages: { role: 'user' | 'assistant'; content: string }[] = [];
  turns.forEach((message, i) => {
    if (words[i]) messages.push({ role: 'user', content: words[i]! });
    if (i === turns.length - 1 || !message.startsWith('default-')) return;
    const view = lookup.view(message);
    const content = lookup.program(message);
    if (!view || view.streaming || view.nodes.length === 0 || !content) return;
    const state = Object.fromEntries(view.state.map((s) => [s.name, JSON.parse(s.value)]));
    messages.push({ role: 'assistant', content: buildMessage({ content, context: { state } }) });
  });
  return { messages, edit: query.get('e') === '1', message: turns.at(-1) ?? '' };
}

const conversation = (path: string) =>
  buildConversation(path, { view: (m) => views.get(m), program: (m) => defaultBridge.program(m) });

/**
 * A live reply from the replay server's proxy, read as its events arrive. Why
 * it stopped, from an `error` event, is the stream's `error`, which the
 * status line shows.
 */
function liveStream(path: string, run: number): Promise<OpenUIStream> | OpenUIStream {
  if (run === 0) return { text: '', done: false, chunks: 0, error: '' };
  const body = conversation(path);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (LIVE_TOKEN) headers['x-openui-token'] = LIVE_TOKEN;
  return streamProgram(`${ORIGIN}/live`, run, {
    method: 'POST',
    headers,
    body: JSON.stringify({ messages: body.messages, edit: body.edit }),
  });
}

/** The live model when the replay server has a gateway key, else ""; no server or an error reads as "". */
async function probeLive(): Promise<string> {
  try {
    const response = await fetch(`${ORIGIN}/live`);
    const live = response.ok ? ((await response.json()) as { available?: unknown; model?: unknown }) : {};
    return live.available === true && typeof live.model === 'string' ? live.model || 'live' : '';
  } catch {
    return '';
  }
}
// Asked once, at the first `demoInfo`: a data module may not fetch while it loads.
let live: Promise<string> | null = null;

const sources: Sources = {
  openuiView: (args) => {
    const view = viewed(bridgeOf(args[0]).view(...args));
    return args[3] ? merged(view, args[3]) : view;
  },
  openuiAct: (args) => bridgeOf(args[0]).sources.openuiAct(args),
  // A recording plays from the replay server; `/live?…` posts the conversation to its proxy.
  openuiStream: ([path, run]) =>
    path.startsWith('/live?') ? liveStream(path, run) : streamProgram(`${ORIGIN}${path}`, run),
  demoInfo: ([message]) => info(message, (live ??= probeLive())),
};
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
