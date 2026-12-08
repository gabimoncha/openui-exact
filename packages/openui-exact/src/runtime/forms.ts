// Field rules and values (language.md §5.4): which rule a value fails, and how
// the text a person typed becomes the JSON value a `$binding` holds. Pure: the
// runtime and the form adapters call it, and it runs on Hermes (no `URL`).
import { builtInValidators, parseRules, parseStructuredRules, type ParsedRule } from '@openuidev/lang-core';

/** An absolute URL: a scheme, then `//` and a host, or an opaque body (`mailto:a@b`). */
const ABSOLUTE_URL = /^[a-z][a-z\d+.-]*:(\/\/[^\s/?#]+[^\s]*|[^\s/][^\s]*)$/i;

const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0);

const validators: Record<string, (value: unknown, arg?: number | string) => string | undefined> = {
  ...builtInValidators,
  // lang-core's url rule needs `new URL`, which Hermes lacks.
  url: (value) =>
    isEmpty(value) || (typeof value === 'string' && ABSOLUTE_URL.test(value)) ? undefined : 'Please enter a valid URL',
};

/** The rules as lang-core lists them: from the spec's object (`{ required: true, max: 5 }`) or a list of strings. */
export function rulesOf(rules: unknown): ParsedRule[] {
  return Array.isArray(rules) ? parseRules(rules) : parseStructuredRules(rules);
}

/** The first failed rule's message, or "" when the value passes every rule. Unknown rules pass. */
export function validate(value: unknown, rules: unknown): string {
  for (const rule of rulesOf(rules)) {
    const error = validators[rule.type]?.(value, rule.arg);
    if (error) return error;
  }
  return '';
}

/** Whether the rules hold `required`. */
export const isRequired = (rules: unknown): boolean => rulesOf(rules).some((rule) => rule.type === 'required');

/** The JSON type a field's `$binding` holds. */
export type FieldType = 'string' | 'number' | 'boolean';

/** Digits grouped by commas in threes, with an optional decimal point: "12,500.5". */
const GROUPED = /^[-+]?\d{1,3}(,\d{3})+(\.\d*)?$/;
/** One decimal comma: "1,5". */
const DECIMAL_COMMA = /^[-+]?\d*,\d+$/;
/** A plain number, a trailing point allowed while it is typed: "-12.", "3.5", "1e3". */
const PLAIN = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/**
 * The value an edit writes, from the text the view sent: a checkbox holds a
 * boolean; a number field holds a number, null when emptied, and `undefined`
 * while the text is not one number yet ("-", "1e", "1,2,3"), so the binding
 * keeps its value. A comma groups digits in threes ("12,500"); otherwise one
 * comma is the decimal mark ("1,5").
 */
export function coerce(raw: string, type: FieldType): string | number | boolean | null | undefined {
  if (type === 'boolean') return raw === 'true';
  if (type !== 'number') return raw;
  const text = raw.trim();
  if (text === '') return null;
  let plain: string;
  if (GROUPED.test(text)) plain = text.replace(/,/g, '');
  else if (DECIMAL_COMMA.test(text)) plain = text.replace(',', '.');
  else if (PLAIN.test(text)) plain = text;
  else return undefined;
  const n = Number(plain);
  return Number.isFinite(n) ? n : undefined;
}

/** What a Timer's buttons and the renderer's one-second tick send as an edit. */
export type TimerCommand = 'start' | 'pause' | 'reset' | 'tick';
export const isTimerCommand = (value: string): value is TimerCommand =>
  value === 'start' || value === 'pause' || value === 'reset' || value === 'tick';

/**
 * A Timer's bound seconds and whether it runs. `initial` is what reset goes
 * back to: the bound variable's declared default.
 */
export type TimerState = { seconds: number; running: boolean; initial: number };

/**
 * The key under which the runtime keeps whether the Timer field `name` runs,
 * as a typed field value ("true" or absent), next to the field itself.
 */
export const timerRunningKey = (name: string): string => `${name}\u0001running`;

/** The Timer after a command: it counts down by one second per tick and stops at 0. */
export function timerEdit(command: TimerCommand, timer: TimerState): Pick<TimerState, 'seconds' | 'running'> {
  const seconds = Math.max(0, Math.floor(finite(timer.seconds)));
  switch (command) {
    case 'start':
      // Starting a finished timer starts it again from the top.
      return seconds > 0 ? { seconds, running: true } : { seconds: timer.initial, running: timer.initial > 0 };
    case 'pause':
      return { seconds, running: false };
    case 'reset':
      return { seconds: timer.initial, running: false };
    case 'tick': {
      if (!timer.running) return { seconds, running: false };
      const next = Math.max(0, seconds - 1);
      return { seconds: next, running: next > 0 };
    }
  }
}

/** A number for a view: finite, else `fallback`. */
export const finite = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
