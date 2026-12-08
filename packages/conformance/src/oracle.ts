// The differential oracle: streaming must equal parsing (language.md §4) at
// every chunk boundary, for the bridge and for the parse it evaluates.
import { createParser, createStreamingParser, type ParseResult } from '@openuidev/lang-core';
import { createOpenUIBridge } from '../../openui-exact/src/bridge/bridge.ts';
import type { OpenUILibrary } from '../../openui-exact/src/library/types.ts';
import type { OpenUIView } from '../../openui-exact/src/schema.ts';
import { inspectedBridge, same, str, whereDiffers } from './drive.ts';

/** A snapshot without what may differ between two bridges: the revision count and timings. */
const comparable = (v: OpenUIView) => ({ ...v, revision: 0, perf: null });

/**
 * What streaming must agree on with a batch parse, as thesysdev/openui
 * packages/kotlin-lang/openui-lang/src/test/resources/lang-core/reference.mjs
 * projects a ParseResult (MIT, 3fc8310a).
 */
function project(r: ParseResult) {
  const root = r.root
    ? {
        typeName: r.root.typeName,
        statementId: r.root.statementId,
        partial: r.root.partial,
        static: r.root.hasDynamicProps === false,
      }
    : r.rootExpression
      ? { kind: 'expression' }
      : null;
  const m = r.meta;
  return {
    root,
    meta: {
      incomplete: m.incomplete,
      unresolved: [...new Set(m.unresolved)],
      orphaned: m.orphaned,
      statementCount: m.statementCount,
      errors: m.errors.map((e) => ({
        code: e.code,
        statementId: e.statementId,
        component: e.component,
        path: e.path || undefined,
      })),
    },
    state: r.stateDeclarations ?? {},
    queries: r.queryStatements.map((q) => q.statementId),
    mutations: r.mutationStatements.map((q) => q.statementId),
  };
}

const MAX_DIFFS = 3;

/**
 * Streams `chunks` through one bridge. At every boundary the snapshot must
 * equal a fresh bridge's snapshot of the same prefix, and the parse the bridge
 * evaluated must equal lang-core's fresh streaming parse of that prefix (its
 * batch parse once the stream ends). Returns the view at the end.
 */
export function oracle(library: OpenUILibrary, chunks: string[]): { diffs: string[]; view: OpenUIView | null } {
  const { bridge, last } = inspectedBridge(library);
  const reference = createParser(library.spec.schema, library.spec.root);
  const diffs: string[] = [];
  let text = '';
  let view: OpenUIView | null = null;
  const at = (i: number, done: boolean) => {
    view = bridge.view('m', text, done);
    const fresh = createOpenUIBridge({ library }).view('m', text, done);
    const where = `at ${i}${done ? ' (end)' : ''} …${str(text.slice(-30))}`;
    if (!same(comparable(view), comparable(fresh))) {
      diffs.push(`bridge ${where}: streamed vs fresh ${whereDiffers(comparable(view), comparable(fresh))}`);
    }
    const got = project(last('m')!.result);
    const want = project(
      done ? reference.parse(text) : createStreamingParser(library.spec.schema, library.spec.root).set(text, false),
    );
    if (!same(got, want)) diffs.push(`lang-core ${where}: bridge vs lang-core ${whereDiffers(got, want)}`);
  };
  chunks.forEach((chunk, i) => {
    if (diffs.length >= MAX_DIFFS) return;
    text += chunk;
    at(i, false);
  });
  if (diffs.length < MAX_DIFFS) at(chunks.length, true);
  return { diffs, view };
}

export const characters = (text: string) => [...text];
