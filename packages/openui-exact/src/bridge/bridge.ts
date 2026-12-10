// The bridge between an Exact data module and Contract. For each message it
// keeps one lang-core streaming parser and one runtime. `view` takes the text
// streamed so far and answers the snapshot Contract renders; `act` runs a press
// or an edit and the consumer's mutation then refreshes the view.
import {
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
  type ValidationError,
} from '@openuidev/lang-core';
import type { Families, OpenUILibrary } from '../library/types.ts';
import { finite, isTimerCommand, timerEdit, type TimerCommand } from '../runtime/forms.ts';
import { createRuntime, type OpenUIRuntime, type ToolProvider } from '../runtime/runtime.ts';
import type { ActionKind, ErrorSource, OpenUIAck, OpenUIError, OpenUIStream, OpenUIView } from '../schema.ts';
import { flatten, type AdapterMemo, type FieldRef, type Flat, type Pressable } from './flatten.ts';
import { Framer } from './framing.ts';
import { evaluationBudget, guardError, MAX_EVALUATIONS, NestingGuard, TooLarge } from './guard.ts';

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
   * and with "refresh" renders what queries settled. A press in a form whose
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
  parser: StreamParser;
  /** The parser reads the library's own schema, not the streaming one. */
  strict: boolean;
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
};

/**
 * A Timer's run. `early` is set when it starts while the renderer's clock
 * already ticks for something else: that clock's next tick comes less than a
 * second later, so the Timer skips it and its first second is a full one.
 * `initial` is an unbound Timer's seconds when it first started, for reset.
 */
type TimerState = { running: boolean; early: boolean; initial?: number };

const toError = (e: ValidationError | LangError, source: ErrorSource): OpenUIError => ({
  source: 'source' in e ? e.source : source,
  code: e.code,
  statementId: e.statementId ?? '',
  component: e.component ?? '',
  path: e.path ?? '',
  message: e.message,
  hint: 'hint' in e ? (e.hint ?? '') : '',
  severity: e.severity ?? 'error',
});

const isPlan = (value: unknown): value is ActionPlan =>
  !!value && typeof value === 'object' && Array.isArray((value as ActionPlan).steps);

type CompNode = Extract<ASTNode, { k: 'Comp' }>;
/** An `@Each` around a component call: its list, its item's name, and the id of its template's top call. */
type EachScope = { items: ASTNode; name: string; top: string };

const isComp = (value: unknown): value is CompNode =>
  !!value && typeof value === 'object' && (value as { k?: unknown }).k === 'Comp';

/**
 * The parsed (not yet evaluated) source of the component with `componentId`:
 * an element, or a component call inside `@Each` templates, with those
 * `@Each`s, outermost first.
 */
function sourceOf(
  root: ElementNode | null,
  componentId: string,
): { node: ElementNode | CompNode; eaches: EachScope[] } | null {
  if (!root || !componentId) return null;
  const visit = (value: unknown, eaches: EachScope[]): { node: ElementNode | CompNode; eaches: EachScope[] } | null => {
    if (!value || typeof value !== 'object') return null;
    if (isElementNode(value) && value.componentId === componentId) return { node: value, eaches };
    if (isComp(value)) {
      if (value.componentId === componentId) return { node: value, eaches };
      if (value.name === 'Each' && value.args.length >= 3) {
        const [items, name, template] = value.args as [ASTNode, ASTNode, ASTNode];
        const scope = {
          items,
          name: name.k === 'Ref' ? name.n : name.k === 'Str' ? name.v : '',
          top: isComp(template) ? (template.componentId ?? '') : '',
        };
        return visit(items, eaches) ?? visit(template, [...eaches, scope]);
      }
    }
    for (const item of Array.isArray(value) ? value : Object.values(value)) {
      const hit = visit(item, eaches);
      if (hit) return hit;
    }
    return null;
  };
  return visit(root, []);
}

/** A JSON value as the literal that writes it. */
function literal(value: unknown): ASTNode {
  if (value === null || value === undefined) return { k: 'Null' };
  if (typeof value === 'string') return { k: 'Str', v: value };
  if (typeof value === 'number') return { k: 'Num', v: value };
  if (typeof value === 'boolean') return { k: 'Bool', v: value };
  if (Array.isArray(value)) return { k: 'Arr', els: value.map(literal) };
  return { k: 'Obj', entries: Object.entries(value as object).map(([key, item]) => [key, literal(item)]) };
}

