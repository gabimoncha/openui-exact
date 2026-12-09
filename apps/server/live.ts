// Live mode: the replay server forwards a chat to Vercel AI Gateway's
// OpenAI-compatible Chat Completions API with the default library's system
// prompt, and turns the streamed `choices[0].delta.content` into the replay
// server's own events (`data: {"t": …}`, `event: end`, `event: error`).
//
// It runs only when the server has a gateway key (`AI_GATEWAY_API_KEY`, which
// `varlock run` loads from .env.local; see .env.schema). Without one,
// `GET /live` answers `{"available": false}` and `POST /live` refuses with 404.
import { z } from 'zod';
import { defaultLibrary } from '../../packages/openui-exact/src/library/default.ts';
import { generatePrompt } from '../../packages/openui-exact/src/library/library.ts';
import { sseText, type SseEvent } from '../../packages/openui-exact/src/wire/sse.ts';

export const GATEWAY_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';
/** A model on the gateway's free tier, as `provider/model`; `AI_GATEWAY_MODEL` picks another. */
export const DEFAULT_MODEL = 'google/gemini-3-flash';

export type LiveConfig = { key: string; model: string; url: string };

/** The live settings from the environment, or null without a key. `AI_GATEWAY_URL` is for tests. */
export function liveConfig(env: Record<string, string | undefined> = process.env): LiveConfig | null {
  const key = env.AI_GATEWAY_API_KEY?.trim();
  if (!key) return null;
  return { key, model: env.AI_GATEWAY_MODEL?.trim() || DEFAULT_MODEL, url: env.AI_GATEWAY_URL || GATEWAY_URL };
}

/** `GET /live`: whether live mode works, and its model. */
export const LiveInfo = z.strictObject({ available: z.boolean(), model: z.string() });
export type LiveInfo = z.infer<typeof LiveInfo>;

/**
 * `POST /live`: the conversation so far, oldest first, ending with the user's
 * turn. An assistant turn is a stored message (prompt.md §7): its program, and
 * a context section with its state. `edit` asks for an edit patch over the
 * last assistant turn (the edit-mode system prompt).
 */
export const LiveRequest = z.strictObject({
  messages: z
    .array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string() }))
    .min(1)
    .refine((m) => m.at(-1)?.role === 'user', 'the last message is the user turn'),
  edit: z.boolean(),
});
export type LiveRequest = z.infer<typeof LiveRequest>;

const encoder = new TextEncoder();
const event = (e: SseEvent) => encoder.encode(sseText(e));

/** Why the gateway refused, in words the demo shows. */
function refusal(status: number, body: string): string {
  const detail = /"message"\s*:\s*"([^"]{1,200})"/.exec(body)?.[1] ?? '';
  const why =
    status === 401
      ? 'the gateway key is missing or wrong'
      : status === 403
        ? 'the gateway refused the request (a free-tier team needs a card on file, and the model must be on the free tier)'
        : status === 429
          ? 'the gateway is rate limiting; try again in a minute'
          : `the gateway answered ${status}`;
  return detail ? `${why}: ${detail}` : why;
}

/** Streams one live reply as the replay server's events. */
export async function liveReply(config: LiveConfig, request: LiveRequest, signal?: AbortSignal): Promise<Response> {
  const system = generatePrompt(defaultLibrary, request.edit ? { editMode: true } : {});
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(':\n\n'));
      try {
        const upstream = await fetch(config.url, {
          method: 'POST',
          headers: { authorization: `Bearer ${config.key}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: config.model,
            messages: [{ role: 'system', content: system }, ...request.messages],
            stream: true,
          }),
          signal,
        });
        if (!upstream.ok || !upstream.body) {
          const text = await upstream.text().catch(() => '');
          controller.enqueue(event({ event: 'error', data: { message: refusal(upstream.status, text) } }));
          return;
        }
        const decoder = new TextDecoder();
        let buffer = '';
        let ended = false;
        // OpenAI's stream: `data: <chunk JSON>` lines, then `data: [DONE]`.
        for await (const bytes of upstream.body) {
          buffer += decoder.decode(bytes, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const data = /^data:\s?(.*)$/.exec(line.trimEnd())?.[1];
            if (data === undefined) continue;
            if (data === '[DONE]') {
              ended = true;
              break;
            }
            const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string | null } }[]; error?: unknown };
            if (chunk.error) throw new Error(`the gateway stopped: ${JSON.stringify(chunk.error).slice(0, 200)}`);
            const t = chunk.choices?.[0]?.delta?.content;
            if (t) controller.enqueue(event({ event: 'message', data: { t } }));
          }
          if (ended) break;
        }
        if (ended) controller.enqueue(event({ event: 'end', data: '' }));
        else controller.enqueue(event({ event: 'error', data: { message: 'the model stream ended early' } }));
      } catch (error) {
        controller.enqueue(event({ event: 'error', data: { message: (error as Error).message } }));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });
}
