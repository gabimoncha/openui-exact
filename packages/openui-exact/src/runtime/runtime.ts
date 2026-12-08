// The interactive state of one message (language.md §5, §6): its `$variables`,
// the values typed into its fields, its queries and mutations, and the host
// events its actions sent. An action runs here, at tap time, never while a
// view renders. Time comes from the host: `tick` is one second of Exact's
// clock, so nothing here calls `setInterval`.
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
} from '@openuidev/lang-core';
import type { OpenUILibrary } from '../library/types.ts';
import type { HostEvent, OpenUIError, StateEntry } from '../schema.ts';
import { coerce, timerRunningKey, validate, type FieldType } from './forms.ts';

const TIMER_RUNNING = timerRunningKey('');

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
  /** The text typed into a field, by its form scope ("" for page-level) and name. */
  field(form: string, name: string): string | undefined;
  /** Records typed text; a bound field writes its `$variable` instead, as `type`. */
  setField(form: string, name: string, raw: string, write?: FieldWrite): void;
  /** The page's bound fields, as the last flatten found them; a form's event carries those in its form. */
  bindFields(fields: Iterable<{ form: string; name: string; binding?: string; componentType: string }>): void;
  /** A `$variable`'s declared default, or null. */
  declared(name: string): unknown;
  /** Marks a change the runtime cannot see (a refused submit), so controls adapt again. */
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
  /** Whether a query refreshes on a timer, so the host's clock must tick. */
  readonly refreshing: boolean;
  /** Whether a tool call is in flight. */
  readonly busy: boolean;
  /** Resolves once no tool call is in flight, follow-up fetches included. */
  settled(): Promise<void>;
  /** Grows by one each time the store, a typed value, or a query or mutation result changes. */
  readonly version: number;
  /** Every host event so far, oldest first. */
  readonly events: readonly HostEvent[];
  /** Runtime errors since the last `takeErrors`. */
  takeErrors(): OpenUIError[];
  /** Query and mutation errors, as they stand. */
  toolErrors(): OpenUIError[];
  /** The store as `{ name, value: JSON }` rows, in name order. */
  state(): StateEntry[];
}

export type RuntimeOptions = { tools?: ToolProvider };

/** A typed field: the text as typed, and the value it means. */
type Field = { raw: string; value: unknown; componentType: string };

/** The key of lang-core's query snapshot that lists query and mutation errors (language.md §6.1). */
const TOOL_ERRORS = '__openui_errors';

/** Fields as an event's form state holds them. A Timer's running flag is the runtime's, not a field. */
const wrap = (fields: Map<string, Field> | undefined) =>
  Object.fromEntries(
    [...(fields ?? [])]
      .filter(([name]) => !name.endsWith(TIMER_RUNNING))
      .map(([name, f]) => [name, { value: f.value, componentType: f.componentType }]),
  );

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

const fromLang = (e: LangError): OpenUIError => ({
  source: e.source,
  code: e.code,
  statementId: e.statementId ?? '',
  component: e.component ?? '',
  path: e.path ?? '',
  message: e.message,
  hint: e.hint ?? '',
  severity: e.severity ?? 'error',
});

