import type { TypeScriptSources } from './app.contract';
import { edit } from './selection';
import schedule from './schedule';

function find(mood: string) {
  const show = schedule.shows.find((entry) => entry.mood === mood);
  if (!show) throw new Error('Unknown film');
  return show;
}

export const movie: TypeScriptSources['movie'] = (mood, frame) => {
  const replies = find(mood).frames;
  return frame === 0 ? replies[0] : frame === 1 ? replies[1] : replies[2];
};

export const pick: TypeScriptSources['pick'] = (mood, bindings, tap) => {
  const show = find(mood);
  const { bindings: next, active } = edit(show.interaction, bindings, tap);
  const seats = active.join(' ');
  return {
    bindings: next,
    active,
    pair: schedule.pairs.includes(seats) ? seats : '',
    total: '$' + active.length * show.price,
  };
};
