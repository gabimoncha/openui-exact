// The interactive state of one message (language.md §5, §6): its `$variables`,
// the values typed into its fields, its queries and mutations, and the host
// events its actions sent. An action runs here, at tap time, never while a
// view renders. Time comes from the host: `tick` is one second of Exact's
// clock, so nothing here calls `setInterval`. Nothing here waits for a query:
// a fetch that settles bumps `version`, and the next view shows it.
import {
  createQueryManager,
  createStore,
  evaluate,
  type ActionStep,
  type EvaluationContext,
  type OpenUIError as LangError,
  type ParseResult,
  type QueryStatementInfo,
  type Store,
  type ValidationError,
} from '@openuidev/lang-core';
import type { OpenUILibrary } from '../library/types.ts';
import type { ErrorSource, HostEvent, OpenUIError, StateEntry } from '../schema.ts';
import { coerce, safeUrl, validate, type FieldType } from './forms.ts';

/** Where an action came from: the pressed node, its label, its enclosing form. */
export type ActionSource = { node: string; label: string; form: string };

/**
 * Answers a Query or Mutation tool call (language.md §6.4). Names are
 * case-sensitive. A tool the host does not have throws lang-core's
 * `ToolNotFoundError`, which reports `tool-not-found`; any other throw reports
 * `tool-error`.
 */
export type ToolProvider = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

/** How a field writes: the `$variable` it is bound to, its value's JSON type, its component's type. */
export type FieldWrite = { binding?: string; type?: FieldType; componentType?: string };

/** A field on the page, as the last flatten drew it: `value` is the text its row shows. */
export type RenderedField = FieldWrite & { form: string; name: string; componentType: string; value: string };

/** What an edit message carries over from the message it edits (language.md §7, §5.1). */
export type RuntimeState = {
  values: Record<string, unknown>;
  written: string[];
  typed: [form: string, name: string, field: Typed][];
  drafts: [key: string, draft: Draft][];
};

export interface OpenUIRuntime {
  /** The `$variable` store the evaluator reads. A new parse can replace it (see `sync`). */
  readonly store: Store;
  /**
   * Applies a parse result: state defaults always (a value a person or an
   * action set is kept); queries and mutations only once the stream ended
   * (language.md §4.6).
   */
  sync(result: ParseResult, streaming: boolean): void;
  /** The evaluation context the evaluator reads state, query results and functions through. */
  context(): EvaluationContext;
  /**
   * The text a field shows instead of its value: what was typed into an
   * unbound field, or into a bound one while its `$variable` still holds what
   * that text meant (an unfinished number, "1."). An action's write ends it.
   */
  field(form: string, name: string, binding?: string): string | undefined;
  /**
   * Records typed text. A bound field writes its `$variable`, as `type`, when
   * the text means a value; otherwise the variable keeps its value.
   */
  setField(form: string, name: string, raw: string, write?: FieldWrite): void;
  /** The fields on the page, so an event carries the untouched ones too. */
  indexFields(fields: Iterable<RenderedField>): void;
  /** A `$variable`'s declared default, or null. */
  declared(name: string): unknown;
  /** Marks a change the runtime cannot see (a refused submit, a Timer), so controls adapt again. */
  touch(): void;
  /** The first failed rule's message for `value`, or "" (language.md §5.4). */
  validate(value: unknown, rules: unknown): string;
  /**
   * Runs one step of an action plan. Returns false when the step stops the
   * plan. The caller evaluates the plan again before each step, so a step
   * reads the state that the steps before it left.
   */
  step(step: ActionStep, source: ActionSource): Promise<boolean>;
  /** One second of the host's clock: runs each query whose refresh interval elapsed. */
  tick(): void;
  /**
   * Fetches again each query whose last fetch failed, as lang-core's
   * `retry()` does; a query that holds its result is left alone.
   */
  retry(): void;
  /** Whether a query refreshes on a timer, so the host's clock must tick. */
  readonly refreshing: boolean;
  /** Whether a query fetch is in flight, so the host should look again soon. */
  readonly loading: boolean;
  /** Grows by one each time the store, a typed value, or a query or mutation result changes. */
  readonly version: number;
  /** Every host event so far, oldest first. */
  readonly events: readonly HostEvent[];
  /** Runtime errors since the last `takeErrors`, without clearing them. */
  peekErrors(): OpenUIError[];
  /** Runtime errors since the last `takeErrors`. */
  takeErrors(): OpenUIError[];
  /** Query and mutation errors, as they stand. */
  toolErrors(): OpenUIError[];
  /** The store as `{ name, value: JSON }` rows, in name order. */
  state(): StateEntry[];
  /** A copy of the store and the typed values, for an edit message to start from. */
  exportState(): RuntimeState;
  /** Starts from another message's state; the two change apart afterwards. */
  adopt(state: RuntimeState): void;
}

