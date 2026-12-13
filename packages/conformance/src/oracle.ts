// The differential oracle: streaming must equal parsing (language.md §4) at
// every chunk boundary, for the bridge and for the parse it evaluates.
import { isDeepStrictEqual } from 'node:util';
import {
  createParser,
  createStreamingParser,
  mergeStatements,
  parseMessage,
  type ParseResult,
} from '@openuidev/lang-core';
import { streamingSchema } from '../../openui-exact/src/bridge/bridge.ts';
import { assertValidView } from '../../openui-exact/src/bridge/verify.ts';
import type { OpenUILibrary } from '../../openui-exact/src/library/types.ts';
import type { OpenUIView } from '../../openui-exact/src/schema.ts';
import { inspectedBridge, str, whereDiffers } from './drive.ts';

/** A snapshot without what may differ between two bridges: the revision count and timings. */
const comparable = (v: OpenUIView) => ({ ...v, revision: 0, perf: null });

/**
 * JSON with an element's `hasDynamicProps` always present (undefined means
 * true), as reference.mjs canonicalizes it; functions drop out.
 */
function canon(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : canon(x)));
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) if (x !== undefined && typeof x !== 'function') out[k] = canon(x);
  if (o.type === 'element') out.hasDynamicProps = o.hasDynamicProps !== false;
  return out;
}

/**
 * What streaming must agree on with a batch parse: the whole parse tree with
 * every prop as parsed, plus the meta, state and statement lists that
 * thesysdev/openui packages/kotlin-lang/openui-lang/src/test/resources/
 * lang-core/reference.mjs projects (MIT, 3fc8310a).
 */
function project(r: ParseResult) {
  const root = r.root ? canon(r.root) : r.rootExpression ? { expression: canon(r.rootExpression) } : null;
  const m = r.meta;
  return {
    root,
    meta: {
      incomplete: m.incomplete,
      unresolved: [...new Set(m.unresolved)],
      orphaned: m.orphaned,
      statementCount: m.statementCount,
      errors: m.errors.map((e) =>
        e.path
          ? { code: e.code, statementId: e.statementId, component: e.component, path: e.path }
          : { code: e.code, statementId: e.statementId, component: e.component },
      ),
    },
    state: r.stateDeclarations ?? {},
    queries: r.queryStatements.map((q) => q.statementId),
    mutations: r.mutationStatements.map((q) => q.statementId),
  };
}

const MAX_DIFFS = 3;

/**
 * Streams `chunks` through one bridge. At every boundary:
 * - the flattened snapshot equals a fresh bridge's snapshot of the same prefix;
 * - the evaluated component tree (every evaluated prop) equals the fresh bridge's;
 * - the parse the bridge evaluated equals lang-core's fresh streaming parse of
 *   that prefix with the bridge's streaming schema, whole tree included (its
 *   batch parse with the library's own schema once the stream ends).
 * An edit keeps the base on screen with disabled controls until the end,
 * then parses the merged program (language.md §7).
 */
export function oracle(library: OpenUILibrary, chunks: string[], base?: string) {
  const { bridge, last } = inspectedBridge(library);
  const freshBridge = inspectedBridge(library);
  const baseId = base === undefined ? '' : 'base';
  let frozen: OpenUIView | undefined;
  if (base !== undefined) {
    bridge.view(baseId, base, true);
    const original = freshBridge.bridge.view(baseId, base, true);
    frozen = { ...original, nodes: original.nodes.map((n) => ({ ...n, disabled: true })) };
  }
  const reference = createParser(library.spec.schema, library.spec.root);
  // Mid-stream, lang-core parses with the schema the bridge streams with (adapters' `streaming` props).
  const streaming = streamingSchema(library);
  const diffs: string[] = [];
  let text = '';
  const at = (i: number, done: boolean) => {
    const view = bridge.view('m', text, done, baseId);
    assertValidView(view);
    if (!done && diffs.length >= MAX_DIFFS) return view;
    const where = `at ${i}${done ? ' (end)' : ''} …${str(text.slice(-30))}`;
    if (!done && frozen) {
      if (!isDeepStrictEqual(view, frozen))
        diffs.push(`edit ${where}: expected frozen base ${whereDiffers(view, frozen)}`);
      return view;
    }
    freshBridge.bridge.forget('m');
    const fresh = freshBridge.bridge.view('m', text, done, baseId);
    const viewComparable = comparable(view);
    const freshComparable = comparable(fresh);
    if (!isDeepStrictEqual(viewComparable, freshComparable)) {
      diffs.push(`bridge ${where}: streamed vs fresh ${whereDiffers(viewComparable, freshComparable)}`);
    }
    const evaluated = canon(last('m')!.root);
    const freshEvaluated = canon(freshBridge.last('m')!.root);
    if (!isDeepStrictEqual(evaluated, freshEvaluated)) {
      diffs.push(`evaluated ${where}: streamed vs fresh ${whereDiffers(evaluated, freshEvaluated)}`);
    }
    const got = project(last('m')!.result);
    const program =
      base === undefined ? text : mergeStatements(parseMessage(base).content, parseMessage(text).content, 'root');
    const want = project(
      done ? reference.parse(program) : createStreamingParser(streaming, library.spec.root).set(program, false),
    );
    if (!isDeepStrictEqual(got, want)) diffs.push(`lang-core ${where}: bridge vs lang-core ${whereDiffers(got, want)}`);
    return view;
  };
  chunks.forEach((chunk, i) => {
    text += chunk;
    at(i, false);
  });
  // The end of the stream is always checked, however many differences came before.
  const view = at(chunks.length, true);
  return { diffs, view, unresolved: last('m')!.result.meta.unresolved };
}

/** Preserve code points when choosing a second split for examples with no recorded chunks. */
export function fixedChunks(text: string, width: number): string[] {
  const chars = [...text];
  const chunks: string[] = [];
  for (let i = 0; i < chars.length; i += width) chunks.push(chars.slice(i, i + width).join(''));
  return chunks;
}

/** A parser can mishandle a whole token even when every single-character prefix passes. */
export function exampleOracle(library: OpenUILibrary, text: string, chunks: string[]) {
  const result = oracle(library, [...text]);
  const grouped = oracle(library, chunks);
  result.diffs.push(...grouped.diffs.map((d) => `grouped: ${d}`));
  return result;
}
