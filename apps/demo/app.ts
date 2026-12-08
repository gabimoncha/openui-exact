// The demo's data module: an openui-exact bridge per library answers every
// source, plus live mode (the replay server's gateway proxy) and the timings
// of the perf overlay.
import { defineComponent } from '@openuidev/lang-core';
import {
  buildMessage,
  createOpenUIBridge,
  defaultLibrary,
  extendLibrary,
  fixturesLibrary,
  streamProgram,
  type OpenUIView,
} from 'openui-exact';
import { z } from 'zod';
import type { Answer, Result, Sources } from './app.contract.d.ts';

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
// fixtures recording, `default-<run>` a default-library reply. Timings read
// the page's clock: the real one in a browser, Exact's frozen one under its
// driver and on native hosts, where they stay 0.
const now = () => performance.now();
const fixturesBridge = createOpenUIBridge({ library: fixtures, now });
const defaultBridge = createOpenUIBridge({ library: defaultLibrary, now });
const bridgeOf = (message: string) => (message.startsWith('default-') ? defaultBridge : fixturesBridge);

// Each message's latest snapshot (its state goes to the model as context) and
// the time of each update that saw new text.
const views = new Map<string, OpenUIView>();
const times = new Map<string, number[]>();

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

/** The perf overlay's two lines for a message. */
function timing(message: string): Result<'demoTiming'> {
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
  };
}

/**
 * The conversation for `POST /live`, from the live URL app.contract builds:
 * `e` (1 asks for an edit patch), then each turn's message `m` and the user's
 * words `q`, the current turn last. A default-library reply goes back as a
 * stored message: its program, and its `$state` as context.
 */
function conversation(path: string): { messages: { role: 'user' | 'assistant'; content: string }[]; edit: boolean } {
  const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
  const turns = query.getAll('m');
  const words = query.getAll('q');
  const messages: { role: 'user' | 'assistant'; content: string }[] = [];
  turns.forEach((message, i) => {
    if (words[i]) messages.push({ role: 'user', content: words[i]! });
    if (i === turns.length - 1 || !message.startsWith('default-')) return;
    const content = defaultBridge.program(message);
    if (!content) return;
    const state = Object.fromEntries((views.get(message)?.state ?? []).map((s) => [s.name, JSON.parse(s.value)]));
    messages.push({ role: 'assistant', content: buildMessage({ content, context: { state } }) });
  });
  return { messages, edit: query.get('e') === '1' };
}

/** A live reply from the replay server's gateway proxy, read as its events arrive. */
function liveStream(path: string, run: number): Promise<Result<'liveStream'>> | Result<'liveStream'> {
  const empty = { text: '', done: false, chunks: 0, error: '' };
  if (run === 0) return empty;
  const state = { ...empty };
  return fetch(`${ORIGIN}/live?run=${run}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(conversation(path)),
    exactStream(event: { type: string; data: string }) {
      if (event.type === 'end') state.done = true;
      else if (event.type === 'error') {
        state.done = true;
        state.error = (JSON.parse(event.data) as { message: string }).message;
      } else if (event.type === 'message' && event.data !== '') {
        state.text += (JSON.parse(event.data) as { t: string }).t;
        state.chunks += 1;
      }
      return { ...state };
    },
  } as RequestInit) as unknown as Promise<Result<'liveStream'>>;
}

/** Whether the replay server has a gateway key; no server or an error reads as no live mode. */
async function demoLive(): Promise<Result<'demoLive'>> {
  try {
    const response = await fetch(`${ORIGIN}/live`);
    if (!response.ok) return { available: false, model: '' };
    const info = (await response.json()) as { available?: unknown; model?: unknown };
    return { available: info.available === true, model: typeof info.model === 'string' ? info.model : '' };
  } catch {
    return { available: false, model: '' };
  }
}

const sources: Sources = {
  openuiView: (args) => viewed(bridgeOf(args[0]).view(...args)),
  openuiAct: (args) => bridgeOf(args[0]).sources.openuiAct(args),
  openuiStream: ([path, run]) => streamProgram(`${ORIGIN}${path}`, run),
  liveStream: ([path, run]) => liveStream(path, run),
  demoLive: () => demoLive(),
  demoTiming: ([message]) => timing(message),
};
export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
