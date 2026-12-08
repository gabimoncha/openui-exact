// Catches: a field rule that needs a browser global (`URL` is missing on
// Hermes), a number field that stores "" or NaN instead of null, and a Timer
// that counts below 0, keeps running at 0, or cannot restart once finished.
import { describe, expect, test } from 'bun:test';
import { coerce, timerEdit, validate } from '../src/runtime/forms.ts';

describe('validate', () => {
  test('url passes absolute URLs without the URL global', () => {
    const saved = globalThis.URL;
    // @ts-expect-error: Hermes has no URL.
    delete globalThis.URL;
    try {
      expect(validate('https://openui.com/x', { url: true })).toBe('');
      expect(validate('mailto:a@b.co', { url: true })).toBe('');
      expect(validate('openui.com', { url: true })).not.toBe('');
      expect(validate('https:// x', { url: true })).not.toBe('');
    } finally {
      globalThis.URL = saved;
    }
  });

  test('takes rules as the spec object or as lang-core strings', () => {
    expect(validate('ab', ['minLength:3'])).toBe('Must be at least 3 characters');
    expect(validate('ab', { minLength: 3 })).toBe('Must be at least 3 characters');
    expect(validate('', null)).toBe('');
  });
});

describe('coerce', () => {
  test('a number field holds a number, null when empty, and nothing while unfinished', () => {
    expect(coerce('1,250.5', 'number')).toBe(1250.5);
    expect(coerce('', 'number')).toBeNull();
    expect(coerce('true', 'boolean')).toBe(true);
    expect(coerce('false', 'boolean')).toBe(false);
    expect(coerce('7', 'string')).toBe('7');
  });

  test('number text parses only when it means one number', () => {
    // Bug: commas were dropped, so "1,5" became 15, and "-" or "1e" emptied the binding.
    expect(coerce('1,5', 'number')).toBe(1.5);
    expect(coerce('-0,25', 'number')).toBe(-0.25);
    expect(coerce('12,500', 'number')).toBe(12500);
    expect(coerce('1.', 'number')).toBe(1);
    expect(coerce('-', 'number')).toBeUndefined();
    expect(coerce('1e', 'number')).toBeUndefined();
    expect(coerce('1,2,3', 'number')).toBeUndefined();
    expect(coerce('1.2.3', 'number')).toBeUndefined();
  });
});

const at = (seconds: number, running: boolean) => ({ seconds, running, initial: 3 });

describe('timerEdit', () => {
  test('ticks down while running and stops at 0', () => {
    expect(timerEdit('tick', at(2, true))).toEqual({ seconds: 1, running: true });
    expect(timerEdit('tick', at(1, true))).toEqual({ seconds: 0, running: false });
    expect(timerEdit('tick', at(0, false))).toEqual({ seconds: 0, running: false });
    expect(timerEdit('tick', at(2, false))).toEqual({ seconds: 2, running: false });
  });

  test('start after the end restarts from the initial seconds; reset stops there', () => {
    expect(timerEdit('start', at(0, false))).toEqual({ seconds: 3, running: true });
    expect(timerEdit('start', at(2, false))).toEqual({ seconds: 2, running: true });
    expect(timerEdit('pause', at(2, true))).toEqual({ seconds: 2, running: false });
    expect(timerEdit('reset', at(1, true))).toEqual({ seconds: 3, running: false });
  });
});
