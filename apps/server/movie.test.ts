import { expect, test } from 'bun:test';
import { createOpenUIBridge, defaultLibrary } from '../../packages/openui-exact/src/index.ts';
import { readSseEvent } from '../../packages/openui-exact/src/wire/sse.ts';
import { booking, pairs } from './booking.ts';
import { boxOffice } from './movie.ts';
import { films, program } from './movie-program.ts';

function cinema() {
  const origin = 'http://127.0.0.1:4360';
  let now = Date.now();
  const request = boxOffice(() => now);
  const post = (body: unknown, source = origin) =>
    request(
      new Request(origin + '/booking', {
        method: 'POST',
        headers: { origin: source, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  const hold = (seats: string, film = 'space') => post({ action: 'hold', mood: film, seats });
  const show = () => request(new Request(origin + '/recommend?mood=space'));
  const part = (index: number) => request(new Request(origin + '/recommend?mood=space&part=' + index));
  return {
    part,
    post,
    hold,
    show,
    advance: (minutes: number) => {
      now += minutes * 60_000;
    },
  };
}

test('native pulls follow current inventory, including held seats and sold-out shows', async () => {
  const { part, hold } = cinema();
  expect((await part(3)).status).toBe(400);
  const read = async () => (await (await part(2)).json()) as { text: string };
  expect((await read()).text).toContain('seatB4 =');
  await hold('B4 B5');
  expect((await read()).text).not.toContain('seatB4 =');
  await hold('A2 A3');
  await hold('D6 D7');
  expect((await read()).text).toContain('No pairs left');
});

test('the actual SSE recommendation draws incrementally and a remote selection survives the handoff', async () => {
  const { post, show, hold, advance, part } = cinema();
  const response = await show();
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
  let source = '';
  let done = false;
  const view = () => bridge.view('show', source, done);
  let disabled = false;
  for (const frame of (await response.text()).split('\n\n')) {
    if (!frame || frame.startsWith(':')) continue;
    const event = readSseEvent(/^event: (.+)/m.exec(frame)?.[1] ?? 'message', /^data: (.*)/m.exec(frame)![1]!);
    if (event.event === 'message') source += event.data.t;
    if (event.event === 'end') done = true;
    const ui = view();
    expect(ui.errors).toEqual([]);
    if (!done && ui.svg.length) {
      expect(ui.nodes.find((n) => n.id === 'root/plan')?.disabled).toBe(true);
      disabled = true;
    }
  }
  expect(disabled && done).toBe(true);
  for (const index of [0, 1, 2]) {
    const text =
      index === 2
        ? source
        : source
            .split('\n')
            .slice(0, index === 0 ? 2 : 4)
            .join('\n') + '\n';
    expect(await (await part(index)).json()).toEqual({ text, done: index === 2 });
  }
  expect(view().nodes[1]?.label).toBe('Echo Nine');
  for (const seat of ['B4', 'B5', 'A2']) expect((await bridge.act('show', 'root/plan', 'edit', seat)).ok).toBe(true);
  expect(view().svg[0]?.active).toEqual(['B4', 'B5']);
  const seats = view()
    .state.filter((s) => s.value === 'true')
    .map((s) => s.name.slice(1))
    .join(' ');
  const tv = booking.parse(await (await hold(seats)).json());
  expect(tv).toMatchObject({ title: 'Echo Nine', seats: 'B4 B5', total: '$48', status: 'held' });
  const review = { action: 'review', code: tv.code };
  expect(await (await post(review)).json()).toEqual(tv);
  const confirm = { action: 'confirm', code: tv.code, id: tv.id };
  const pass = { ...tv, status: 'confirmed', minutes: 0 };
  expect(await (await post(confirm)).json()).toEqual(pass);
  advance(15);
  expect(await (await post(confirm)).json()).toEqual(pass);
  expect(await (await post({ ...confirm, action: 'status' })).json()).toEqual(pass);
  expect(await (await post({ ...confirm, action: 'cancel' })).json()).toEqual(pass);
  expect((await post(review)).status).toBe(409);
  expect((await hold(seats)).status).toBe(409);
});

test('one pair, one hold per showing, even if two screens ask together', async () => {
  const { post, hold, advance } = cinema();
  const both = await Promise.all([hold('A2 A3'), hold('A2 A3')]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  const { code, id } = booking.parse(await both.find((r) => r.ok)!.json());
  expect((await hold('A2 A3', 'comedy')).status).toBe(200);
  expect((await post({ action: 'confirm', code, id: crypto.randomUUID() })).status).toBe(410);
  advance(9);
  expect(await (await post({ action: 'status', code, id })).json()).toMatchObject({ minutes: 1 });
  advance(1);
  expect((await post({ action: 'confirm', code, id })).status).toBe(410);
  const fresh = booking.parse(await (await hold('A2 A3')).json());
  expect(await (await post({ action: 'cancel', code: fresh.code, id: fresh.id })).json()).toBe('cancelled');
  expect((await hold('A2 A3')).status).toBe(200);
});

test('only valid adjacent seats can be reserved and the box office owns the price', async () => {
  const { post, hold } = cinema();
  for (const seats of ['A2', 'A2 B4', 'D6 D6', 'A1 A2', 'B4 B5 A3']) expect((await hold(seats)).status).toBe(400);
  const body = { action: 'hold', seats: 'B4 B5', mood: 'comedy' };
  expect((await post({ ...body, total: '$0' })).status).toBe(400);
  expect((await post(body, 'https://other.example')).status).toBe(403);
  expect(await (await post(body)).json()).toMatchObject({ title: 'Plus Two', total: '$36', screen: 'Screen 2' });
});

test('held seats disappear from the drawing and controls, including when a screening sells out', () => {
  for (const mood of Object.keys(films) as (keyof typeof films)[]) {
    for (let mask = 0; mask < 8; mask++) {
      const busy = pairs.filter((_, i) => mask & (1 << i));
      const available = pairs.filter((p) => !busy.includes(p)).flatMap((p) => p.split(' '));
      const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
      const ui = bridge.view('test', program(mood, 'Mon, 14 Dec', busy).join('\n'), true);
      expect(ui.errors).toEqual([]);
      expect(ui.nodes[1]?.label).toBe(films[mood].title);
      expect(ui.svg[0]?.parts.slice(1) ?? []).toEqual(available);
      if (!available.length) expect(ui.nodes.at(-1)?.label).toContain('No pairs left');
    }
  }
});