/** `ast` with each reference to an `@Each` item in `scope` replaced by the item, as lang-core's `@Each` does. */
function substitute(ast: unknown, scope: Map<string, unknown>): unknown {
  if (!scope.size || !ast || typeof ast !== 'object') return ast;
  if (Array.isArray(ast)) return ast.map((item) => substitute(item, scope));
  const node = ast as { k?: unknown; n?: unknown };
  if (node.k === 'Ref' && typeof node.n === 'string' && scope.has(node.n)) return literal(scope.get(node.n));
  return Object.fromEntries(Object.entries(ast).map(([key, item]) => [key, substitute(item, scope)]));
}

/** Expression kinds that compute a value from their operands alone. */
const PURE = new Set([
  'Str',
  'Num',
  'Bool',
  'Null',
  'Ph',
  'Arr',
  'Obj',
  'Member',
  'Index',
  'BinOp',
  'UnaryOp',
  'Ternary',
]);

/**
 * Whether `ast` reads nothing but its operands, the references `refs` allows,
 * and, with `components`, calls of those components: no state, query, function
 * or action, so its value stays while they stay.
 */
function pure(ast: unknown, refs: (kind: string, name: string) => boolean, components?: object): boolean {
  if (!ast || typeof ast !== 'object') return true;
  if (Array.isArray(ast)) return ast.every((item) => pure(item, refs, components));
  const node = ast as { k?: unknown; n?: unknown; name?: unknown; args?: unknown; mappedProps?: object };
  if (typeof node.k !== 'string') return false;
  if (node.k === 'Ref' || node.k === 'StateRef' || node.k === 'RuntimeRef') return refs(node.k, String(node.n));
  if (node.k === 'Comp') {
    // A component call holds its arguments twice: in order, and named by prop.
    return (
      !!components &&
      !!node.mappedProps &&
      Object.hasOwn(components, String(node.name)) &&
      pure(node.args, refs, components) &&
      pure(Object.values(node.mappedProps), refs, components)
    );
  }
  if (!PURE.has(node.k)) return false;
  for (const key in node)
    if (key !== 'k' && !pure((node as Record<string, unknown>)[key], refs, components)) return false;
  return true;
}

type EvalCtx = Parameters<typeof evaluateRoot>[1];
/** Evaluated `@Each` rows by template, then by position and item, from one render to the next. */
export type EachMemo = Map<string, Map<string, unknown>>;
const EACH_ITEMS = '\u0000each';

/**
 * A template's key. A component call holds its arguments twice, in order and
 * named by prop, and lang-core evaluates the named ones, so the ordered ones
 * are left out: with both, the key doubles at each level of nesting.
 */
const templateKey = (args: ASTNode[]) =>
  JSON.stringify(args, function (this: { mappedProps?: unknown }, key, value: unknown) {
    return key === 'args' && this.mappedProps ? undefined : value;
  });

/**
 * `root` with each `@Each` whose template reads only its item replaced by its
 * evaluated rows: a row whose item and template are unchanged since the last
 * render is the same object, and only new or changed rows evaluate. lang-core
 * evaluates every row of every `@Each` again on each chunk, and a list that
 * streams in grows by a row or two per chunk. A row is the element lang-core's
 * own evaluation gives, marked as having no dynamic props so the evaluator
 * passes it through. An `@Each` that fails or reports an error is left to
 * lang-core.
 */