export type RuntimeOptions = { tools?: ToolProvider };

/** An unbound field's typed text, and the value it means. */
type Typed = { raw: string; value: unknown; componentType: string };
/** A bound field's typed text, the value its `$variable` held right after, and that variable. */
type Draft = { raw: string; value: unknown; binding: string };

/** The keys of lang-core's query snapshot (language.md §6.1). */
const TOOL_ERRORS = '__openui_errors';
const LOADING = '__openui_loading';

const fieldKey = (form: string, name: string) => `${form}\u0000${name}`;

const runtimeError = (message: string, more: Partial<OpenUIError> = {}): OpenUIError => ({
  source: 'runtime',
  code: 'runtime-error',
  statementId: '',
  component: '',
  path: '',
  message,
  hint: '',
  severity: 'error',
  ...more,
});

const toolNotFound = (source: 'query' | 'mutation', statementId: string) =>
  runtimeError(`no tool provider for ${statementId}`, {
    source,
    code: 'tool-not-found',
    statementId,
    component: source === 'query' ? 'Query' : 'Mutation',
    hint: 'the host gave the renderer no tools',
  });

export const toOpenUIError = (e: ValidationError | LangError, source: ErrorSource = 'runtime'): OpenUIError => ({
  source: 'source' in e ? e.source : source,
  code: e.code,
  statementId: e.statementId ?? '',
  component: e.component ?? '',
  path: e.path ?? '',
  message: e.message,
  hint: 'hint' in e ? (e.hint ?? '') : '',
  severity: e.severity ?? 'error',
});

