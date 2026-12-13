// The two apps and the local box office share the same small wire format.
import { z } from 'zod';

export const mood = z.enum(['space', 'comedy', 'mystery']);
export const pairs = ['B4 B5', 'A2 A3', 'D6 D7'] as const;
const code = z.string().regex(/^[0-9]{4}$/);
const id = z.uuid();
export const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('hold'), mood, seats: z.enum(pairs) }),
  z.strictObject({ action: z.literal('review'), code }),
  z.strictObject({ action: z.enum(['confirm', 'cancel', 'status']), code, id }),
]);

export const booking = z.strictObject({
  status: z.enum(['held', 'confirmed']),
  id,
  code,
  title: z.string().min(1).max(40),
  date: z.string().min(1).max(24),
  time: z.string().min(1).max(12),
  screen: z.string().regex(/^Screen [1-9]$/),
  seats: z.enum(pairs),
  total: z.string().regex(/^\$\d{1,3}$/),
  reference: z.string().regex(/^[A-F0-9]{6}$/),
  minutes: z.int().min(0).max(10),
});
export type Booking = z.infer<typeof booking>;
const messages = {
  unavailable: 'Someone else took those seats. Pick another pair.',
  expired: 'That code has expired. Start again on the TV.',
  invalid: 'Check the four digits on your TV and try again.',
  used: 'That code has already been used. Start again on the TV.',
  cancelled: '',
  offline: 'Can’t reach the box office. Check the connection and try again.',
};

function failure(status: keyof typeof messages) {
  return {
    status,
    error: messages[status],
    id: '',
    code: '',
    title: '',
    date: '',
    time: '',
    screen: '',
    seats: '',
    total: '',
    reference: '',
    minutes: 0,
  };
}

export async function requestBooking(origin: string, body: unknown) {
  const parsed = command.safeParse(body);
  if (!parsed.success) return failure('invalid');
  try {
    const response = await fetch(`${origin}/booking`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(parsed.data),
    });
    const data: unknown = await response.json();
    if (response.ok) return { ...booking.parse(data), error: '' };
    const reason = z.enum(['unavailable', 'expired', 'invalid', 'used', 'cancelled']).parse(data);
    return failure(reason);
  } catch {
    return failure('offline');
  }
}
