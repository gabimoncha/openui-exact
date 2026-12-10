// A library is a LibrarySpec (prompt.md §2: JSON, the model's contract) plus,
// for each component, an adapter that maps its evaluated props onto the node
// table the Contract views read, and the implementations of its functions.
import type { ActionPlan, DefinedComponent, ElementNode, Library, LibrarySpec } from '@openuidev/lang-core';
import type { Family, OpenUIView, UINode } from '../schema.ts';

/** The families that have a companion table: every `Family` but "". */
export type TableFamily = Exclude<Family, ''>;
/** A companion table's row type, by family. */
export type Families = { [F in TableFamily]: OpenUIView[F][number] };

/** LibrarySpec with the fields every library here sets. */
export type OpenUISpec = LibrarySpec & {
  version: string;
  root: string;
  schema: NonNullable<LibrarySpec['schema']>;
  actions?: LibrarySpec['actions'];
};

/** The UINode fields an adapter may set. The bridge sets the rest. */
export type NodeFields = Partial<
  Pick<
    UINode,
    | 'label'
    | 'secondary'
    | 'variant'
    | 'tone'
    | 'direction'
    | 'gap'
    | 'align'
    | 'justify'
    | 'wrap'
    | 'surface'
    | 'disabled'
    | 'icon'
    | 'size'
  >
>;

/** What an adapter gives back for one element. */
export type Adapted<F extends TableFamily = TableFamily> = {
  node?: NodeFields;
  /** Child elements, in order, for a container. Non-elements are skipped. */
  children?: unknown[];
  /** A row for the node's companion table, without its `node` field. */
  family?: { [K in F]: { name: K; row: Omit<Families[K], 'node'> } }[F];
  /** The form name that scopes the fields below this node. */
  form?: string;
  /** Set by the bridge: a control's evaluated action plan. */
  plan?: ActionPlan;
};

/**
 * Evaluated props as an adapter reads them. Each key is a prop of the
 * component's schema (the generated `<Library>Props` map), but a value can be
 * absent or null while the statement streams, or when the model left it out.
 */
export type EvaluatedProps<P> = { [K in keyof P]?: P[K] | null };

export type AdapterContext<P = Record<string, unknown>> = {
  el: ElementNode;
  /** The element's props, evaluated against the current state. */
  props: EvaluatedProps<P>;
  /** The enclosing form's name, or "". */
  form: string;
  /** The value the person typed into a field, if any. */
  field(name: string): string | undefined;
  /** True while this Timer node is running; false or omitted otherwise. */
  readonly timerRunning?: boolean;
  /** True once a press in this field's form was refused because a field failed its rules. */
  submitted?: boolean;
};

export type Adapter<P = Record<string, unknown>> = {
  /** Drawn by a level's generic container, which renders `children`. */
  container?: boolean;
  /**
   * A container whose fields read its children's props (a Pressable's label
   * is its tiles' text), so it adapts again when they change; other
   * containers compare their children by id only.
   */
  readsChildren?: boolean;
  /** A control: disabled while its message streams, pressable when it has an action. */
  control?: boolean;
  /**
   * Values for required props that arrive late in a statement (an Svg's
   * viewBox, after all its shapes), used only while the message streams, so
   * the component draws before they come. The finished message still
   * requires them.
   */
  streaming?: { [K in keyof P]?: P[K] };
  adapt(ctx: AdapterContext<P>): Adapted;
};

/** One adapter per component of a library, each reading its component's props. */
export type AdapterMap<Props> = { [K in keyof Props]: Adapter<Props[K]> };

export type LibraryFunction = (args: Record<string, unknown>) => unknown;

export type OpenUILibrary = {
  readonly spec: OpenUISpec;
  readonly adapters: Readonly<Record<string, Adapter>>;
  readonly functions: Readonly<Record<string, LibraryFunction>>;
  /**
   * The lang-core library the spec came from, for a library defined with zod
   * (`fromLangCore`). `extendLibrary` extends it with lang-core's own
   * `extend`, so the derived spec and prompt are the ones lang-core writes.
   */
  readonly source?: Library;
  /**
   * The prefix of this library's leaf views in `ViewType`: a leaf `Text` of a
   * library with `views: "Fixtures"` draws through `FixturesTextView`. A library
   * without one draws its leaves as `Unknown`. `extendLibrary` keeps the base's.
   */
  readonly views?: string;
};

/** One component an extension adds or overrides, as JSON (prompt.md §2.8). */
export type JsonComponentDefinition = {
  name: string;
  signature: string;
  description?: string;
  /** The component's JSON Schema, as it sits in `schema.$defs`. */
  schema: Record<string, unknown>;
  adapter: Adapter;
  /** Slots it joins: "Parent.prop", or "Parent" for a parent with one slot. */
  slots?: string[];
};

/** One component an extension adds or overrides, as a lang-core `defineComponent` (zod). */
export type ZodComponentDefinition = {
  component: DefinedComponent;
  adapter: Adapter;
  /** Slots it joins: "Parent.prop", or "Parent" for a parent with one slot. */
  slots?: string[];
};

export type ComponentDefinition = JsonComponentDefinition | ZodComponentDefinition;

export type FunctionDefinition = {
  name: string;
  signature: string;
  description?: string;
  params: Record<string, unknown>;
  returns?: Record<string, unknown>;
  fn: LibraryFunction;
};

export type ActionDefinition = {
  name: string;
  signature: string;
  description?: string;
  params: Record<string, unknown>;
};

export type LibraryExtension = {
  /** The derived library's id; without one it has none (prompt.md §2.8). */
  id?: string;
  components?: { add?: ComponentDefinition[]; override?: ComponentDefinition[]; remove?: string[] };
  functions?: { add?: FunctionDefinition[] };
  actions?: { add?: ActionDefinition[] };
};
