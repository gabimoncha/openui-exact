import { expect, test } from 'bun:test';
import { program } from '../../apps/server/movie-program.ts';
import { prepare } from './prepare.ts';
import { edit } from './selection.ts';

test('a held pair has no seat controls or edit path on a phone', () => {
  const { frames, interaction } = prepare('space', program('space', 'Tomorrow', ['B4 B5']));
  expect(frames.map((frame) => frame.rows.length)).toEqual([0, 0, 4]);
  const chairs = frames[2]!.rows.flatMap((row) => row.seats);
  expect(chairs).toHaveLength(32);
  expect(chairs.filter((seat) => seat.available).map((seat) => seat.name)).toEqual(['A2', 'A3', 'D6', 'D7']);
  expect(() => edit(interaction, [], 'B4')).toThrow('Unavailable seat');
});

test('the drawing owns the selection even with an unrelated true binding', () => {
  const chunks = [...program('space', 'Tomorrow', []), '$captions = true'];
  const { interaction } = prepare('space', chunks);
  const first = edit(interaction, ['$captions'], 'B5');
  const second = edit(interaction, first.bindings, 'B4');
  expect(second.active).toEqual(['B4', 'B5']);
  expect(edit(interaction, second.bindings, 'B5').active).toEqual(['B4']);
});
