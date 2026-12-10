// Live mode: the replay server forwards a chat to an OpenAI-compatible Chat
// Completions API (Vercel AI Gateway, OpenAI, or another endpoint) with the
// default library's system prompt, and turns the streamed
// `choices[0].delta.content` into the replay server's own events
// (`data: {"t": …}`, `event: end`, `event: error`).
//
// It runs only when the server has a key, read in this order:
// `AI_GATEWAY_API_KEY` (Vercel AI Gateway), then `OPENUI_API_KEY`, then
// `OPENAI_API_KEY` when `OPENUI_LIVE=1` opts in (so an ambient shell key never
// opens `/live` on ordinary dev startup). Each has its own `_MODEL` and URL
// variable. `varlock run` loads them from .env.local (see .env.schema).
// Without one, `GET /live` answers `{"available": false}` and `POST /live`
// refuses with 404.
import { z } from 'zod';
import { defaultLibrary } from '../../packages/openui-exact/src/library/default.ts';
import { generatePrompt } from '../../packages/openui-exact/src/library/library.ts';
import { sseText, type SseEvent } from '../../packages/openui-exact/src/wire/sse.ts';

export const GATEWAY_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';
/** A model on the gateway's free tier, as `provider/model`; `AI_GATEWAY_MODEL` picks another. */
export const DEFAULT_MODEL = 'google/gemini-3-flash';
/** The base URL of an OpenAI-compatible API when `OPENUI_BASE_URL` or `OPENAI_BASE_URL` names none. */
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
/** The model for `OPENUI_API_KEY` or `OPENAI_API_KEY` when `OPENUI_MODEL` or `OPENAI_MODEL` names none. */
export const OPENAI_DEFAULT_MODEL = 'gpt-5-mini';

/** `gateway` is true for Vercel AI Gateway, whose refusals have their own hints. */
export type LiveConfig = { key: string; model: string; url: string; gateway?: boolean };

/** The Chat Completions URL under an API's base URL. */
const completions = (base: string) => `${base.replace(/\/+$/, '')}/chat/completions`;

const isTruthy = (v: string | undefined) => /^(1|true|yes)$/i.test(v?.trim() ?? '');
const isFalsy = (v: string | undefined) => /^(0|false|no)$/i.test(v?.trim() ?? '');

/**
 * The live settings from the environment, or null without a key.
 * `AI_GATEWAY_URL` is for tests; `OPENUI_BASE_URL` and `OPENAI_BASE_URL` are
 * base URLs, such as `https://api.openai.com/v1`. `OPENAI_API_KEY` requires
 * `OPENUI_LIVE=1` so an inherited shell key never enables `/live` silently.
 */
export function liveConfig(env: Record<string, string | undefined> = process.env): LiveConfig | null {
  if (isFalsy(env.OPENUI_LIVE)) return null;
  const gatewayKey = env.AI_GATEWAY_API_KEY?.trim();
  if (gatewayKey) {
    return {
      key: gatewayKey,
      model: env.AI_GATEWAY_MODEL?.trim() || DEFAULT_MODEL,
      url: env.AI_GATEWAY_URL || GATEWAY_URL,
      gateway: true,
    };
  }
  const prefixes = isTruthy(env.OPENUI_LIVE) ? ['OPENUI', 'OPENAI'] : ['OPENUI'];
  for (const prefix of prefixes) {
    const key = env[`${prefix}_API_KEY`]?.trim();
    if (!key) continue;
    return {
      key,
      model: env[`${prefix}_MODEL`]?.trim() || OPENAI_DEFAULT_MODEL,
      url: completions(env[`${prefix}_BASE_URL`]?.trim() || OPENAI_BASE_URL),
      gateway: false,
    };
  }
  return null;
}

/** `GET /live`: whether live mode works, and its model. */
export const LiveInfo = z.strictObject({ available: z.boolean(), model: z.string() });
export type LiveInfo = z.infer<typeof LiveInfo>;

const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 64_000;
const MAX_UPSTREAM_LINE_CHARS = 256 * 1024;
const LIVE_TIMEOUT_MS = 120_000;

/**
 * `POST /live`: the conversation so far, oldest first, ending with the user's
 * turn. An assistant turn is a stored message (prompt.md §7): its program, and
 * a context section with its state. `edit` asks for an edit patch over the
 * last assistant turn (the edit-mode system prompt).
 */
