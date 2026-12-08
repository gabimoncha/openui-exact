// Provisional, hand-written: W0 (Contracts) generates these types and the
// Contract shapes from one schema per library.
//
// TypeScript twin of shapes.contract: the snapshot the bridge hands to Contract.
// Exact refuses a resource whose answer has a field its shape lacks, so these
// types carry exactly the shapes' fields. Add a field at the end of a shape, in
// both files.

export type UINode = {
  /** lang-core's component id: the statement name, or `name.n` for the nth inline call. */
  id: string;
  /** `<message>:<id>`, unique across the messages on one screen. */
  testId: string;
  /** The parent's id, or "" for the root. */
  parent: string;
  depth: number;
  /** The OpenUI component name, such as `Card`. */
  type: string;
  /** Drawn by the generic container of a level, which renders its children. */
  container: boolean;
  /** Index in `nodes` of the first child; children are contiguous. */
  childStart: number;
  childCount: number;
  /** True for a control while its message streams, or when the program disables it. */
  disabled: boolean;
  /** lang-core's flag: the node's statement has not fully arrived. */
  partial: boolean;
  /** The node's main text: a title, a label, a button's caption. */
  label: string;
  /** Text under or beside the label: a subtitle, a metric's value. */
  secondary: string;
  variant: string;
  tone: string;
  /** "row" or "column" for a container. */
  direction: string;
  /** "", "none", "s", "m" or "l". */
  gap: string;
  align: string;
  justify: string;
  wrap: boolean;
  /** "" (plain), "card" or "form" for a container. */
  surface: string;
  /** The node has an action a press runs. */
  action: boolean;
  /** The companion table that holds the node's other props: "", "text", "form", "table", "chart", "svg". */
  family: string;
  /** Index into that table, or -1. */
  props: number;
};

export type TextProps = { node: string; text: string; format: string };
export type FieldOption = { value: string; label: string };
export type FormProps = {
  node: string;
  /** The enclosing form's name, or "" for page-level fields. */
  form: string;
  name: string;
  /** "text", "select", "checkbox", "textarea", … */
  kind: string;
  value: string;
  placeholder: string;
  options: FieldOption[];
  checked: boolean;
  required: boolean;
  /** The first failed validation rule's message, or "". */
  error: string;
};
/** `key` is unique within its table, for keyed rendering. */
export type TableColumn = { key: string; label: string; numeric: boolean; cells: string[] };
export type TableProps = { node: string; columns: TableColumn[]; rows: number };
export type ChartSeries = { name: string; values: number[] };
export type ChartProps = { node: string; kind: string; labels: string[]; series: ChartSeries[] };
export type SvgShape = {
  id: string;
  kind: string;
  d: string;
  x: number;
  y: number;
  width: number;
  height: number;
  r: number;
  fill: string;
  stroke: string;
  text: string;
};
export type SvgProps = { node: string; viewBox: string; width: number; height: number; shapes: SvgShape[] };

/** The spec's error object (language.md §8.3), with "" for an absent field. */
export type OpenUIError = {
  source: string;
  code: string;
  statementId: string;
  component: string;
  path: string;
  message: string;
  hint: string;
  severity: string;
};

/** An action event for the host (language.md §6.3); `params` and `formState` are JSON. */
export type HostEvent = {
  seq: number;
  node: string;
  type: string;
  message: string;
  params: string;
  formName: string;
  formState: string;
};

/** One `$variable` of the store; `value` is JSON. */
export type StateEntry = { name: string; value: string };

export type OpenUIPerf = {
  /** Calls of `view` that saw new text for this message. */
  chunks: number;
  nodeCount: number;
  /** Node ids that appeared, and that went away, in the last update. */
  created: number;
  retired: number;
  /** Zero unless the bridge was given a clock. */
  parseMs: number;
  evalMs: number;
  flattenMs: number;
};

export type OpenUIView = {
  message: string;
  /** Grows by one each time the snapshot changes. */
  revision: number;
  streaming: boolean;
  incomplete: boolean;
  nodes: UINode[];
  text: TextProps[];
  form: FormProps[];
  table: TableProps[];
  chart: ChartProps[];
  svg: SvgProps[];
  errors: OpenUIError[];
  events: HostEvent[];
  state: StateEntry[];
  perf: OpenUIPerf;
};

export type OpenUIStream = { text: string; done: boolean; chunks: number };
export type OpenUIAck = { seq: number; ok: boolean; error: string };

/** The companion tables, by `UINode.family`. */
export type Families = {
  text: TextProps;
  form: FormProps;
  table: TableProps;
  chart: ChartProps;
  svg: SvgProps;
};
export type Family = keyof Families;
