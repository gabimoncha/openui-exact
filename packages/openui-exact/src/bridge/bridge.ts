// The bridge between an Exact data module and Contract. For each message it
// keeps one lang-core streaming parser and one runtime. `view` takes the text
// streamed so far and answers the snapshot Contract renders; `act` runs a press
// or an edit and the consumer's mutation then refreshes the view.
import {
  createParser,
  createStreamingParser,
  evaluate,
  evaluateElementProps,
  evaluateRoot,
  isElementNode,
  markReactive,
  mergeStatements,
  type ActionPlan,
  type ActionStep,
  type ASTNode,
  type ElementNode,
  type EvaluationContext,
  type OpenUIError as LangError,
  type ParseResult,
  type StreamParser,
} from '@openuidev/lang-core';
import type { Families, OpenUILibrary } from '../library/types.ts';
import { resumeMotion, terminalFrame } from '../library/adapters/drawing.ts';
import { finite, isTimerCommand, timerEdit, type TimerCommand } from '../runtime/forms.ts';
import { createRuntime, toOpenUIError, type OpenUIRuntime, type ToolProvider } from '../runtime/runtime.ts';
import type { ActionKind, OpenUIAck, OpenUIError, OpenUIStream, OpenUIView } from '../schema.ts';
import { reuseEaches, sourceOf, substitute, type EachMemo, type EvalCtx } from './each.ts';
import { flatten, isPlan, type AdapterMemo, type FieldRef, type Flat, type Pressable } from './flatten.ts';
import { Framer } from './framing.ts';
import { evaluationBudget, guardError, MAX_EVALUATIONS, NestingGuard, TooLarge } from './guard.ts';
import { streamProgram } from './stream.ts';
import { assertValidView } from './verify.ts';

/** Turn duration (ms) at or above which `onTrace` emits `turn-slow`. */
export const SLOW_TURN_MS = 50;

/** Diagnostic events emitted through `BridgeOptions.onTrace`. */
export type BridgeTraceEvent =
  | {
      kind: 'guard';
      message: string;
      code: 'too-deep' | 'too-large';
      statementId: string;
      detail: string;
    }
  | {
      kind: 'turn-slow';
      message: string;
      totalMs: number;
      parseMs: number;
      evalMs: number;
      flattenMs: number;
      nodeCount: number;
    }
  | {
      kind: 'action';
      message: string;
      node: string;
      actKind: ActKind;
      ok: boolean;
      error: string;
      durationMs: number;
    }
  | {
      kind: 'tool';
      message: string;
      tool: string;
      ok: boolean;
      error: string;
      durationMs: number;
    }
  | {
      kind: 'unknown-view';
      message: string;
      component: string;
      node: string;
    };

export type BridgeOptions = {
  library: OpenUILibrary;
  /** Answers Query and Mutation tool calls. */
  tools?: ToolProvider;
  /**
   * A clock for the `parseMs`, `evalMs` and `flattenMs` timings, such as
   * `() => performance.now()`. Without one they stay 0: under Exact's driver a
   * data module's clock is the virtual one, and a resource that reads it is
   * left out of launch bake.
   */
  now?: () => number;
  /**
   * Sees each render's parse result, evaluated root and evaluation context.
   * The conformance suite reads the evaluated tree through it; the snapshot
   * holds only the flattened node table.
   */
  inspect?: (
    message: string,
    render: { result: ParseResult; root: ElementNode | null; ctx: EvaluationContext },
  ) => void;
  /**
   * Sees each `unknown-component` error of a message once, by component and
   * statement: a component the library's spec lacks (the parser drops it), or
   * one with no adapter (drawn by `UnknownNode`, a placeholder). An app can
   * log it or tell the model.
   */
  onUnknownComponent?: (message: string, error: OpenUIError) => void;
  /** When true, runs `assertValidView` on every produced snapshot. */
  verify?: boolean;
  /** Optional diagnostic callback for guard trips, slow turns, actions, tools, and unknown views. */
  onTrace?: (event: BridgeTraceEvent) => void;
};

/** What a press or an edit asks of `act`. */
export type ActKind = ActionKind;

/**
 * The arguments of each source, as the Contract calls `OpenUIRenderer`'s docs
 * declare pass them. apps/demo/tools/seam-types.ts checks them against the
 * `Args` Exact generates for the demo.
 */
