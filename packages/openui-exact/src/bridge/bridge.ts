// The bridge between an Exact data module and Contract. For each message it
// keeps one lang-core streaming parser and one runtime. `view` takes the text
// streamed so far and answers the snapshot Contract renders; `act` runs a press
// or an edit and the consumer's mutation then refreshes the view.
import {
  createStreamingParser,
  evaluateElementProps,
  evaluateRoot,
  isElementNode,
  markReactive,
  mergeStatements,
  type ActionPlan,
  type ElementNode,
  type EvaluationContext,
  type OpenUIError as LangError,
  type ParseResult,
  type StreamParser,
  type ValidationError,
} from '@openuidev/lang-core';
import type { Families, OpenUILibrary } from '../library/types.ts';
import { finite, isTimerCommand, timerEdit, timerRunningKey, type TimerCommand } from '../runtime/forms.ts';
import { createRuntime, type OpenUIRuntime, type ToolProvider } from '../runtime/runtime.ts';
import type { ActionKind, ErrorSource, OpenUIAck, OpenUIError, OpenUIStream, OpenUIView } from '../schema.ts';
import { flatten, type AdapterMemo, type FieldRef, type Flat } from './flatten.ts';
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
   * host's clock for the whole message (running Timers, refreshing queries).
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
    /** The view, or once the queries the stream's end started settle, a promise of it. */
    openuiView(args: OpenUISourceArgs['openuiView']): Promise<OpenUIView> | OpenUIView;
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
  /** The program (markers stripped) the parser holds. */
  content: string;
  done: boolean;
  chunks: number;
  revision: number;
  flat: Flat | null;
  snapshot: OpenUIView | null;
  /** Errors from the last action, kept until the next one. */
  actionErrors: OpenUIError[];
  /** The merged program text for an edit, once its stream ended. */
  merged: string | null;
  /** The runtime's version the snapshot was made at; a later one renders again. */
  rendered: number;
  /** Forms whose submit was refused for a field that failed its rules. */
  submitted: Set<string>;
  /** Each unbound Timer's starting seconds, by field key, for its reset. */
  timers: Map<string, number>;
  /** The `unknown-component` errors `onUnknownComponent` saw, by component and statement. */
  unknown: Set<string>;
};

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

/** The element with `componentId` in a parsed (not yet evaluated) tree. */
function findElement(root: ElementNode | null, componentId: string): ElementNode | null {
  if (!root || !componentId) return null;
  const queue: unknown[] = [root];
  for (let at = 0; at < queue.length; at++) {
    const value = queue[at];
    if (isElementNode(value)) {
      if (value.componentId === componentId) return value;
      queue.push(...Object.values(value.props));
    } else if (Array.isArray(value)) queue.push(...value);
    else if (value && typeof value === 'object') queue.push(...Object.values(value));
  }
  return null;
}

/** The schema context lang-core's evaluator reads: which props are `$binding<T>`. */
function bindingContext(library: OpenUILibrary) {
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
  return { components } as never;
}

/**
 * The schema a streaming message parses with: each required prop an adapter
 * names in `streaming` takes that value as its default, so lang-core keeps the
 * component instead of dropping it until the prop arrives. The library's own
 * schema when no adapter names one.
 */