export function createRuntime(library: OpenUILibrary, options: RuntimeOptions = {}): OpenUIRuntime {
  let store = createStore();
  /** Fields by form scope, then name; "" is the page-level scope. */
  const forms = new Map<string, Map<string, Field>>();
  /** Bound fields by form scope, then name: their `$variable` and component type. */
  const bound = new Map<string, Map<string, { binding: string; componentType: string }>>();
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

  // Tool calls in flight, so `settled` can wait for them.
  const inFlight = new Set<Promise<unknown>>();
  const tools = options.tools;
  const queries = createQueryManager(
    tools
      ? {
          callTool(tool, args) {
            const call = tools(tool, args);
            inFlight.add(call);
            const done = () => void inFlight.delete(call);
            call.then(done, done);
            return call;
          },
        }
      : null,
  );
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
    actions: library.spec.schema.actions,
    reportError: (message) => errors.push(runtimeError(message)),
  });

  /**
   * The form state an event carries (language.md §6.3): a form's fields as
   * `{ value, componentType }` under its name, bound ones with their
   * `$variable`'s value; outside a form, the `$variables` with their values
   * and the page-level fields.
   */
  const formState = (form: string): Record<string, unknown> => {
    if (!form) return { ...store.getSnapshot(), ...wrap(forms.get('')) };
    const fields = Object.fromEntries(
      [...(bound.get(form) ?? [])].map(([name, f]) => [
        name,
        { value: store.get(f.binding) ?? null, componentType: f.componentType },
      ]),
    );
    return { [form]: { ...fields, ...wrap(forms.get(form)) } };
  };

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
      // A query fetch is sent without waiting, and never stops the plan (§6.3).
      queries.invalidate([s.statementId]);
      return true;
    }
    if (!tools) {
      errors.push(
        runtimeError(`no tool provider for ${s.statementId}`, {
          source: 'mutation',
          code: 'tool-not-found',
          statementId: s.statementId,
          component: 'Mutation',
        }),
      );
      return false;
    }
    const statement = result?.mutationStatements.find((m) => m.statementId === s.statementId);
    const args = statement?.argsAST ? evaluate(statement.argsAST, context()) : {};
    // A failed mutation stops the rest of the plan (§6.3).
    return queries.fireMutation(s.statementId, (args ?? {}) as Record<string, unknown>);
  }

  async function step(s: ActionStep, source: ActionSource): Promise<boolean> {
    switch (s.type) {
      case 'set':
        write(s.target, evaluate(s.valueAST, context()) ?? null);
        return true;
      case 'reset':
        for (const target of s.targets) write(target, defaults[target] ?? null, true);
        return true;
      case 'continue_conversation':
        emit(source, 'continue_conversation', s.message, s.context === undefined ? {} : { context: s.context });
        return true;
      case 'open_url':
        emit(source, 'open_url', '', { url: s.url });
        return true;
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
    unsubscribe();
    const kept = createStore();
    for (const key of Object.keys(snapshot)) {
      if (stale.includes(key)) continue;
      kept.set(key, snapshot[key], written.has(key) ? undefined : { pristine: true });
    }
    store = kept;
    unsubscribe = store.subscribe(bump);
    bump();
  }

  /** Query statements as the manager runs them: refresh timers are ours, on the host's clock. */
  function syncQueries(statements: QueryStatementInfo[]): void {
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
    field: (form, name) => forms.get(form)?.get(name)?.raw,
    bindFields(fields) {
      bound.clear();
      for (const { form, name, binding, componentType } of fields) {
        if (!form || !binding) continue;
        let scope = bound.get(form);
        if (!scope) bound.set(form, (scope = new Map()));
        scope.set(name, { binding, componentType });
      }
    },
    setField(form, name, raw, { binding, type = 'string', componentType = '' } = {}) {
      const value = coerce(raw, type);
      if (binding) {
        write(binding, value);
        return;
      }
      let fields = forms.get(form);
      if (!fields) forms.set(form, (fields = new Map()));
      fields.set(name, { raw, value, componentType });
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
    get refreshing() {
      return refresh.size > 0;
    },
    get busy() {
      return inFlight.size > 0;
    },
    async settled() {
      // A fetch that finishes can start the fetches that wait on it, a turn later.
      for (let idle = 0; idle < 3;) {
        if (inFlight.size) {
          idle = 0;
          await Promise.allSettled(inFlight);
        } else idle += 1;
        await Promise.resolve();
      }
    },
    get version() {
      return version;
    },
    events,
    takeErrors() {
      const taken = errors;
      errors = [];
      return taken;
    },
    toolErrors: () => queries.getSnapshot()[TOOL_ERRORS].map(fromLang),
    state() {
      const snapshot = store.getSnapshot();
      return Object.keys(snapshot)
        .sort()
        .map((name) => ({ name, value: JSON.stringify(snapshot[name] ?? null) }));
    },
  };
}