export type OpenUISourceArgs = {
  openuiStream: [url: string, run: number];
  openuiView: [message: string, text: string, done: boolean, base: string];
  openuiAct: [message: string, node: string, kind: ActionKind, value: string];
};

export type OpenUIBridge = {
  /**
   * The snapshot for `message`, given its text so far (with or without
   * message-protocol marker lines) and whether its stream ended. With `base`,
   * the text is an edit patch to the program of message `base`: base's page
   * shows while the patch streams, and the merged program after it ends.
   */
  view(message: string, text: string, done: boolean, base?: string): OpenUIView;
  /**
   * Runs a press, or records an edit's value, on a node of `message`; both
   * wait for its stream to end. A Timer's node takes the edits "start",
   * "pause", "reset" and "tick"; node "" with "tick" is one second of the
   * host's clock for the whole message (running Timers, refreshing queries),
   * with "refresh" renders what queries settled, and with "retry" fetches the
   * failed queries again. A press in a form whose
   * fields fail their rules acks `ok: false` once it reaches a step that
   * sends the form on.
   */
  act(message: string, node: string, kind: ActKind, value: string): Promise<OpenUIAck>;
  /** The program text of a message, markers stripped. */
  program(message: string): string;
  /** Drops a message's parser, runtime and snapshot. */
  forget(message: string): void;
  /**
   * Data sources to spread into an app's `Sources`, named as the Contract
   * resources and mutation that `OpenUIRenderer`'s docs declare.
   */
  sources: {
    openuiStream(args: OpenUISourceArgs['openuiStream']): Promise<OpenUIStream> | OpenUIStream;
    /**
     * The view, at once: queries fetch behind it (`loading`), and the
     * renderer's refresh shows their results when they settle.
     */
    openuiView(args: OpenUISourceArgs['openuiView']): OpenUIView;
    openuiAct(args: OpenUISourceArgs['openuiAct']): Promise<OpenUIAck>;
  };
};

type Session = {
  parser: StreamParser | null;
  framer: Framer;
  guard: NestingGuard;
  /** The last parse result; set with the first snapshot. */
  result: ParseResult | null;
  /** The guard's errors for the program the parser holds. */
  guardErrors: OpenUIError[];
  runtime: OpenUIRuntime;
  memo: AdapterMemo;
  eaches: EachMemo;
  /** The program (markers stripped) the parser holds. */
  content: string;
  done: boolean;
  chunks: number;
  revision: number;
  flat: Flat | null;
  snapshot: OpenUIView | null;
  /** Errors from the last action, kept until the next one. */
  actionErrors: OpenUIError[];
  /** The merged program text for an edit once its stream ended, keyed by the base and the patch it came from. */
  merged: { base: string; key: string; text: string } | null;
  /** While an edit patch streams: the base's snapshot it copied, and that copy with every node disabled. */
  frozen: { from: OpenUIView; view: OpenUIView } | null;
  /** The runtime's version the snapshot was made at; a later one renders again. */
  rendered: number;
  /** Forms whose submit was refused for a field that failed its rules. */
  submitted: Set<string>;
  /** Each Timer by its node id: whether it runs, and whether the next tick is its first, early one. */
  timers: Map<string, TimerState>;
  /** The `unknown-component` errors `onUnknownComponent` saw, by component and statement. */
  unknown: Set<string>;
  /** The `Unknown` view nodes `onTrace` already reported for this message. */
  unknownViews: Set<string>;
  /** Monotonic generation bumped on stream reset, base switch, or forget. */
  epoch: number;
  /** Tail of the serialized `act()` queue for this session, or null when idle. */
  queue: Promise<void> | null;
  /** Epoch of the currently running `act()`, or null when no action is executing. */
  actingEpoch: number | null;
};

/**
 * A Timer's run. `early` is set when it starts while the renderer's clock
 * already ticks for something else: that clock's next tick comes less than a
 * second later, so the Timer skips it and its first second is a full one.
 * `initial` is an unbound Timer's seconds when it first started, for reset.
 */
type TimerState = { running: boolean; early: boolean; initial?: number };

/** Whether a step sends the form on: to the assistant, to a tool, or as a custom action. */
const sendsForm = (step: ActionStep) =>
  step.type === 'continue_conversation' ||
  step.type === 'custom_action' ||
  (step.type === 'run' && step.refType === 'mutation');

type BindingContext = NonNullable<EvalCtx['library']>;

