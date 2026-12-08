// Provisional, hand-written: W0 (Contracts) generates the library types, the
// adapters' prop types and the OpenUI Lang validator from one schema.
//
// A library is a LibrarySpec (prompt.md §2: JSON, the model's contract) plus,
// for each component, an adapter that maps its evaluated props onto the node
// table the Contract views read, and the implementations of its functions.
import type { ActionPlan, ElementNode, LibrarySpec } from '@openuidev/lang-core';
import type { Families, Family, UINode } from '../schema.ts';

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
  >
>;

/** What an adapter gives back for one element. */
export type Adapted<F extends Family = Family> = {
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

export type AdapterContext = {
  el: ElementNode;
  /** The element's props, evaluated against the current state. */
  props: Record<string, unknown>;
  /** The enclosing form's name, or "". */
  form: string;
  /** The value the person typed into a field, if any. */
  field(name: string): string | undefined;
};

export type Adapter = {
  /** Drawn by a level's generic container, which renders `children`. */
  container?: boolean;
  /** A control: disabled while its message streams, pressable when it has an action. */
  control?: boolean;
  adapt(ctx: AdapterContext): Adapted;
};

export type LibraryFunction = (args: Record<string, unknown>) => unknown;

export type OpenUILibrary = {
  readonly spec: OpenUISpec;
  readonly adapters: Readonly<Record<string, Adapter>>;
  readonly functions: Readonly<Record<string, LibraryFunction>>;
};

/** One component an extension adds or overrides (prompt.md §2.8). */
export type ComponentDefinition = {
  name: string;
  signature: string;
  description?: string;
  /** The component's JSON Schema, as it sits in `schema.$defs`. */
  schema: Record<string, unknown>;
  adapter: Adapter;
  /** Slots it joins: "Parent.prop", or "Parent" for a parent with one slot. */
  slots?: string[];
};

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