export function streamingSchema(library: OpenUILibrary): OpenUILibrary['spec']['schema'] {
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
  return copy ?? schema;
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
        content: '',
        done: false,
        chunks: 0,
        revision: 0,
        flat: null,
        snapshot: null,
        actionErrors: [],
        merged: null,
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
    const running = s.runtime.field(form, timerRunningKey(name)) === 'true';
    const key = `${form}\u0000${name}`;
    const seconds = finite(binding ? s.runtime.store.get(binding) : Number(row.value));
    if (!binding && !s.timers.has(key)) s.timers.set(key, seconds);
    const initial = binding ? finite(s.runtime.declared(binding)) : (s.timers.get(key) ?? seconds);
    const next = timerEdit(command, { seconds, running, initial });
    s.runtime.setField(form, name, String(next.seconds), { ...field, type: binding ? 'number' : field.type });
    s.runtime.setField(form, timerRunningKey(name), next.running ? 'true' : '');
  }

  /** One second of the host's clock: every running Timer counts down, due queries refresh. */
  function tick(s: Session): void {
    for (const row of s.flat?.tables.form ?? []) {
      const field = s.flat?.fields.get(row.node);
      if (row.kind !== 'timer' || !field) continue;
      if (s.runtime.field(field.form, timerRunningKey(field.name)) === 'true') timer(s, row, field, 'tick');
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
    try {
      root = evaluateRoot(result, {
        ctx: { ...ctx, functions: budget.functions },
        library: reactive(),
        store: s.runtime.store,
        errors: evalErrors,
      });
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
    const t1 = clock();
    options.inspect?.(message, { result, root, ctx });
    const flat = flatten({
      root,
      library,
      message,
      streaming: !s.done,
      ctx,
      field: (form, name) => s.runtime.field(form, name),
      submitted: (form) => s.submitted.has(form),
      stateVersion: s.runtime.version,
      memo: s.memo,
    });
    const t2 = clock();
    s.runtime.bindFields(flat.fields.values());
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
      s.done &&
      (s.runtime.refreshing ||
        flat.tables.form.some(
          (r) => r.kind === 'timer' && s.runtime.field(r.form, timerRunningKey(r.name)) === 'true',
        ));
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
        // The previous page stays while the patch streams (language.md §7).
        const previous = sessions.get(base)?.snapshot;
        return previous ?? update(message, '', false);
      }
      // Garbage collection starts at the `root` statement; a program without one
      // keeps every statement (language.md §7).
      s.merged ??= mergeStatements(bridge.program(base), content, 'root');
      return update(message, s.merged, true);
    },
    async act(message, node, kind, value) {
      const s = sessions.get(message);
      const seq = (s?.runtime.events.length ?? 0) + 1;
      const result = s?.result;
      if (!s?.flat || !result) return { seq, ok: false, error: `no message ${message}` };
      // Controls are disabled while the message streams (language.md §4.6); edits wait with presses.
      if (!s.done) return { seq, ok: false, error: 'controls wait for the stream to end' };
      const rerender = () => render(message, s, s.result ?? result, 0);
      if (kind === 'edit' && node === '' && value === 'tick') {
        tick(s);
      } else if (kind === 'edit') {
        const field = s.flat.fields.get(node);
        if (!field) return { seq, ok: false, error: `${node} is not a field` };
        const row = s.flat.tables.form.find((r) => r.node === node);
        if (row?.kind === 'timer' && isTimerCommand(value)) timer(s, row, field, value);
        else s.runtime.setField(field.form, field.name, value, field);
      } else {
        const pressable = s.flat.pressables.get(node);
        if (!pressable) return { seq, ok: false, error: `${node} has no action` };
        // A form submits only when every field passes its rules (language.md §5.4).
        if (pressable.form && s.flat.tables.form.some((r) => r.form === pressable.form && r.error !== '')) {
          s.submitted.add(pressable.form);
          s.runtime.touch();
          rerender();
          return { seq, ok: false, error: `the form ${pressable.form} has fields that fail their rules` };
        }
        s.actionErrors = [];
        // The component's own action expression, evaluated against the current
        // state before each step, so a step reads what earlier steps wrote even
        // when they hide the control itself.
        const source = findElement(result.root, pressable.component);
        const planNow = (): ActionPlan => {
          if (!source) return pressable.plan;
          const evaluated = evaluateElementProps(source, {
            ctx: s.runtime.context(),
            library: reactive(),
            store: s.runtime.store,
          }).props.action;
          return isPlan(evaluated) ? evaluated : pressable.plan;
        };
        let plan = pressable.plan;
        for (let i = 0; i < plan.steps.length; i++) {
          const step = plan.steps[i]!;
          const before = s.runtime.version;
          const go = await s.runtime.step(step, { node, label: pressable.label, form: pressable.form });
          if (!go) break;
          if (s.runtime.version !== before) plan = planNow();
        }
        s.actionErrors = s.runtime.takeErrors();
      }
      // The ack refreshes the view, so it waits for the fetches this act started.
      await s.runtime.settled();
      rerender();
      return { seq: s.runtime.events.length, ok: true, error: '' };
    },
    program: (message) => sessions.get(message)?.content ?? '',
    forget: (message) => void sessions.delete(message),
    sources: {
      openuiStream: ([url, run]) => streamProgram(url, run),
      openuiView([message, text, done, base]) {
        const view = bridge.view(message, text, done, base);
        // Queries start when the stream ends; the view answers once they settled.
        const runtime = sessions.get(message)?.runtime;
        if (!runtime?.busy) return view;
        return runtime.settled().then(() => bridge.view(message, text, done, base));
      },
      openuiAct: ([message, node, kind, value]) => bridge.act(message, node, kind === 'edit' ? 'edit' : 'press', value),
    },
  };
  return bridge;
}

/**
 * Reads an OpenUI Lang stream as server-sent events through Exact's
 * `exactStream`, folding each `data` event's `t` field into the text. An `end`
 * or `error` event ends it. `run` 0 asks for nothing.
 */
export function streamProgram(url: string, run: number): Promise<OpenUIStream> | OpenUIStream {
  if (run === 0) return { text: '', done: false, chunks: 0 };
  let text = '';
  let chunks = 0;
  let done = false;
  const at = url.includes('?') ? '&' : '?';
  return fetch(`${url}${at}run=${run}`, {
    exactStream(event: { type: string; data: string }) {
      if (event.type === 'end' || event.type === 'error') done = true;
      else if (event.type === 'message' && event.data !== '') {
        text += (JSON.parse(event.data) as { t: string }).t;
        chunks += 1;
      }
      return { text, done, chunks };
    },
  } as RequestInit) as unknown as Promise<OpenUIStream>;
}
