// extendLibrary with lang-core zod components, as an app calls it.
import { describe, expect, test } from 'bun:test';
import { defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { createOpenUIBridge } from '../src/bridge/bridge.ts';
import { defaultLibrary } from '../src/library/default.ts';
import { buildDefaultLibrary } from '../src/library/default-source.ts';
import { DEFAULT_CONTAINERS, FIXTURES_CONTAINERS } from '../src/library/default-spec.ts';
import { fixturesLibrary } from '../src/library/fixtures.ts';
import { extendLibrary, generatePrompt } from '../src/library/library.ts';
import type { OpenUILibrary } from '../src/library/types.ts';

const leaf = { adapt: () => ({}) };

const Note = defineComponent({
  name: 'Note',
  props: z.object({ text: z.string(), tone: z.enum(['info', 'warn']).optional() }),
  description: 'A short aside.',
  component: null,
});

const Star = defineComponent({
  name: 'Star',
  props: z.object({ cx: z.number(), cy: z.number(), r: z.number(), points: z.number().optional() }),
  description: 'A star shape.',
  component: null,
});

/** Runs `fn` with `crypto.randomUUID` refusing, as Exact's does while a data module loads. */
function asExactModuleLoad<T>(fn: () => T): T {
  const crypto = globalThis.crypto as unknown as { randomUUID: unknown };
  const real = crypto.randomUUID;
  crypto.randomUUID = () => {
    throw new Error('crypto.randomUUID() is unavailable during module initialization; call it inside an answer');
  };
  try {
    return fn();
  } finally {
    crypto.randomUUID = real;
  }
}

const withStars = (base: OpenUILibrary) =>
  extendLibrary(base, {
    id: 'stars',
    components: { add: [{ component: Star, adapter: leaf, slots: ['Svg.children', 'G.children'] }] },
  });

/** A value as JSON: lang-core's schema object also carries zod's `~standard` functions. */
const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

describe('extendLibrary with a zod component', () => {
  // Bug: converting a zod component called lang-core's createLibrary, which mints
  // an id with crypto.randomUUID(), so an Exact app extending a library at module
  // scope never booted.
  test('works while a data module loads, and the bridge reads it at its first view', () => {
    const { lib, bridge } = asExactModuleLoad(() => {
      const extended = extendLibrary(fixturesLibrary, { components: { add: [{ component: Note, adapter: leaf }] } });
      return { lib: extended, bridge: createOpenUIBridge({ library: extended }) };
    });
    const view = bridge.view('m', 'root = Stack([Note("hi")])', true);
    expect(view.errors).toEqual([]);
    expect(view.nodes.map((n) => n.type)).toEqual(['Stack', 'Note']);
    expect(lib.spec.components.Note?.signature).toBe('Note(text: string, tone?: "info" | "warn")');
  });

  // Bug: on the shipped (JSON) default library, joining a slot updated the schema
  // but left the parent's signature in the prompt without the new component.
  test('joining a slot gives the shipped and the zod-built default library the same prompt and schema', () => {
    const shipped = withStars(defaultLibrary);
    const built = withStars(buildDefaultLibrary());
    expect(shipped.spec.components.Svg?.signature).toContain('| G | Star)[]');
    expect(shipped.spec.components.G?.signature).toContain('| SvgText | Star)[]');
    expect(generatePrompt(shipped)).toBe(generatePrompt(built));
    expect(json(shipped.spec.schema)).toEqual(json(built.spec.schema));
    expect(shipped.spec.components).toEqual(built.spec.components);
  });
});

describe('extendLibrary remove', () => {
  // Bug: removing a component from the shipped (JSON) default library dropped it
  // from the schema but left it in its parents' signatures, so the prompt still
  // offered `Svg([Circle(…)])`, which the parser then refused.
  test('drops the component from its parents signatures in the prompt', () => {
    const shipped = extendLibrary(defaultLibrary, { components: { remove: ['Circle'] } });
    expect(shipped.spec.components.Svg?.signature).toStartWith('Svg(children: (Ellipse | Rect |');
    expect(shipped.spec.components.G?.signature).not.toContain('Circle');
    expect(generatePrompt(shipped)).not.toMatch(/\bCircle\b/);
  });
});

const containersOf = (lib: OpenUILibrary) =>
  Object.entries(lib.adapters)
    .filter(([, adapter]) => adapter.container)
    .map(([name]) => name)
    .sort();

// Bug: gen-library container sets could drift from runtime adapters when a component changes container status.
test('generator container metadata matches runtime library adapters exactly', () => {
  expect([...DEFAULT_CONTAINERS].sort()).toEqual(containersOf(defaultLibrary));
  expect([...FIXTURES_CONTAINERS].sort()).toEqual(containersOf(fixturesLibrary));
});
