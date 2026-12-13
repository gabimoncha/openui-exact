import { requestBooking } from 'openui-exact-server/booking';
import type { Answer, Sources } from './app.contract.d.ts';

const origin = import.meta.env.MOVIE_ORIGIN ?? 'http://127.0.0.1:4360';
export const grants = `net.fetch ${origin}`;
const sources: Sources = {
  review: ([code]) => requestBooking(origin, { action: 'review', code }),
  confirm: ([code, id]) => requestBooking(origin, { action: 'confirm', code, id }),
};

export const answer: Answer = (source, args, store, storage, native) => sources[source](args, store, storage, native);