/** The schema context lang-core's evaluator reads: which props are `$binding<T>`. */
const bindingCache = new WeakMap<OpenUILibrary, BindingContext>();

function computeBindingContext(library: OpenUILibrary): BindingContext {
  const components: Record<string, { props: { shape: Record<string, unknown> } }> = {};
  for (const [name, component] of Object.entries(library.spec.components)) {
    const shape: Record<string, unknown> = {};
    for (const match of component.signature.matchAll(/(\w+)\??:\s*\$binding</g)) {
      const marker = {};
      markReactive(marker);
      shape[match[1]!] = marker;
    }
    components[name] = { props: { shape } };
  }
  return { components } as unknown as BindingContext;
}

function bindingContext(library: OpenUILibrary): BindingContext {
  let cached = bindingCache.get(library);
  if (!cached) {
    cached = computeBindingContext(library);
    bindingCache.set(library, cached);
  }
  return cached;
}

const streamingSchemaCache = new WeakMap<OpenUILibrary, OpenUILibrary['spec']['schema']>();

/**
 * The schema a streaming message parses with: each required prop an adapter
 * names in `streaming` takes that value as its default, so lang-core keeps the
 * component instead of dropping it until the prop arrives. The library's own
 * schema when no adapter names one.
 */
export function streamingSchema(library: OpenUILibrary): OpenUILibrary['spec']['schema'] {
  const cached = streamingSchemaCache.get(library);
  if (cached) return cached;
  const { schema } = library.spec;
  let copy: typeof schema | null = null;
  for (const [name, adapter] of Object.entries(library.adapters)) {
    for (const [prop, value] of Object.entries(adapter.streaming ?? {})) {
      copy ??= JSON.parse(JSON.stringify(schema)) as typeof schema;
      const defs = (copy as { $defs?: Record<string, { properties?: Record<string, Record<string, unknown>> }> }).$defs;
      const property = defs?.[name]?.properties?.[prop];
      if (property) property.default = value;
    }
  }
  const result = copy ?? schema;
  streamingSchemaCache.set(library, result);
  return result;
}

export function createOpenUIBridge(options: BridgeOptions): OpenUIBridge {
  return openSession(options).bridge;
}

