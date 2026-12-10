// Field rules and values (language.md §5.4): which rule a value fails, and how
// the text a person typed becomes the JSON value a `$binding` holds. Pure: the
// runtime and the form adapters call it, and it runs on Hermes (no `URL`).
import { builtInValidators, parseRules, parseStructuredRules, type ParsedRule } from '@openuidev/lang-core';

const MAX_RULE_VALUE_LEN = 2000;
const MAX_PATTERN_LEN = 128;
const MAX_URL_LEN = 2048;

/** Rejects nested quantifiers or backreferences that can cause exponential backtracking in JS RegExp. */
const UNSAFE_REGEX = /(?:\([^)]*[+*][^)]*\)[+*?{]|\\[1-9])/;
const SCHEME = /^[a-z][a-z\d+.-]*$/i;

/** Linear, Hermes-safe check for an absolute URL (`scheme://host…` or `scheme:body`). */
function isAbsoluteUrl(value: string): boolean {
  if (value.length === 0 || value.length > MAX_URL_LEN) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return false;
  }
  const colon = value.indexOf(':');
  if (colon <= 0 || !SCHEME.test(value.slice(0, colon))) return false;
  const rest = value.slice(colon + 1);
  if (rest.startsWith('//')) {
    const after = rest.slice(2);
    const end = after.search(/[/?#]/);
    const host = end === -1 ? after : after.slice(0, end);
    return host.length > 0;
  }
  return rest.length > 0 && !rest.startsWith('/');
}

/**
 * Sanitizes a model-authored URL: allows `http:`/`https:`, plus `mailto:`/`tel:`
 * for links, or relative asset paths (`assets/…`, no `..`, no protocol-relative `//`)
 * when `allowRelativeAsset` is true. Returns `""` for unsafe schemes like `javascript:`.
 */
export function safeUrl(raw: string, { allowMailTel = false, allowRelativeAsset = false } = {}): string {
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_URL_LEN) return '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return '';
  }
  const colon = value.indexOf(':');
  if (colon === -1) {
    if (!allowRelativeAsset || value.startsWith('//') || value.startsWith('/') || value.includes('..')) return '';
    return value;
  }
  const scheme = value.slice(0, colon).toLowerCase();
  if (scheme === 'http' || scheme === 'https') return isAbsoluteUrl(value) ? value : '';
  if (allowMailTel && (scheme === 'mailto' || scheme === 'tel')) return isAbsoluteUrl(value) ? value : '';
  return '';
}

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
    isEmpty(value) || (typeof value === 'string' && isAbsoluteUrl(value)) ? undefined : 'Please enter a valid URL',
  pattern: (value, arg) => {
    if (isEmpty(value)) return undefined;
    if (typeof value !== 'string' || typeof arg !== 'string') return undefined;
    if (arg.length === 0 || arg.length > MAX_PATTERN_LEN || UNSAFE_REGEX.test(arg)) return undefined;
    if (value.length > MAX_RULE_VALUE_LEN) return 'Invalid format';
    return builtInValidators.pattern?.(value, arg);
  },
};

/** The rules as lang-core lists them: from the spec's object (`{ required: true, max: 5 }`) or a list of strings. */
export function rulesOf(rules: unknown): ParsedRule[] {
  return Array.isArray(rules) ? parseRules(rules) : parseStructuredRules(rules);
}

/** The first failed rule's message, or "" when the value passes every rule. Unknown rules pass. */
export function validate(value: unknown, rules: unknown): string {
  for (const rule of rulesOf(rules)) {
    if (!Object.hasOwn(validators, rule.type)) continue;
    const error = validators[rule.type]!(value, rule.arg);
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