export function reuseEaches(root: ElementNode, evalCtx: EvalCtx, memo: EachMemo, next: EachMemo): ElementNode {
  const { ctx } = evalCtx;
  const components = (evalCtx.library as { components: object }).components;
  const errors = evalCtx.errors ?? [];
  // The rows kept for the next render; past MAX_EVALUATIONS, lang-core evaluates the rest.
  let kept = 0;
  const each = (node: CompNode): unknown[] | null => {
    if (node.args.length < 3) return null;
    const [items, name, template] = node.args as [ASTNode, ASTNode, ASTNode];
    const item = name.k === 'Ref' ? name.n : name.k === 'Str' ? name.v : '';
    if (!item || !pure(items, () => true) || !pure(template, (k, n) => k === 'Ref' && n === item, components)) {
      return null;
    }
    const reported = errors.length;
    const rows: unknown[] = [];
    try {
      // A list that fails or reports an error is left to lang-core, which reports it once.
      const list = evaluate(items, ctx);
      if (!Array.isArray(list) || errors.length !== reported || kept + list.length > MAX_EVALUATIONS) {
        errors.length = reported;
        return null;
      }
      kept += list.length;
      const key = templateKey(node.args.slice(1));
      const old = memo.get(key);
      let fresh = next.get(key);
      if (!fresh) next.set(key, (fresh = new Map()));
      for (let i = 0; i < list.length; i++) {
        const value = list[i];
        const id = `${i}\u0001${JSON.stringify(value)}`;
        let row = old?.get(id) ?? fresh.get(id);
        if (row === undefined) {
          const before = errors.length;
          const single = evaluate(
            { k: 'Comp', name: 'Each', args: [{ k: 'Ref', n: EACH_ITEMS }, name, template] } as ASTNode,
            { ...ctx, resolveRef: (ref: string) => (ref === EACH_ITEMS ? [value] : ctx.resolveRef(ref)) },
            { library: evalCtx.library },
          ) as unknown[];
          row = single[0];
          if (isElementNode(row)) row = { ...evaluateElementProps(row, evalCtx), hasDynamicProps: false };
          if (errors.length !== before) {
            rows.push(row);
            continue;
          }
        }
        fresh.set(id, row);
        rows.push(row);
      }
    } catch {
      errors.length = reported;
      return null;
    }
    return rows;
  };
  const prop = (value: unknown): unknown => {
    if (isComp(value)) return value.name === 'Each' ? (each(value) ?? value) : value;
    if (Array.isArray(value)) {
      const out = value.map(prop);
      return out.some((item, i) => item !== value[i]) ? out : value;
    }
    return isElementNode(value) ? element(value) : value;
  };
  const element = (el: ElementNode): ElementNode => {
    if (el.hasDynamicProps === false) return el;
    let props: Record<string, unknown> | null = null;
    for (const name in el.props) {
      const value = prop(el.props[name]);
      if (value !== el.props[name]) (props ??= { ...el.props })[name] = value;
    }
    return props ? { ...el, props } : el;
  };
  return element(root);
}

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
  const { library } = options;
  let lenient: OpenUILibrary['spec']['schema'] | undefined;
  /** A parser for a message that is still streaming (lenient) or has ended (strict). */
  const parser = (strict: boolean) =>
    createStreamingParser(strict ? library.spec.schema : (lenient ??= streamingSchema(library)), library.spec.root);
  // The library's spec is read at the first view, never here: an app makes its
  // bridge while its data module loads, and a library extended with zod
  // components makes its spec on first read (library.ts `extendLibrary`).
  let bindings: ReturnType<typeof bindingContext> | undefined;
  const reactive = () => (bindings ??= bindingContext(library));
  const sessions = new Map<string, Session>();
  const clock = options.now ?? (() => 0);

  const session = (message: string): Session => {
    let s = sessions.get(message);
    if (!s) {
      s = {
        parser: parser(false),
        strict: false,
        framer: new Framer(),
        guard: new NestingGuard(),
        result: null,
        guardErrors: [],
        runtime: createRuntime(library, { tools: options.tools }),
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
    const guardErrors = [...s.guardErrors];
    const t0 = clock();
    // Only nested `@Each`s expand past the program's own size, so the counted
    // (slower) lookup is used only when the program has two or more.
    const nested = s.content.indexOf('@Each') !== s.content.lastIndexOf('@Each');
    const budget = evaluationBudget(ctx.functions ?? {}, nested);
    let root: ElementNode | null = null;
    const evalCtx: EvalCtx = {
      ctx: { ...ctx, functions: budget.functions },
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
    s.runtime.indexFields(
      flat.tables.form.flatMap((row) => {
        const field = flat.fields.get(row.node);
        return field ? [{ ...field, value: row.value }] : [];
      }),
    );
    const errors = [
      ...guardErrors,
      ...result.meta.errors.map((e) => toError(e, 'parser')),
      ...evalErrors.map((e) => toError(e, 'runtime')),
      ...s.runtime.takeErrors(),
      ...s.runtime.toolErrors(),
      ...flat.errors,
      ...s.actionErrors,
    ];
    if (s.done && !root && result.meta.errors.every((e) => e.code !== 'no-root')) {
      errors.push(
        toError({ code: 'no-root', component: '', path: '', message: 'the program has no root component' }, 'parser'),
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
    }
    const prev = s.snapshot;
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
        evalMs: t1 - t0,
        flattenMs: t2 - t1,
      },
      ticking,
      loading: s.runtime.loading,
    };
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
      // A new stream for this message: a fresh parser; typed values and state stay.
      s.parser = parser(done);
      s.strict = done;
      s.chunks = 0;
    }
    if (content === s.content && done === s.done && s.snapshot && s.result) {
      // A query result or a mutation that settled since changes the page.
      return s.rendered === s.runtime.version ? s.snapshot : render(message, s, s.result, 0);
    }
    if (done && !s.strict) {
      // The finished message parses once more against the library's own schema,
      // so a prop the streaming schema let wait is required again.
      s.parser = parser(true);
      s.strict = true;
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
    try {
      return s.parser.set(program, done);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      s.parser = parser(s.strict);
      s.guardErrors.push(guardError('too-deep', 'parsing the program overflowed the stack; nothing is drawn'));
      return s.parser.set('', done);
    }
  }

  const bridge: OpenUIBridge = {
    view(message, text, done, base = '') {
      const s = session(message);
      const content = s.framer.push(text, !done);
      if (!base) return update(message, content, done);
      if (!done) {
        // The previous page stays while the patch streams (language.md §7),
        // its controls disabled as a streaming message's are (§4.6). The copy
        // is kept, so an unchanged base returns the same object.
        const previous = sessions.get(base)?.snapshot;
        if (!previous) return update(message, '', false);
        if (s.frozen?.from !== previous) {
          s.frozen = {
            from: previous,
            view: { ...previous, nodes: previous.nodes.map((n) => ({ ...n, disabled: true })) },
          };
        }
        return s.frozen.view;
      }
      const baseProgram = bridge.program(base);
      const key = `${base}\u0000${baseProgram}\u0000${content}`;
      if (s.merged?.key !== key) {
        // The merged page goes on from the state the person left on the base
        // page (§5.1: parsing again never overwrites what the user produced).
        // A revised patch over the same base keeps the edited page's state; a
        // different base starts fresh from that base's state.
        const switchedBase = s.merged !== null && s.merged.base !== base;
        if (switchedBase) {
          s.runtime = createRuntime(library, { tools: options.tools });
          s.submitted.clear();
          s.timers.clear();
          s.eaches.clear();
          s.memo = new Map();
          s.actionErrors = [];
        }
        const from = s.merged === null || switchedBase ? sessions.get(base)?.runtime : undefined;
        // Garbage collection starts at the `root` statement; a program without one
        // keeps every statement (language.md §7).
        s.merged = { base, key, text: mergeStatements(baseProgram, content, 'root') };
        if (from) s.runtime.adopt(from.exportState());
      }
      return update(message, s.merged.text, true);
    },
    async act(message, node, kind, value) {
      const s = sessions.get(message);
      const seq = (s?.runtime.events.length ?? 0) + 1;
      const result = s?.result;
      if (!s?.flat || !result) return { seq, ok: false, error: `no message ${message}` };
      // Controls are disabled while the message streams (language.md §4.6); edits wait with presses.
      if (!s.done) return { seq, ok: false, error: 'controls wait for the stream to end' };
      const rerender = () => render(message, s, s.result ?? result, 0);
      let error = '';
      if (kind === 'edit' && node === '') {
        // The renderer's clock: "tick" is one second; anything else (its
        // "refresh" while queries load) only renders what settled since.
        if (value === 'tick') tick(s);
      } else if (kind === 'edit') {
        const field = s.flat.fields.get(node);
        if (!field) return { seq, ok: false, error: `${node} is not a field` };
        const row = s.flat.tables.form.find((r) => r.node === node);
        if (row?.kind === 'timer' && isTimerCommand(value)) timer(s, row, field, value);
        else s.runtime.setField(field.form, field.name, value, field);
      } else {
        const pressable = s.flat.pressables.get(node);
        if (!pressable) return { seq, ok: false, error: `${node} has no action` };
        s.actionErrors = [];
        const planNow = livePlan(s, result, pressable, node);
        let plan = pressable.plan;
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
          const before = s.runtime.version;
          const go = await s.runtime.step(step, { node, label: pressable.label, form: pressable.form });
          if (!go) {
            failed = step.type === 'run' ? step.statementId : '';
            break;
          }
          if (s.runtime.version !== before) plan = planNow();
        }
        s.actionErrors = s.runtime.takeErrors();
        if (failed) {
          const why = [...s.actionErrors, ...s.runtime.toolErrors()].find((e) => e.statementId === failed);
          error = why?.message || `the mutation ${failed} failed`;
        }
      }
      rerender();
      return { seq: s.runtime.events.length, ok: !error, error };
    },
    program: (message) => sessions.get(message)?.content ?? '',
    forget: (message) => void sessions.delete(message),
    sources: {
      openuiStream: ([url, run]) => streamProgram(url, run),
      openuiView: ([message, text, done, base]) => bridge.view(message, text, done, base),
      openuiAct: ([message, node, kind, value]) => bridge.act(message, node, kind === 'edit' ? 'edit' : 'press', value),
    },
  };
  return bridge;
}

