// The interactive state of one message: its `$variables`, the values typed
// into its fields, and the host events its actions sent. An action runs here,
// at tap time, never while a view renders.
import {
  createStore,
  evaluate,
  type ActionStep,
  type EvaluationContext,
  type ParseResult,
  type Store,
} from '@openuidev/lang-core';
import type { OpenUILibrary } from '../library/types.ts';
import type { HostEvent, OpenUIError, StateEntry } from '../schema.ts';

/** Where an action came from: the pressed node, its label, its enclosing form. */
export type ActionSource = { node: string; label: string; form: string };

/** Answers a Query or Mutation tool call (language.md §6.4). Case-sensitive names. */
export type ToolProvider = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

export interface OpenUIRuntime {
  readonly store: Store;
  /** Applies a parse result's state defaults; a value the person changed is kept. */
  sync(result: ParseResult): void;
  /** The evaluation context the evaluator reads state and functions through. */
  context(): EvaluationContext;
  /** The value typed into a field, by its form scope and name. */
  field(form: string, name: string): string | undefined;
  /** Records a typed value; `binding` is the `$variable` the field is bound to. */
  setField(form: string, name: string, value: string, binding?: string): void;
  /**
   * Runs one step of an action plan. Returns false when the step stops the
   * plan. The caller evaluates the plan again before each step, so a step
   * reads the state that the steps before it left.
   */
  step(step: ActionStep, source: ActionSource): Promise<boolean>;
  /** Grows by one each time the store or a typed value changes. */
  readonly version: number;
  /** Every host event so far, oldest first. */
  readonly events: readonly HostEvent[];
  /** Runtime errors since the last `takeErrors`. */
  takeErrors(): OpenUIError[];
  /** The store as `{ name, value: JSON }` rows, in name order. */
  state(): StateEntry[];
}

export type RuntimeOptions = { tools?: ToolProvider };

const fieldKey = (form: string, name: string) => `${form}\u0000${name}`;

export function createRuntime(library: OpenUILibrary, options: RuntimeOptions = {}): OpenUIRuntime {
  const store = createStore();
  const fields = new Map<string, string>();
  const events: HostEvent[] = [];
  let errors: OpenUIError[] = [];
  let defaults: Record<string, unknown> = {};

  const functions = Object.fromEntries(
    Object.entries(library.spec.schema.functions ?? {}).map(([name, schema]) => [
      name,
      { ...schema, fn: library.functions[name] ?? (() => null) },
    ]),
  );
  const context = (): EvaluationContext => ({
    getState: (name) => store.get(name) ?? null,
    resolveRef: () => null,
    functions,
    actions: library.spec.schema.actions,
    reportError: (message) =>
      errors.push({
        source: 'runtime',
        code: 'runtime-error',
        statementId: '',
        component: '',
        path: '',
        message,
        hint: '',
        severity: 'error',
      }),
  });

  const formState = (form: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [key, value] of fields) {
      const [scope, name] = key.split('\u0000') as [string, string];
      if (scope === form) out[name] = value;
    }
    return out;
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

  async function step(s: ActionStep, source: ActionSource): Promise<boolean> {
    switch (s.type) {
      case 'set':
        store.set(s.target, evaluate(s.valueAST, context()) ?? null);
        return true;
      case 'reset':
        for (const target of s.targets) store.set(target, defaults[target] ?? null, { pristine: true });
        return true;
      case 'continue_conversation':
        emit(source, 'continue_conversation', s.message, s.context === undefined ? {} : { context: s.context });
        return true;
      case 'open_url':
        emit(source, 'open_url', s.url, { url: s.url });
        return true;
      case 'custom_action':
        emit(source, s.name, source.label, s.params);
        return true;
      case 'run': {
        // Query and Mutation runs belong to the tool runtime; without a provider the plan stops here.
        if (!options.tools) {
          errors.push({
            source: s.refType,
            code: 'tool-not-found',
            statementId: s.statementId,
            component: s.refType === 'query' ? 'Query' : 'Mutation',
            path: '',
            message: `no tool provider for ${s.statementId}`,
            hint: '',
            severity: 'error',
          });
          return false;
        }
        return true;
      }
    }
  }

  let version = 0;
  store.subscribe(() => {
    version += 1;
  });

  return {
    store,
    sync(result) {
      defaults = result.stateDeclarations ?? {};
      // Keeps the values a person or an action set; replaces defaults nobody touched.
      store.initialize(defaults, {});
    },
    context,
    field: (form, name) => fields.get(fieldKey(form, name)),
    setField(form, name, value, binding) {
      fields.set(fieldKey(form, name), value);
      version += 1;
      if (binding) store.set(binding, value);
    },
    step,
    get version() {
      return version;
    },
    events,
    takeErrors() {
      const taken = errors;
      errors = [];
      return taken;
    },
    state() {
      const snapshot = store.getSnapshot();
      return Object.keys(snapshot)
        .sort()
        .map((name) => ({ name, value: JSON.stringify(snapshot[name] ?? null) }));
    },
  };
}
