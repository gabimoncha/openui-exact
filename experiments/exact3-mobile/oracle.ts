import { pairs } from '../../apps/server/booking.ts';
import { films, program } from '../../apps/server/movie-program.ts';
import { createOpenUIBridge, defaultLibrary } from '../../packages/openui-exact/src/index.ts';

// Get expectations directly from the live OpenUI bridge. Test each next tap
// from every reachable state, including two seats in different rows.
export async function cases() {
  const checks = [];
  const shows = [];
  for (const mood of Object.keys(films) as (keyof typeof films)[]) {
    const lines = program(mood, 'Tomorrow', []);
    const source = lines.join('\n');
    shows.push({
      mood,
      title: films[mood].title,
      frames: [2, 4, lines.length].map((n) => lines.slice(0, n).join('\n') + '\n'),
    });
    const bridge = createOpenUIBridge({ library: defaultLibrary, verify: true });
    const read = () => bridge.view('show', source, true);
    const parts = read().svg[0]!.parts.filter(Boolean);
    const seen = new Set<string>();
    const queue: string[][] = [[]];
    for (const state of queue) {
      for (const tap of parts) {
        bridge.forget('show');
        read();
        for (const seat of [...state, tap]) {
          const ack = await bridge.act('show', 'root/plan', 'edit', seat);
          if (!ack.ok) throw new Error(`OpenUI refused ${seat}`);
        }
        const active = read().svg[0]!.active;
        const joined = active.join(' ');
        const pair = pairs.find((seats) => seats === joined) ?? '';
        checks.push({ mood, state, tap, active, pair, total: '$' + films[mood].price * active.length });
        if (joined && !seen.has(joined)) {
          seen.add(joined);
          queue.push(active);
        }
      }
    }
  }
  return {
    checks,
    shows,
    held: program('space', 'Friday', ['B4 B5']).join('\n'),
    sold: program('space', 'Friday', [...pairs]).join('\n'),
    extra: [...program('space', 'Friday', []), '$captions = true'].join('\n'),
  };
}