/**
 * An event `exactStream` hands its mapper. The host ends every stream with an
 * `error` event that carries a `kind` (`Network` when the connection closed);
 * a server's own `event: error` has none.
 */
export type StreamEvent = { type: string; data: string; kind?: string; message?: string };

/**
 * Why a stream stopped before its `end` event, from the host's closing `error`
 * event, or "" for any other event.
 */
export function interrupted(event: StreamEvent): string {
  return event.type === 'error' && event.kind !== undefined ? 'interrupted' : '';
}

/**
 * Reads an OpenUI Lang stream as server-sent events through Exact's
 * `exactStream`, folding each `data` event's `t` field into the text. An `end`
 * event ends it; a server's `error` event, or a connection that closes before
 * `end`, leaves it not done, with `error` saying why. `run` 0 asks for nothing.
 */
type ExactStreamFetch = (
  url: string,
  init: { exactStream: (event: StreamEvent) => OpenUIStream },
) => Promise<OpenUIStream>;

export function streamProgram(url: string, run: number): Promise<OpenUIStream> | OpenUIStream {
  if (run === 0) return { text: '', done: false, chunks: 0, error: '' };
  const state: OpenUIStream = { text: '', done: false, chunks: 0, error: '' };
  const at = url.includes('?') ? '&' : '?';
  const hostFetch = (globalThis as unknown as { fetch: ExactStreamFetch }).fetch;
  return hostFetch(`${url}${at}run=${run}`, {
    exactStream: (event: StreamEvent) => foldStreamEvent(state, event),
  });
}

/** A server `error` event's reason: its data's `message`, the raw data when that is not JSON, or "interrupted". */
function serverError(data: string): string {
  try {
    const message = (JSON.parse(data) as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message !== '' ? message : 'interrupted';
  } catch {
    return data.trim() || 'interrupted';
  }
}

/**
 * Folds one `exactStream` event of an OpenUI Lang SSE stream into `state`, and
 * returns a copy: `message` events add text, `end` sets `done`, and a server's
 * `error` event or the host's closing one sets `error`.
 */
export function foldStreamEvent(state: OpenUIStream, event: StreamEvent): OpenUIStream {
  if (state.done || state.error !== '') return { ...state };
  const cut = interrupted(event);
  if (cut !== '') state.error = cut;
  else if (event.type === 'end') state.done = true;
  else if (event.type === 'error') state.error = serverError(event.data);
  else if (event.type === 'message' && event.data !== '') {
    state.text += (JSON.parse(event.data) as { t: string }).t;
    state.chunks += 1;
  }
  return { ...state };
}