export function createRuntime(library: OpenUILibrary, options: RuntimeOptions = {}): OpenUIRuntime {
  let store = createStore();
  /** Unbound fields' typed values by form scope, then name; "" is the page-level scope. */
  const typed = new Map<string, Map<string, Typed>>();
  /** Bound fields' drafts, by field key. */
  const drafts = new Map<string, Draft>();
  /** The fields the last flatten drew, by form scope. */
  let rendered = new Map<string, RenderedField[]>();
  const events: HostEvent[] = [];
  let errors: OpenUIError[] = [];
  let version = 0;
  const bump = () => {
    version += 1;
  };
  let unsubscribe = store.subscribe(bump);
  let defaults: Record<string, unknown> = {};
  /** The `$variables` a person or an action wrote; a new parse never drops them. */
  const written = new Set<string>();
  let result: ParseResult | null = null;

  const tools = options.tools;
  const queries = createQueryManager(tools ? { callTool: tools } : null);
  queries.subscribe(bump);
  /** Each refreshing query's interval in seconds and the seconds since its last run. */
  const refresh = new Map<string, { every: number; since: number }>();

  const functions = Object.fromEntries(
    Object.entries(library.spec.schema.functions ?? {}).map(([name, schema]) => [
      name,
      { ...schema, fn: library.functions[name] ?? (() => null) },
    ]),
  );
  const context = (): EvaluationContext => ({
    getState: (name) => store.get(name) ?? null,
    resolveRef: (name) => queries.getMutationResult(name) ?? queries.getResult(name),
    functions,
    ...(library.spec.schema.actions && { actions: library.spec.schema.actions }),
    reportError: (message) => errors.push(runtimeError(message)),
  });

  /** A field's value as an event carries it: the bound variable's, what was typed, or what its row shows. */
  const valueOf = (f: RenderedField): unknown => {
    if (f.binding) return store.get(f.binding) ?? null;
    const own = typed.get(f.form)?.get(f.name);
    return own ? own.value : (coerce(f.value, f.type ?? 'string') ?? null);
  };

  /** A scope's fields as `{ value, componentType }`: the drawn ones, then typed ones no longer drawn. */
  const scope = (form: string, withBound: boolean): Record<string, unknown> => {
    const out = Object.create(null) as Record<string, unknown>;
    for (const f of rendered.get(form) ?? []) {
      if (f.binding && !withBound) continue;
      out[f.name] = { value: valueOf(f), componentType: f.componentType };
    }
    for (const [name, f] of typed.get(form) ?? []) {
      if (!Object.hasOwn(out, name)) out[name] = { value: f.value, componentType: f.componentType };
    }
    return out;
  };

  /**
   * The form state an event carries (language.md §6.3): a form's fields as
   * `{ value, componentType }` under its name; outside a form, the
   * `$variables` with their values and the page-level fields.
   */
  const formState = (form: string): Record<string, unknown> =>
    form ? { [form]: scope(form, true) } : { ...store.getSnapshot(), ...scope('', false) };

  const emit = (source: ActionSource, type: string, message: string, params: Record<string, unknown>) => {
    events.push({
      seq: events.length + 1,
      node: source.node,
      type,
      message,
      params: JSON.stringify(params),
      formName: source.form,
      formState: JSON.stringify(formState(source.form)),
    });
  };

  const write = (name: string, value: unknown, pristine = false) => {
    if (pristine) written.delete(name);
    else written.add(name);
    store.set(name, value, pristine ? { pristine: true } : undefined);
  };

  async function run(s: Extract<ActionStep, { type: 'run' }>): Promise<boolean> {
    if (s.refType === 'query') {
      if (!tools) {
        errors.push(toolNotFound('query', s.statementId));
        return true;
      }
      // The state earlier steps wrote may change the query's arguments, which
      // fetches it already; only an unchanged query is fetched again. A query
      // fetch is sent without waiting, and never stops the plan (§6.3).
      const before = JSON.stringify(queries.getCall?.(s.statementId) ?? null);
      if (result) syncQueries(result.queryStatements);
      if (JSON.stringify(queries.getCall?.(s.statementId) ?? null) === before) queries.invalidate([s.statementId]);
      return true;
    }
    if (!tools) {
      errors.push(toolNotFound('mutation', s.statementId));
      return false;
    }
    const statement = result?.mutationStatements.find((m) => m.statementId === s.statementId);
    const args = statement?.argsAST ? evaluate(statement.argsAST, context()) : {};
    // A failed mutation stops the rest of the plan (§6.3).
    return queries.fireMutation(s.statementId, (args ?? {}) as Record<string, unknown>);
  }

  /** An action's write to `name`, which ends the drafts of the fields bound to it. */
  const actionWrite = (name: string, value: unknown, pristine = false) => {
    let ended = false;
    for (const [key, draft] of drafts) {
      if (draft.binding !== name) continue;
      drafts.delete(key);
      ended = true;
    }
    write(name, value, pristine);
    // A write of the value the store already holds changes nothing the store sees.
    if (ended) bump();
  };

  async function step(s: ActionStep, source: ActionSource): Promise<boolean> {
    switch (s.type) {
      case 'set':
        actionWrite(s.target, evaluate(s.valueAST, context()) ?? null);
        return true;
      case 'reset':
        for (const target of s.targets) actionWrite(target, defaults[target] ?? null, true);
        return true;
      case 'continue_conversation':
        emit(source, 'continue_conversation', s.message, s.context === undefined ? {} : { context: s.context });
        return true;
      case 'open_url': {
        const url = safeUrl(s.url, { allowMailTel: true });
        if (url) emit(source, 'open_url', '', { url });
        return true;
      }
      case 'custom_action':
        emit(source, s.name, '', s.params);
        return true;
      case 'run':
        return run(s);
    }
  }

  /**
   * Store keys a discarded prefix declared (a half-written `$name`, or a
   * statement that turned out to be a query) leave, unless someone wrote them:
   * a stream must give the store a fresh parse of the same text gives.
   */
  function dropStale(next: Record<string, unknown>): void {
    const snapshot = store.getSnapshot();
    const stale = Object.keys(snapshot).filter((key) => !(key in next) && !written.has(key));
    if (!stale.length) return;
    replaceStore(Object.fromEntries(Object.entries(snapshot).filter(([key]) => !stale.includes(key))));
  }

  /** A new store holding `values`; the ones someone wrote stay written. */
  function replaceStore(values: Record<string, unknown>): void {
    unsubscribe();
    store = createStore();
    for (const [key, value] of Object.entries(values)) {
      store.set(key, value, written.has(key) ? undefined : { pristine: true });
    }
    unsubscribe = store.subscribe(bump);
    bump();
  }

  /**
   * Query statements as the manager runs them: refresh timers are ours, on the
   * host's clock. Without a tool provider no query can run: each keeps its
   * defaults with no error, as the spec's Level 1 fixtures expect, and no
   * refresh starts the clock; an explicit `@Run` of one reports `tool-not-found`.
   */
  function syncQueries(statements: QueryStatementInfo[]): void {
    if (!tools) {
      refresh.clear();
      return;
    }
    const ctx = context();
    const live = new Set<string>();
    for (const q of statements) {
      const every = q.refreshAST ? evaluate(q.refreshAST, ctx) : null;
      if (typeof every !== 'number' || !(every > 0)) continue;
      live.add(q.statementId);
      const timer = refresh.get(q.statementId);
      if (timer) timer.every = every;
      else refresh.set(q.statementId, { every, since: 0 });
    }
    for (const id of refresh.keys()) if (!live.has(id)) refresh.delete(id);
    queries.evaluateStatements(
      statements.map((q) => ({ ...q, refreshAST: null })),
      ctx,
    );
  }

  return {
    get store() {
      return store;
    },
    sync(next, streaming) {
      result = next;
      defaults = next.stateDeclarations ?? {};
      dropStale(defaults);
      // Keeps the values a person or an action set; replaces defaults nobody touched.
      store.initialize(defaults, {});
      if (streaming) return;
      syncQueries(next.queryStatements);
      queries.registerMutations(
        next.mutationStatements.map((m) => ({
          statementId: m.statementId,
          toolName: m.toolAST ? String(evaluate(m.toolAST, context()) ?? '') : '',
        })),
      );
    },
    context,
    field(form, name, binding) {
      if (!binding) return typed.get(form)?.get(name)?.raw;
      const draft = drafts.get(fieldKey(form, name));
      return draft && Object.is(store.get(binding), draft.value) ? draft.raw : undefined;
    },
    indexFields(fields) {
      rendered = new Map();
      for (const f of fields) {
        const list = rendered.get(f.form);
        if (list) list.push(f);
        else rendered.set(f.form, [f]);
      }
    },
    setField(form, name, raw, { binding, type = 'string', componentType = '' } = {}) {
      const value = coerce(raw, type);
      if (binding) {
        if (value !== undefined) write(binding, value);
        drafts.set(fieldKey(form, name), { raw, value: store.get(binding), binding });
        bump();
        return;
      }
      let fields = typed.get(form);
      if (!fields) typed.set(form, (fields = new Map()));
      fields.set(name, { raw, value: value ?? null, componentType });
      bump();
    },
    declared: (name) => defaults[name] ?? null,
    touch: bump,
    validate,
    step,
    tick() {
      for (const [id, timer] of refresh) {
        timer.since += 1;
        if (timer.since < timer.every) continue;
        timer.since = 0;
        queries.invalidate([id]);
      }
    },
    retry() {
      const toolErrors = queries.getSnapshot()[TOOL_ERRORS];
      const failed = [
        ...new Set(toolErrors.filter((e) => e.source === 'query' && e.statementId).map((e) => e.statementId!)),
      ];
      // lang-core's `invalidate([])` fetches every query: with none failed, nothing runs.
      if (!failed.length) return;
      queries.invalidate(failed);
      bump();
    },
    get refreshing() {
      return refresh.size > 0;
    },
    get loading() {
      return queries.getSnapshot()[LOADING].length > 0;
    },
    get version() {
      return version;
    },
    events,
    peekErrors: () => [...errors],
    takeErrors() {
      const taken = errors;
      errors = [];
      return taken;
    },
    toolErrors: () => queries.getSnapshot()[TOOL_ERRORS].map((e) => toOpenUIError(e)),
    state() {
      const snapshot = store.getSnapshot();
      return Object.keys(snapshot)
        .sort()
        .map((name) => ({ name, value: JSON.stringify(snapshot[name] ?? null) }));
    },
    exportState: () => ({
      values: { ...store.getSnapshot() },
      written: [...written],
      typed: [...typed].flatMap(([form, fields]) =>
        [...fields].map(([name, f]) => [form, name, { ...f }] as [string, string, Typed]),
      ),
      drafts: [...drafts].map(([key, d]) => [key, { ...d }] as [string, Draft]),
    }),
    adopt(state) {
      written.clear();
      for (const name of state.written) written.add(name);
      replaceStore(state.values);
      typed.clear();
      for (const [form, name, f] of state.typed) {
        let fields = typed.get(form);
        if (!fields) typed.set(form, (fields = new Map()));
        fields.set(name, { ...f });
      }
      drafts.clear();
      for (const [key, d] of state.drafts) drafts.set(key, { ...d });
    },
  };
}
