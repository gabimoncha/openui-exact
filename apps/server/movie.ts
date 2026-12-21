import { randomInt } from 'node:crypto';
import { booking, command, mood, type Booking } from './booking.ts';
import { sseText } from '../../packages/openui-exact/src/wire/sse.ts';
import { films, program } from './movie-program.ts';

const holdMinutes = 10;

function stream(lines: string[], signal: AbortSignal) {
  const encoder = new TextEncoder();
  let next = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next === 0) controller.enqueue(encoder.encode(':\n\n'));
      else await Bun.sleep(55);
      if (signal.aborted) return controller.close();
      const line = lines[next++];
      if (line === undefined) {
        controller.enqueue(encoder.encode(sseText({ event: 'end', data: '' })));
        controller.close();
      } else {
        controller.enqueue(encoder.encode(sseText({ event: 'message', data: { t: line + '\n' } })));
      }
    },
  });
}

function recommendation(lines: string[], part: string | null, signal: AbortSignal) {
  // Exact's native Ibex hosts can read JSON resources but cannot subscribe
  // to SSE. Send growing prefixes of the same program, never parsed views.
  if (part !== null) {
    if (!/^[012]$/.test(part)) return Response.json('invalid', { status: 400 });
    const done = part === '2';
    const end = done ? lines.length : part === '0' ? 2 : 4;
    const text = lines.slice(0, end).join('\n') + '\n';
    return Response.json({ text, done }, { headers: { 'cache-control': 'no-store' } });
  }
  return new Response(stream(lines, signal), {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
  });
}

/** One local screening per film, dated tomorrow when the demo starts. */
export function boxOffice(now = Date.now) {
  const day = new Date(now());
  day.setDate(day.getDate() + 1);
  const date = day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const holds = new Map<string, { ticket: Booking; until: number }>();
  const busy = (screen: string) =>
    Array.from(holds.values())
      .filter(({ ticket }) => ticket.screen === screen)
      .map(({ ticket }) => ticket.seats);

  // There is no await between checking a seat pair and holding it, or
  // between checking a booking's identity and committing a confirmation.
  function transact(input: unknown) {
    const request = command.safeParse(input);
    if (!request.success) return Response.json('invalid', { status: 400 });
    const action = request.data;
    if (action.action === 'hold') {
      const { title, time, screen, price } = films[action.mood];
      if (busy(screen).includes(action.seats)) return Response.json('unavailable', { status: 409 });
      let code: string;
      do code = String(randomInt(1000, 10000));
      while (holds.has(code));
      const id = crypto.randomUUID();
      const ticket = booking.parse({
        status: 'held',
        id,
        code,
        title,
        date,
        time,
        screen,
        seats: action.seats,
        total: `$${price * 2}`,
        reference: id.slice(0, 6).toUpperCase(),
        minutes: holdMinutes,
      });
      holds.set(code, { ticket, until: now() + holdMinutes * 60_000 });
      return Response.json(ticket);
    }

    const item = holds.get(action.code);
    // A code can be recycled. An old review must never confirm a new hold.
    if (!item || (action.action !== 'review' && item.ticket.id !== action.id))
      return Response.json('expired', { status: 410 });
    const { ticket } = item;
    if (ticket.status === 'confirmed') {
      // The short code no longer opens the ticket. A lost confirmation
      // response is safe to retry with the original review's full ID.
      if (action.action === 'review') return Response.json('used', { status: 409 });
    } else if (action.action === 'cancel') {
      holds.delete(ticket.code);
      return Response.json('cancelled', { status: 410 });
    } else if (action.action === 'confirm') {
      ticket.status = 'confirmed';
    }
    const minutes = ticket.status === 'held' ? Math.ceil((item.until - now()) / 60_000) : 0;
    return Response.json({ ...ticket, minutes });
  }

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const source = request.headers.get('origin');
    if (source && source !== url.origin) return new Response(null, { status: 403 });
    const input: unknown =
      request.method === 'POST' && request.headers.get('content-type')?.startsWith('application/json')
        ? await request.json().catch(() => null)
        : null;
    for (const [code, hold] of holds) {
      if (hold.ticket.status === 'held' && hold.until <= now()) holds.delete(code);
    }
    if (url.pathname === '/booking' && request.method === 'POST') return transact(input);
    if (url.pathname === '/recommend' && request.method === 'GET') {
      const film = mood.safeParse(url.searchParams.get('mood'));
      if (!film.success) return Response.json('invalid', { status: 400 });
      const lines = program(film.data, date, busy(films[film.data].screen));
      return recommendation(lines, url.searchParams.get('part'), request.signal);
    }
    return new Response(null, { status: 404 });
  };
}