export const LiveRequest = z.strictObject({
  messages: z
    .array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string().max(MAX_MESSAGE_CHARS) }))
    .min(1)
    .max(MAX_MESSAGES)
    .refine((m) => m.at(-1)?.role === 'user', 'the last message is the user turn'),
  edit: z.boolean(),
});
export type LiveRequest = z.infer<typeof LiveRequest>;

const encoder = new TextEncoder();
const event = (e: SseEvent) => encoder.encode(sseText(e));

/** Fixed, safe refusal message shown to the client without echoing raw upstream text. */
function refusal(status: number, gateway: boolean): string {
  const who = gateway ? 'the gateway' : 'the API';
  return status === 401
    ? `${gateway ? 'the gateway key' : 'the API key'} is missing or wrong`
    : status === 403
      ? gateway
        ? 'the gateway refused the request (a free-tier team needs a card on file, and the model must be on the free tier)'
        : 'the API refused the request'
      : status === 429
        ? `${who} is rate limiting; try again in a minute`
        : `${who} answered ${status}`;
}

/** Parses one upstream SSE line, emitting its delta and returning true on `[DONE]`. */
function consumeUpstreamLine(line: string, gateway: boolean, send: (bytes: Uint8Array) => void): boolean {
  const data = /^data:\s?(.*)$/.exec(line.trimEnd())?.[1];
  if (data === undefined || data.trim() === '') return false;
  if (data.trim() === '[DONE]') return true;
  const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string | null } }[]; error?: unknown };
  if (chunk.error) throw new Error(`${gateway ? 'the gateway' : 'the API'} stopped the stream`);
  const t = chunk.choices?.[0]?.delta?.content;
  if (t) send(event({ event: 'message', data: { t } }));
  return false;
}

/**
 * Streams one live reply as the replay server's events. The request stops
 * when `signal` aborts (the client left), the reader cancels the body, or the
 * upstream timeout fires.
 */
export async function liveReply(config: LiveConfig, request: LiveRequest, signal?: AbortSignal): Promise<Response> {
  const system = generatePrompt(defaultLibrary, request.edit ? { editMode: true } : {});
  const gateway = config.gateway ?? true;
  const cancelled = new AbortController();
  const timeout = AbortSignal.timeout(LIVE_TIMEOUT_MS);
  const stop = signal
    ? AbortSignal.any([signal, cancelled.signal, timeout])
    : AbortSignal.any([cancelled.signal, timeout]);
  let open = true;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (bytes: Uint8Array) => {
        if (open) controller.enqueue(bytes);
      };
      send(encoder.encode(':\n\n'));
      try {
        const upstream = await fetch(config.url, {
          method: 'POST',
          headers: { authorization: `Bearer ${config.key}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: config.model,
            messages: [{ role: 'system', content: system }, ...request.messages],
            max_tokens: 4096,
            stream: true,
          }),
          signal: stop,
        });
        if (!upstream.ok || !upstream.body) {
          await upstream.body?.cancel().catch(() => {});
          const message = refusal(upstream.status, gateway);
          console.error(`[live] upstream HTTP ${upstream.status} (${config.model})`);
          send(event({ event: 'error', data: { message } }));
          return;
        }
        const decoder = new TextDecoder();
        let buffer = '';
        let ended = false;
        // OpenAI's stream: `data: <chunk JSON>` lines, then `data: [DONE]`.
        for await (const bytes of upstream.body) {
          if (!open) break;
          buffer += decoder.decode(bytes, { stream: true });
          if (buffer.length > MAX_UPSTREAM_LINE_CHARS) {
            throw new Error('upstream SSE frame exceeded size limit');
          }
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (consumeUpstreamLine(line, gateway, send)) {
              ended = true;
              break;
            }
          }
          if (ended) break;
        }
        if (open && !ended) {
          buffer += decoder.decode();
          for (const line of buffer.split('\n')) {
            if (consumeUpstreamLine(line, gateway, send)) {
              ended = true;
              break;
            }
          }
        }
        if (ended) send(event({ event: 'end', data: '' }));
        else send(event({ event: 'error', data: { message: 'the model stream ended early' } }));
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        if (open && !stop.aborted) console.error(`[live] stream error (${config.model}): ${err.name}`);
        const clientMessage = `${gateway ? 'the gateway' : 'the API'} stream failed`;
        send(event({ event: 'error', data: { message: clientMessage } }));
      } finally {
        if (open) {
          open = false;
          controller.close();
        }
      }
    },
    // The reader left: stop reading upstream and write nothing more.
    cancel() {
      open = false;
      cancelled.abort();
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });
}
