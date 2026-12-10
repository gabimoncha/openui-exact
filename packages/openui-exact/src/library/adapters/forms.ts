// The default library's form and input adapters: Button, IconButton,
// Pressable, Input, TextArea, Select, SegmentedControl, Slider, Checkbox,
// RadioGroup, DatePicker, Timer, Form. Views: components/forms/Default<Type>.contract.
//
// Each field's value is its `$binding`'s (the bridge reads a bound prop as
// the variable's value), or for a literal value what the person typed. A
// field's name is its label, else its component id; a Form scopes the fields
// under it by its statement id, as Intelligent UI does.
import { coerce, finite, isRequired, validate } from '../../runtime/forms.ts';
import type { FieldOption, FormFieldKind, FormProps } from '../../schema.ts';
import {
  DefaultButtonColorValues,
  DefaultButtonSizeValues,
  DefaultButtonVariantValues,
  DefaultIconButtonVariantValues,
  DefaultRadioGroupVariantValues,
  type DefaultProps,
} from '../generated/default.ts';
import { list, oneOf, text } from '../props.ts';
import type { Adapted, AdapterContext, AdapterMap, EvaluatedProps } from '../types.ts';
import { symbolRole } from './common.ts';
import { runsOf } from './text.ts';

export type FormsComponent =
  | 'Button'
  | 'IconButton'
  | 'Pressable'
  | 'Input'
  | 'TextArea'
  | 'Select'
  | 'SegmentedControl'
  | 'Slider'
  | 'Checkbox'
  | 'RadioGroup'
  | 'DatePicker'
  | 'Timer'
  | 'Form';

type Row = Omit<FormProps, 'node'>;

/** One option of a Select, SegmentedControl or RadioGroup: a string, or `{ value, label, description? }`. */
function options(value: unknown): { options: FieldOption[]; notes: string[] } {
  const out: FieldOption[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  for (const o of list(value).flat()) {
    let option: FieldOption & { note: string };
    if (o === null || o === undefined) continue;
    if (typeof o === 'object') {
      const { value: v, label, description } = o as Record<string, unknown>;
      if ((label ?? v) == null) continue;
      option = { value: text(v ?? label), label: text(label ?? v), note: text(description) };
    } else option = { value: text(o), label: text(o), note: '' };
    // Views key options by value; a repeated value would draw twice under one key.
    if (seen.has(option.value)) continue;
    seen.add(option.value);
    out.push({ value: option.value, label: option.label });
    notes.push(option.note);
  }
  return { options: out, notes };
}

/** A form row with every field at its empty value. */
export const blankRow = (form: string, name: string, kind: FormFieldKind): Row => ({
  form,
  name,
  kind,
  value: '',
  placeholder: '',
  options: [],
  checked: false,
  required: false,
  error: '',
  label: '',
  submitted: false,
  number: 0,
  min: 0,
  max: -1,
  step: 1,
  rows: 0,
  display: '',
  marks: [],
  notes: [],
  lineThrough: false,
  block: false,
  minDate: '',
  maxDate: '',
  running: false,
});

/** A field's name: its label, else its component id. */
const nameOf = (ctx: AdapterContext, label: unknown): string => text(label) || (ctx.el.componentId ?? ctx.el.typeName);

/** The field's current value: the binding's, or the typed text of an unbound field. */
function current(ctx: AdapterContext, name: string, prop: unknown): unknown {
  const typed = ctx.field(name);
  return typed === undefined ? prop : typed;
}

/** A field node: its label as the node's label, and its form row. */
function field(ctx: AdapterContext, kind: FormFieldKind, name: string, row: Partial<Row>): Adapted<'form'> {
  return {
    node: { label: row.label || name },
    family: {
      name: 'form',
      row: { ...blankRow(ctx.form, name, kind), submitted: ctx.submitted === true, ...row },
    },
  };
}

/** The rules' error and `required` for a value. */
const checked = (value: unknown, rules: unknown) => ({ error: validate(value, rules), required: isRequired(rules) });

const control = <T>(adapt: (ctx: AdapterContext<T>) => Adapted) => ({ control: true, adapt });

/** A number as a short readout: at most two decimals, with the unit before money signs and after the rest. */
function readout(n: number, unit: string): string {
  const shown = String(Math.round(n * 100) / 100);
  if (!unit) return shown;
  return /^[$€£¥₹]$/.test(unit) ? `${unit}${shown}` : `${shown}${unit === '%' ? '' : ' '}${unit}`;
}

const mmss = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return `${m}:${rest < 10 ? '0' : ''}${rest}`;
};

