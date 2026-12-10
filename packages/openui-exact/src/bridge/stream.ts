// Server-sent event streaming for OpenUI Lang through Exact's `exactStream`.
// Uses only Hermes-safe local types (no WebWorker / DOM globals).
import type { OpenUIStream } from '../schema.ts';

/**
 * An event `exactStream` hands its mapper. The host ends every stream with an
 * `error` event that carries a `kind` (`Network` when the connection closed);
 * a server's own `event: error` has none.
 */
export type StreamEvent = { type: string; data: string; kind?: string; message?: string };

/** Request options passed through to Exact's host `fetch`. */
export type StreamInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

/**
 * Why a stream stopped before its `end` event, from the host's closing `error`
 * event, or "" for any other event.
 */
export function interrupted(event: StreamEvent): string {
  return event.type === 'error' && event.kind !== undefined ? 'interrupted' : '';
}

type ExactStreamFetch = (
  url: string,
  init: StreamInit & { exactStream: (event: StreamEvent) => OpenUIStream },
) => Promise<OpenUIStream>;

/**
 * Reads an OpenUI Lang stream as server-sent events through Exact's
 * `exactStream`, folding each `data` event's `t` field into the text. An `end`
 * event ends it; a server's `error` event, malformed frame, or a connection
 * that closes before `end`, leaves it not done, with `error` saying why.
 * `run` 0 asks for nothing.
 */
export function streamProgram(url: string, run: number, init?: StreamInit): Promise<OpenUIStream> | OpenUIStream {
  if (run === 0) return { text: '', done: false, chunks: 0, error: '' };
  const state: OpenUIStream = { text: '', done: false, chunks: 0, error: '' };
  const at = url.includes('?') ? '&' : '?';
  const hostFetch = (globalThis as unknown as { fetch: ExactStreamFetch }).fetch;
  return hostFetch(`${url}${at}run=${run}`, {
    ...init,
    exactStream: (event: StreamEvent) => foldStreamEvent(state, event),
  });
}

/** A server `error` event's reason: its data's `message`, the raw data when that is not JSON, or "interrupted". */
function serverError(data: string): string {
  try {
    const message = (JSON.parse(data) as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message !== '' ? message : 'interrupted';
  } catch {
    return data.trim() || 'interrupted';
  }
}

/** Maximum accumulated program text length (2 MiB) accepted from one SSE stream. */
const MAX_STREAM_CHARS = 2 * 1024 * 1024;

/**
 * Folds one `exactStream` event of an OpenUI Lang SSE stream into `state`, and
 * returns a copy: `message` events add text, `end` sets `done`, and a server's
 * `error` event, a malformed `message` frame, an oversized stream, or the
 * host's closing error sets `error`.
 */
export function foldStreamEvent(state: OpenUIStream, event: StreamEvent): OpenUIStream {
  if (state.done || state.error !== '') return { ...state };
  const cut = interrupted(event);
  if (cut !== '') state.error = cut;
  else if (event.type === 'end') state.done = true;
  else if (event.type === 'error') state.error = serverError(event.data);
  else if (event.type === 'message' && event.data !== '') {
    try {
      const parsed = JSON.parse(event.data) as { t?: unknown } | null;
      if (typeof parsed?.t !== 'string') {
        state.error = 'malformed stream event';
      } else if (state.text.length + parsed.t.length > MAX_STREAM_CHARS) {
        state.error = 'stream exceeded size limit';
      } else {
        state.text += parsed.t;
        state.chunks += 1;
      }
    } catch {
      state.error = 'malformed stream event';
    }
  }
  return { ...state };
}