/** Internal access for hosts which recreate the JS realm on every source call. */
export function openSession(options: BridgeOptions) {
  const { library } = options;
  let lenient: OpenUILibrary['spec']['schema'] | undefined;
  let complete: ReturnType<typeof createParser> | undefined;
  // The library's spec is read at the first view, never here: an app makes its
  // bridge while its data module loads, and a library extended with zod
  // components makes its spec on first read (library.ts `extendLibrary`).
  let bindings: ReturnType<typeof bindingContext> | undefined;
  const reactive = () => (bindings ??= bindingContext(library));
  const sessions = new Map<string, Session>();
  const clock = options.now ?? (() => 0);

  const emitTrace = options.onTrace
    ? (event: BridgeTraceEvent): void => {
        try {
          const result: unknown = options.onTrace!(event);
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            void Promise.resolve(result).catch(() => {});
          }
        } catch {
          // Diagnostic callbacks must never alter bridge control flow or action results.
        }
      }
    : null;

  const makeTools = (message: string): ToolProvider | undefined => {
    if (!options.tools) return undefined;
    if (!emitTrace) return options.tools;
    const raw = options.tools;
    return async (tool, args) => {
      const t0 = clock();
      try {
        const value = await raw(tool, args);
        emitTrace({ kind: 'tool', message, tool, ok: true, error: '', durationMs: clock() - t0 });
        return value;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        emitTrace({ kind: 'tool', message, tool, ok: false, error, durationMs: clock() - t0 });
        throw err;
      }
    };
  };

  const runtimeFor = (message: string) => {
    const tools = makeTools(message);
    return createRuntime(library, tools ? { tools } : {});
  };

  /** Resets interactive session state before adopting another base's state. */
  function freshInteractiveState(message: string, s: Session): void {
    s.epoch += 1;
    s.queue = null;
    s.runtime = runtimeFor(message);
    s.submitted.clear();
    s.timers.clear();
    s.eaches.clear();
    s.memo = new Map();
    s.actionErrors = [];
    s.frozen = null;
    s.rendered = -1;
    s.unknownViews.clear();
  }

  const session = (message: string): Session => {
    let s = sessions.get(message);
    if (!s) {
      s = {
        parser: null,
        framer: new Framer(),
        guard: new NestingGuard(),
        result: null,
        guardErrors: [],
        runtime: runtimeFor(message),
        memo: new Map(),
        eaches: new Map(),
        content: '',
        done: false,
        chunks: 0,
        revision: 0,
        flat: null,
        snapshot: null,
        actionErrors: [],
        merged: null,
        frozen: null,
        rendered: -1,
        submitted: new Set(),
        timers: new Map(),
        unknown: new Set(),
        unknownViews: new Set(),
        epoch: 0,
        queue: null,
        actingEpoch: null,
      };
      sessions.set(message, s);
    }
    return s;
  };

  /**
   * Runs a Timer's command (language.md has no Timer; Intelligent UI's counts
   * down): its seconds go to its bound `$variable` or its typed value, whether
   * it runs to a typed value next to it.
   */
  function timer(s: Session, row: Families['form'], field: FieldRef, command: TimerCommand): void {
    const { form, name, binding } = field;
    let state = s.timers.get(row.node);
    if (!state) s.timers.set(row.node, (state = { running: false, early: false }));
    if (command === 'tick') {
      if (!state.running) return;
      if (state.early) {
        state.early = false;
        return;
      }
    }
    const seconds = finite(binding ? s.runtime.store.get(binding) : Number(row.value));
    if (!binding) state.initial ??= seconds;
    const initial = binding ? finite(s.runtime.declared(binding)) : (state.initial ?? seconds);
    const next = timerEdit(command, { seconds, running: state.running, initial });
    if (next.running && !state.running) state.early = !!s.snapshot?.ticking;
    state.running = next.running;
    s.runtime.setField(form, name, String(next.seconds), { ...field, type: binding ? 'number' : field.type });
    s.runtime.touch();
  }

  const timerRunning = (s: Session, node: string) => s.timers.get(node)?.running ?? false;

  /**
   * Whether every field of `form` passes its rules, on the page as the steps
   * so far left it. A failure marks the form submitted, so its fields show
   * their errors.
   */
  function formPasses(s: Session, form: string, rerender: () => OpenUIView): boolean {
    rerender();
    if (!s.flat?.tables.form.some((r) => r.form === form && r.error !== '')) return true;
    s.submitted.add(form);
    s.runtime.touch();
    return false;
  }

  /**
   * The pressed control's action, evaluated against the current state. A
   * control drawn by `@Each` evaluates its row's action expression with the
   * row's item, which is read once, when the press starts, so a later step
   * reads what earlier steps wrote even after they hid the row.
   */
  function livePlan(s: Session, result: ParseResult, pressable: Pressable, node: string): () => ActionPlan {
    const found = sourceOf(result.root, pressable.component);
    if (!found) return () => pressable.plan;
    const scope = new Map<string, unknown>();
    const segments = node.split('/');
    let at = 0;
    for (const each of found.eaches) {
      const items = evaluate(substitute(each.items, scope) as ASTNode, s.runtime.context());
      // The row's node id names its place among the repeats: `top`, `top#2`, …
      let index = -1;
      for (; at < segments.length && index < 0; at++) {
        const [base, n] = segments[at]!.split('#');
        if (base === each.top) index = (n ? Number(n) : 1) - 1;
      }
      if (!Array.isArray(items) || index < 0 || index >= items.length) return () => pressable.plan;
      scope.set(each.name, items[index]);
    }
    const element: ElementNode = isElementNode(found.node)
      ? found.node
      : {
          type: 'element',
          typeName: found.node.name,
          props: { action: substitute(found.node.mappedProps?.action ?? null, scope) },
          partial: false,
          hasDynamicProps: true,
        };
    return () => {
      const evaluated = evaluateElementProps(element, {
        ctx: s.runtime.context(),
        library: reactive(),
        store: s.runtime.store,
      }).props.action;
      return isPlan(evaluated) ? evaluated : pressable.plan;
    };
  }

  /** One second of the host's clock: every running Timer counts down, due queries refresh. */
  function tick(s: Session): void {
    for (const row of s.flat?.tables.form ?? []) {
      const field = s.flat?.fields.get(row.node);
      if (row.kind === 'timer' && field && timerRunning(s, row.node)) timer(s, row, field, 'tick');
    }
    s.runtime.tick();
  }

  /** Evaluates and flattens the parse result against the current state, as a new revision. */
  function render(message: string, s: Session, result: ParseResult, parseMs: number): OpenUIView {
    s.runtime.sync(result, !s.done);
    const ctx = s.runtime.context();
    let evalErrors: LangError[] = [];
    const renderErrors: OpenUIError[] = [];
    const guardErrors = [...s.guardErrors];
    const t0 = clock();
    // Only nested `@Each`s expand past the program's own size, so the counted
    // (slower) lookup is used only when the program has two or more.
    const nested = s.content.indexOf('@Each') !== s.content.lastIndexOf('@Each');
    const budget = evaluationBudget(ctx.functions ?? {}, nested);
    let root: ElementNode | null = null;
    const evalCtx: EvalCtx = {
      ctx: {
        ...ctx,
        functions: budget.functions,
        reportError: (detail) =>
          renderErrors.push({
            source: 'runtime',
            code: 'runtime-error',
            statementId: '',
            component: '',
            path: '',
            message: detail,
            hint: '',
            severity: 'error',
          }),
      },
      library: reactive(),
      store: s.runtime.store,
      errors: evalErrors,
    };
    // Rows are reused only where the budget counts nothing, so it counts every call.
    const eaches: EachMemo = new Map();
    try {
      const page =
        !nested && result.root ? { ...result, root: reuseEaches(result.root, evalCtx, s.eaches, eaches) } : result;
      root = evaluateRoot(page, evalCtx);
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TooLarge)) throw error;
      if (error instanceof RangeError) {
        guardErrors.push(guardError('too-deep', 'evaluating the page overflowed the stack; nothing is drawn'));
      }
    }
    if (budget.tripped) {
      root = null;
      evalErrors = [];
      guardErrors.push(
        guardError('too-large', `the page makes more than ${MAX_EVALUATIONS} component calls; nothing is drawn`),
      );
    }
    s.eaches = eaches;
    const t1 = clock();
    options.inspect?.(message, { result, root, ctx });
    const flat = flatten({
      root,
      library,
      message,
      streaming: !s.done,
      ctx,
      field: (form, name, binding) => s.runtime.field(form, name, binding),
      timerRunning: (id) => timerRunning(s, id),
      submitted: (form) => s.submitted.has(form),
      stateVersion: s.runtime.version,
      memo: s.memo,
    });
    const t2 = clock();
    s.runtime.indexFields([
      ...flat.tables.form.flatMap((row) => {
        const field = flat.fields.get(row.node);
        return field ? [{ ...field, value: row.value }] : [];
      }),
      ...flat.tables.svg.flatMap((row) => {
        const field = flat.fields.get(row.node);
        return field ? [{ ...field, value: row.selected }] : [];
      }),
    ]);
    // Do not drain runtime errors emitted by an in-flight `act()` (e.g. during
    // `formPasses` or an interleaved `view()` while awaiting a mutation).
    const runtimeErrors = s.actingEpoch === s.epoch ? s.runtime.peekErrors() : s.runtime.takeErrors();
    const errors = [
      ...guardErrors,
      ...result.meta.errors.map((e) => toOpenUIError(e, 'parser')),
      ...evalErrors.map((e) => toOpenUIError(e, 'runtime')),
      ...renderErrors,
      ...runtimeErrors,
      ...s.runtime.toolErrors(),
      ...flat.errors,
      ...s.actionErrors,
    ];
    if (s.done && !root && result.meta.errors.every((e) => e.code !== 'no-root')) {
      errors.push(
        toOpenUIError(
          { code: 'no-root', component: '', path: '', message: 'the program has no root component' },
          'parser',
        ),
      );
    }
    // Created and retired count the ids Contract keys its views by.
    const before = new Set(s.flat?.nodes.map((n) => n.id));
    let created = 0;
    for (const node of flat.nodes) if (!before.delete(node.id)) created += 1;
    for (const error of errors) {
      const key = `${error.component}\u0000${error.statementId}`;
      if (error.code !== 'unknown-component' || s.unknown.has(key)) continue;
      s.unknown.add(key);
      options.onUnknownComponent?.(message, error);
      if (emitTrace && error.source === 'parser') {
        emitTrace({ kind: 'unknown-view', message, component: error.component, node: error.statementId });
      }
    }
    const evalMs = t1 - t0;
    const flattenMs = t2 - t1;
    if (emitTrace) {
      for (const e of guardErrors) {
        if (e.code === 'too-deep' || e.code === 'too-large') {
          emitTrace({ kind: 'guard', message, code: e.code, statementId: e.statementId, detail: e.message });
        }
      }
      for (const e of flat.errors) {
        if (e.code === 'too-deep' || e.code === 'too-large') {
          emitTrace({ kind: 'guard', message, code: e.code, statementId: e.statementId, detail: e.message });
        }
      }
      for (const n of flat.nodes) {
        if (n.view !== 'Unknown') continue;
        const key = `${n.type}\u0000${n.id}`;
        if (s.unknownViews.has(key)) continue;
        s.unknownViews.add(key);
        emitTrace({ kind: 'unknown-view', message, component: n.type, node: n.id });
      }
      const totalMs = parseMs + evalMs + flattenMs;
      if (totalMs >= SLOW_TURN_MS) {
        emitTrace({
          kind: 'turn-slow',
          message,
          totalMs,
          parseMs,
          evalMs,
          flattenMs,
          nodeCount: flat.nodes.length,
        });
      }
    }
    const prev = s.snapshot;
    if (s.done) {
      for (const [i, row] of flat.tables.svg.entries()) {
        if (!row.tracks.length) continue;
        const old = prev?.streaming ? undefined : prev?.svg.find((item) => item.node === row.node);
        flat.tables.svg[i] = resumeMotion(row, old, t2);
      }
    }
    s.flat = flat;
    s.memo = flat.memo;
    s.revision += 1;
    const ticking =
      s.done && (s.runtime.refreshing || flat.tables.form.some((r) => r.kind === 'timer' && timerRunning(s, r.node)));
    const snapshot: OpenUIView = {
      message,
      revision: s.revision,
      streaming: !s.done,
      incomplete: result.meta.incomplete,
      nodes: flat.nodes,
      ...flat.tables,
      // Emitted on change only: an unchanged list keeps the previous one.
      errors: prev && JSON.stringify(prev.errors) === JSON.stringify(errors) ? prev.errors : errors,
      events: [...s.runtime.events],
      state: s.runtime.state(),
      perf: {
        chunks: s.chunks,
        nodeCount: flat.nodes.length,
        created,
        retired: before.size,
        parseMs,
        evalMs,
        flattenMs,
      },
      ticking,
      loading: s.runtime.loading,
    };
    if (options.verify) assertValidView(snapshot);
    s.snapshot = snapshot;
    s.rendered = s.runtime.version;
    return snapshot;
  }

  function update(message: string, content: string, done: boolean): OpenUIView {
    const s = session(message);
    // A held-back marker line takes the line end before it out of the program
    // (prompt.md §7.1): the same stream, which the parser reads again.
    const trimmed = s.content.startsWith(content) && s.content.slice(content.length).trim() === '';
    if ((!content.startsWith(s.content) && !trimmed) || (s.done && content !== s.content)) {
      // A new stream for this message: a fresh parser and isolated runtime so
      // abandoned async mutations cannot block or write errors into the new
      // epoch, while typed values and state stay.
      s.epoch += 1;
      s.queue = null;
      s.actionErrors = [];
      const saved = s.runtime.exportState();
      s.runtime = runtimeFor(message);
      s.runtime.adopt(saved);
      s.parser = null;
      s.chunks = 0;
    }
    if (content === s.content && done === s.done && s.snapshot && s.result) {
      // A query result or a mutation that settled since changes the page.
      return s.rendered === s.runtime.version ? s.snapshot : render(message, s, s.result, 0);
    }
    if (content !== s.content) s.chunks += 1;
    s.content = content;
    s.done = done;
    const t0 = clock();
    s.result = parse(s, content, done);
    return render(message, s, s.result, clock() - t0);
  }

  /** Parses the program without the statements over the nesting budget; a stack overflow parses nothing. */
  function parse(s: Session, content: string, done: boolean): ParseResult {
    const program = s.guard.program(content);
    s.guardErrors = s.guard.errors();
    // At the end, validate against the original schema. The batch parser counts
    // each statement ID once even if the stream redefined it.
    const read = (text: string) => {
      if (done) {
        s.parser = null;
        complete ??= createParser(library.spec.schema, library.spec.root);
        return complete.parse(text);
      }
      s.parser ??= createStreamingParser((lenient ??= streamingSchema(library)), library.spec.root);
      return s.parser.set(text, false);
    };
    try {
      return read(program);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      s.parser = null;
      s.guardErrors.push(guardError('too-deep', 'parsing the program overflowed the stack; nothing is drawn'));
      return read('');
    }
  }

  async function runAct(
    message: string,
    s: Session,
    epoch: number,
    node: string,
    kind: ActKind,
    value: string,
  ): Promise<OpenUIAck> {
    const t0 = emitTrace ? clock() : 0;
    const finish = (ack: OpenUIAck): OpenUIAck => {
      if (emitTrace) {
        emitTrace({
          kind: 'action',
          message,
          node,
          actKind: kind,
          ok: ack.ok,
          error: ack.error,
          durationMs: clock() - t0,
        });
      }
      return ack;
    };
    const runtime = s.runtime;
    const seq = runtime.events.length + 1;
    if (s.epoch !== epoch) return finish({ seq, ok: false, error: `message ${message} was reset` });
    const result = s.result;
    if (!s.flat || !result) return finish({ seq, ok: false, error: `no message ${message}` });
    // Controls are disabled while the message streams (language.md §4.6); edits wait with presses.
    if (!s.done) return finish({ seq, ok: false, error: 'controls wait for the stream to end' });
    const rerender = () => render(message, s, s.result ?? result, 0);
    let error = '';
    s.actingEpoch = epoch;
    try {
      let runSelection = false;
      if (kind === 'edit' && node === '') {
        if (value === 'frame' && s.snapshot) {
          if (s.snapshot.svg.some((row) => row.playing)) {
            const svg = s.snapshot.svg.map((row) => (row.playing ? terminalFrame(row, row.elapsedMs + 100) : row));
            const frame = { ...s.snapshot, svg, revision: s.revision + 1 };
            if (options.verify) assertValidView(frame);
            s.revision = frame.revision;
            s.snapshot = frame;
          }
          return finish({ seq, ok: true, error: '' });
        }
        // The renderer's clock: "tick" is one second; "retry" fetches the
        // failed queries again; anything else (its "refresh" while queries
        // load) only renders what settled since.
        if (value === 'tick') tick(s);
        else if (value === 'retry') runtime.retry();
      } else if (kind === 'edit') {
        const field = s.flat.fields.get(node);
        if (!field) return finish({ seq, ok: false, error: `${node} is not a field` });
        const drawing = s.flat.tables.svg.find((r) => r.node === node);
        if (
          drawing &&
          (!value || !(drawing.parts.includes(value) || drawing.targets.some((target) => target.label === value)))
        )
          return finish({ seq, ok: false, error: 'unknown drawing target' });
        runSelection = !!drawing && s.flat.pressables.has(node);
        const row = s.flat.tables.form.find((r) => r.node === node);
        if (row?.kind === 'timer' && isTimerCommand(value)) timer(s, row, field, value);
        else runtime.setField(field.form, field.name, value, field);
      }
      if (kind === 'press' || runSelection) {
        const pressable = s.flat.pressables.get(node);
        if (!pressable) return finish({ seq, ok: false, error: `${node} has no action` });
        s.actionErrors = [];
        const planNow = livePlan(s, result, pressable, node);
        // A shape's action reads the selection this same edit just wrote.
        let plan = kind === 'edit' ? planNow() : pressable.plan;
        // The mutation whose failure stopped the plan (§6.3), if one did.
        let failed = '';
        for (let i = 0; i < plan.steps.length; i++) {
          const step = plan.steps[i]!;
          // A form submits only when every field passes its rules (language.md
          // §5.4), checked when a step sends the form on, after the steps before
          // it ran; local steps and links never wait on the form.
          if (pressable.form && sendsForm(step) && !formPasses(s, pressable.form, rerender)) {
            error = `the form ${pressable.form} has fields that fail their rules`;
            break;
          }
          const before = runtime.version;
          const go = await runtime.step(step, { node, label: pressable.label, form: pressable.form });
          if (s.epoch !== epoch) {
            return finish({ seq: s.runtime.events.length, ok: false, error: `message ${message} was reset` });
          }
          if (!go) {
            failed = step.type === 'run' ? step.statementId : '';
            break;
          }
          if (runtime.version !== before) plan = planNow();
        }
        s.actionErrors = runtime.takeErrors();
        if (failed) {
          const why = [...s.actionErrors, ...runtime.toolErrors()].find((e) => e.statementId === failed);
          error = why?.message || `the mutation ${failed} failed`;
        }
      }
      if (s.actingEpoch === epoch) s.actingEpoch = null;
      rerender();
      return finish({ seq: runtime.events.length, ok: !error, error });
    } finally {
      if (s.actingEpoch === epoch) s.actingEpoch = null;
    }
  }

  const bridge: OpenUIBridge = {
    view(message, text, done, base = '') {
      const s = session(message);
      const content = s.framer.push(text, !done);
      if (!base) {
        s.merged = null;
        return update(message, content, done);
      }
      if (!done) {
        // The previous page stays while the patch streams (language.md §7),
        // its controls disabled as a streaming message's are (§4.6). Advance
        // the epoch and isolate runtime if the session was settled or active
        // so an in-flight mutation cannot write into or queue past the edit.
        if (s.done || s.queue !== null || s.actingEpoch !== null) {
          s.epoch += 1;
          s.queue = null;
          s.actionErrors = [];
          const saved = s.runtime.exportState();
          s.runtime = runtimeFor(message);
          s.runtime.adopt(saved);
        }
        s.done = false;
        const previous = sessions.get(base)?.snapshot;
        if (!previous) return update(message, '', false);
        if (s.frozen?.from !== previous) {
          const view = { ...previous, nodes: previous.nodes.map((n) => ({ ...n, disabled: true })) };
          if (options.verify) assertValidView(view);
          s.frozen = { from: previous, view };
        }
        return s.frozen.view;
      }
      const baseProgram = bridge.program(base);
      const key = `${base}\u0000${baseProgram}\u0000${content}`;
      if (s.merged?.key !== key) {
        // The merged page goes on from the state the person left on the base
        // page (§5.1: parsing again never overwrites what the user produced).
        // A revised patch over the same base keeps the edited page's state; a
        // different base or a prior standalone render starts fresh from that
        // base's state.
        const switchedBase = s.merged !== null && s.merged.base !== base;
        const hadStandalone = s.merged === null && (s.snapshot !== null || s.content !== '');
        if (switchedBase || hadStandalone) freshInteractiveState(message, s);
        const from = s.merged === null || switchedBase ? sessions.get(base)?.runtime : undefined;
        // Guard both base and patch before lang-core's recursive mergeStatements
        // parser runs, and catch RangeError so a deep patch cannot crash the turn.
        const patchGuard = new NestingGuard();
        const safePatch = patchGuard.program(content);
        const safeBase = new NestingGuard().program(baseProgram);
        let mergedText: string;
        try {
          mergedText = mergeStatements(safeBase, safePatch, 'root');
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          mergedText = safeBase;
          s.guardErrors.push(guardError('too-deep', 'merging the edit patch overflowed the stack'));
        }
        s.merged = { base, key, text: mergedText };
        if (from) s.runtime.adopt(from.exportState());
        const mergeGuardErrors = patchGuard.errors();
        if (mergeGuardErrors.length > 0) {
          const rendered = update(message, s.merged.text, true);
          return { ...rendered, errors: [...rendered.errors, ...mergeGuardErrors] };
        }
      }
      return update(message, s.merged.text, true);
    },
    act(message, node, kind, value) {
      const s = sessions.get(message);
      if (!s) {
        const ack: OpenUIAck = { seq: 1, ok: false, error: `no message ${message}` };
        if (emitTrace) {
          emitTrace({ kind: 'action', message, node, actKind: kind, ok: false, error: ack.error, durationMs: 0 });
        }
        return Promise.resolve(ack);
      }
      const epoch = s.epoch;
      const run = () => runAct(message, s, epoch, node, kind, value);
      const next = s.queue ? s.queue.then(run, run) : run();
      const tail = next.then(
        () => undefined,
        () => undefined,
      );
      s.queue = tail;
      void tail.then(() => {
        if (s.queue === tail) s.queue = null;
      });
      return next;
    },
    program: (message) => sessions.get(message)?.content ?? '',
    forget(message) {
      const s = sessions.get(message);
      if (s) s.epoch += 1;
      sessions.delete(message);
    },
    sources: {
      openuiStream: ([url, run]) => streamProgram(url, run),
      openuiView: ([message, text, done, base]) => bridge.view(message, text, done, base),
      openuiAct: ([message, node, kind, value]) => bridge.act(message, node, kind === 'edit' ? 'edit' : 'press', value),
    },
  };
  return { bridge, session };
}