type Props<K extends FormsComponent> = EvaluatedProps<DefaultProps[K]>;

/** A "YYYY-MM-DD" day, or "". */
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

/** Whether "YYYY-MM-DD" names a day on the calendar (not 2026-02-31). */
function realDay(v: string): boolean {
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** A choice's error: its rules', else "" for no choice or one of the options. */
function choiceError(value: unknown, choices: FieldOption[], rules: unknown): string {
  const error = validate(value, rules);
  if (error) return error;
  const chosen = text(value);
  return chosen === '' || choices.some((o) => o.value === chosen) ? '' : 'Choose one of the options';
}

/** A day's error: its rules', then whether it is a real day between min and max ("" for none). */
function dayError(value: string, min: string, max: string, rules: unknown): string {
  const error = validate(value, rules);
  if (error || value === '') return error;
  if (!day(value) || !realDay(value)) return 'Enter a real date';
  if (min && value < min) return `Choose ${min} or later`;
  if (max && value > max) return `Choose ${max} or earlier`;
  return '';
}

export const formsAdapters: Pick<AdapterMap<DefaultProps>, FormsComponent> = {
  Button: control<DefaultProps['Button']>(({ props }: { props: Props<'Button'> }) => ({
    node: {
      label: text(props.label),
      variant: oneOf(props.variant, DefaultButtonVariantValues, 'solid'),
      tone: oneOf(props.color, DefaultButtonColorValues, 'primary'),
      size: oneOf(props.size, DefaultButtonSizeValues, 'md'),
      // The role only: the view writes `symbol:`, which Exact must see in a native button.
      icon: symbolRole(text(props.icon)),
      disabled: props.disabled === true,
      // A block button fills its row.
      align: props.block === true ? 'stretch' : '',
    },
  })),
  IconButton: control<DefaultProps['IconButton']>(({ props }: { props: Props<'IconButton'> }) => ({
    // The label is the button's accessible name; without one, the icon's name stands in.
    node: {
      label: text(props.label) || text(props.icon),
      // An icon-only button always shows a symbol: a circle while its name streams.
      icon: symbolRole(text(props.icon)) || 'circle',
      variant: oneOf(props.variant, DefaultIconButtonVariantValues, 'ghost'),
    },
  })),
  Pressable: {
    container: true,
    readsChildren: true,
    control: true,
    // The level's container draws a button over the tile; its accessible name
    // is the tile's text.
    adapt: ({ props }: { props: Props<'Pressable'> }) => ({
      node: {
        label: runsOf(props.children)
          .map((r) => r.text.trim())
          .filter(Boolean)
          .join(' '),
        direction: 'column',
        gap: 's',
        surface: 'pressable',
        variant: props.selected === true ? 'selected' : '',
      },
      children: list(props.children),
    }),
  },
  Input: control<DefaultProps['Input']>((ctx) => {
    const props = ctx.props as Props<'Input'>;
    const name = nameOf(ctx, props.label);
    const numeric = props.type === 'number';
    const raw = current(ctx, name, props.value);
    // A typed number field's text becomes its number, as its binding holds it.
    const value = numeric && typeof raw === 'string' && ctx.field(name) !== undefined ? coerce(raw, 'number') : raw;
    return field(ctx, numeric ? 'number' : 'text', name, {
      label: text(props.label),
      value: text(raw),
      number: finite(typeof value === 'string' ? coerce(value, 'number') : value),
      placeholder: text(props.placeholder),
      ...checked(value, props.rules),
    });
  }),
  TextArea: control<DefaultProps['TextArea']>((ctx) => {
    const props = ctx.props as Props<'TextArea'>;
    const name = nameOf(ctx, props.label);
    const value = current(ctx, name, props.value);
    return field(ctx, 'textarea', name, {
      label: text(props.label),
      value: text(value),
      placeholder: text(props.placeholder),
      rows: Math.min(20, Math.max(2, Math.round(finite(props.rows, 3)))),
      ...checked(value, props.rules),
    });
  }),
  Select: control<DefaultProps['Select']>((ctx) => {
    const props = ctx.props as Props<'Select'>;
    const name = nameOf(ctx, props.label);
    const value = current(ctx, name, props.value);
    const choices = options(props.options);
    return field(ctx, 'select', name, {
      label: text(props.label),
      value: text(value),
      placeholder: text(props.placeholder),
      ...choices,
      required: isRequired(props.rules),
      error: choiceError(value, choices.options, props.rules),
    });
  }),
  SegmentedControl: control<DefaultProps['SegmentedControl']>((ctx) => {
    const props = ctx.props as Props<'SegmentedControl'>;
    const name = nameOf(ctx, null);
    const value = current(ctx, name, props.value);
    const row = field(ctx, 'segmented', name, {
      value: text(value),
      block: props.block === true,
      ...options(props.options),
    });
    return { ...row, node: { label: '' } };
  }),
  Slider: control<DefaultProps['Slider']>((ctx) => {
    const props = ctx.props as Props<'Slider'>;
    const name = nameOf(ctx, props.label);
    const raw = current(ctx, name, props.value);
    const min = finite(props.min, 0);
    const max = Math.max(min, finite(props.max, 100));
    const number = Math.min(max, Math.max(min, finite(typeof raw === 'string' ? coerce(raw, 'number') : raw, min)));
    const unit = text(props.unit);
    return field(ctx, 'slider', name, {
      label: text(props.label),
      value: String(number),
      number,
      min,
      max,
      step: finite(props.step, 1) > 0 ? finite(props.step, 1) : 1,
      display: readout(number, unit),
      marks: list(props.marks).flatMap((m) =>
        m && typeof m === 'object'
          ? [{ value: text((m as { value?: unknown }).value), label: text((m as { label?: unknown }).label) }]
          : [],
      ),
    });
  }),
  Checkbox: control<DefaultProps['Checkbox']>((ctx) => {
    const props = ctx.props as Props<'Checkbox'>;
    const name = nameOf(ctx, props.label);
    const raw = current(ctx, name, props.checked);
    const on = raw === true || raw === 'true';
    return field(ctx, 'checkbox', name, {
      label: text(props.label),
      value: on ? 'true' : 'false',
      checked: on,
      lineThrough: props.lineThrough === true,
      // Unchecked is empty for `required`.
      ...checked(on ? true : null, props.rules),
    });
  }),
  RadioGroup: control<DefaultProps['RadioGroup']>((ctx) => {
    const props = ctx.props as Props<'RadioGroup'>;
    const name = nameOf(ctx, props.label);
    const value = current(ctx, name, props.value);
    const choices = options(props.options);
    const row = field(ctx, 'radio', name, {
      label: text(props.label),
      value: text(value),
      ...choices,
      required: isRequired(props.rules),
      error: choiceError(value, choices.options, props.rules),
    });
    return {
      ...row,
      node: { ...row.node, variant: oneOf(props.variant, DefaultRadioGroupVariantValues, 'list') },
    };
  }),
  DatePicker: control<DefaultProps['DatePicker']>((ctx) => {
    const props = ctx.props as Props<'DatePicker'>;
    const name = nameOf(ctx, props.label);
    const value = text(current(ctx, name, props.value));
    const minDate = day(props.min);
    const maxDate = day(props.max);
    return field(ctx, 'date', name, {
      label: text(props.label),
      value: day(value),
      minDate,
      maxDate,
      required: isRequired(props.rules),
      error: dayError(value, minDate, maxDate, props.rules),
    });
  }),
  Timer: control<DefaultProps['Timer']>((ctx) => {
    const props = ctx.props as Props<'Timer'>;
    const name = nameOf(ctx, props.label);
    const raw = current(ctx, name, props.seconds);
    const seconds = Math.max(0, Math.floor(finite(typeof raw === 'string' ? coerce(raw, 'number') : raw)));
    return field(ctx, 'timer', name, {
      label: text(props.label),
      value: String(seconds),
      number: seconds,
      display: mmss(seconds),
      running: ctx.timerRunning === true && seconds > 0,
    });
  }),
  Form: {
    container: true,
    adapt: ({ el, props }: { el: AdapterContext['el']; props: Props<'Form'> }) => ({
      node: { direction: 'column', gap: 'm', surface: 'form' },
      children: list(props.children),
      form: el.statementId ?? el.componentId ?? 'form',
    }),
  },
};
