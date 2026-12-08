// tools/gen-seam.ts: Contract field types as TypeScript.
import { expect, test } from 'bun:test';
import { tsType } from '../../../tools/gen-seam.ts';

const none = new Set<string>();

// Bug: a list of options came out as `string | null[]`, a string or a list of nulls.
test('a list of a union keeps the union inside the list', () => {
  expect(tsType('option<string>[]', none, none)).toBe('(string | null)[]');
  expect(tsType('enum<"a", "b">[]', none, none)).toBe('("a" | "b")[]');
  expect(tsType('number[]', none, none)).toBe('number[]');
});
